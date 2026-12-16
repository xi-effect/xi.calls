import { useMemo } from 'react';
import { Button } from '@xipkg/button';
import { Toggle } from '@xipkg/toggle';
import { Label } from '@xipkg/label';
import { Alert, AlertIcon, AlertContainer, AlertDescription } from '@xipkg/alert';
import { HelpCircle, InfoCircle } from '@xipkg/icons';
import { Tooltip, TooltipContent, TooltipTrigger } from '@xipkg/tooltip';
import { MediaDeviceMenu } from './MediaDeviceMenu';
import { LocalAudioTrack, LocalVideoTrack } from 'livekit-client';
import {
  UseNoiseCancellationResult,
  useCallBackNavigation,
  usePersistentUserChoices,
  queuedSetDeviceId,
} from '@xipkg/calls-hooks';
import { openPermissionsDialog, useCallStore, usePermissionsStore } from '@xipkg/calls-store';
import { supportsBackgroundProcessors } from '@livekit/track-processors';
import { NoiseCancellationSettings, VoiceEnhancementSettings } from '@xipkg/calls-ui';
import { useTranslation } from 'react-i18next';

interface MediaDevicesProps {
  audioTrack?: LocalAudioTrack;
  videoTrack?: LocalVideoTrack;
  noiseCancellation?: UseNoiseCancellationResult;
}

export const MediaDevices = ({ audioTrack, videoTrack, noiseCancellation }: MediaDevicesProps) => {
  const { t } = useTranslation('calls');
  const {
    userChoices: {
      audioEnabled,
      videoEnabled,
      audioDeviceId,
      audioOutputDeviceId,
      videoDeviceId,
      blurEnabled,
      mirrorVideo,
    },
    saveAudioInputDeviceId,
    saveAudioOutputDeviceId,
    saveVideoInputDeviceId,
    saveBlurEnabled,
    saveMirrorVideo,
  } = usePersistentUserChoices();

  const { updateStore, token, isConnecting } = useCallStore();
  const { hasActiveCallSession, returnToFullCall } = useCallBackNavigation();
  const cameraPermission = usePermissionsStore((s) => s.cameraPermission);
  const microphonePermission = usePermissionsStore((s) => s.microphonePermission);

  const isBlurSupported = supportsBackgroundProcessors();

  // Ключи по разрешениям: при смене denied → granted меню перемонтируется и заново запрашивает список устройств
  const videoMenuKey = `videoinput-${cameraPermission}`;
  const audioInputMenuKey = `audioinput-${microphonePermission}`;
  const audioOutputMenuKey = `audiooutput-${microphonePermission}`;

  const handleJoin = async () => {
    if (!token) {
      console.error('No token available for joining the call');
      return;
    }

    if (isConnecting) {
      return;
    }

    // Устанавливаем флаг подключения
    updateStore('isConnecting', true);

    try {
      // Сохраняем текущие настройки устройств в store
      updateStore('audioDeviceId', audioDeviceId);
      updateStore('audioOutputDeviceId', audioOutputDeviceId);
      updateStore('videoDeviceId', videoDeviceId);

      // Сохраняем состояние аудио и видео до stop(): он может пометить трек mute.
      updateStore(
        'audioEnabled',
        Boolean(
          audioEnabled &&
          microphonePermission !== 'denied' &&
          audioTrack &&
          !audioTrack.isMuted &&
          audioTrack.mediaStreamTrack.readyState === 'live',
        ),
      );
      updateStore(
        'videoEnabled',
        Boolean(
          videoEnabled &&
          cameraPermission !== 'denied' &&
          videoTrack &&
          !videoTrack.isMuted &&
          videoTrack.mediaStreamTrack.readyState === 'live',
        ),
      );

      // Превью держит камеру до размонтирования PreJoin, а комната запрашивает
      // её сразу после connect. Отпускаем устройство синхронно, иначе
      // getUserMedia в звонке падает с NotReadableError и камера так и не включается.
      try {
        audioTrack?.stop();
        videoTrack?.stop();
      } catch (releaseError) {
        console.warn('Failed to release preview tracks before join', releaseError);
      }

      // LiveKitRoom автоматически управляет подключением
      // Нам нужно только установить флаг подключения
      updateStore('connect', true);
      updateStore('isStarted', true);
      updateStore('isConnecting', false);
    } catch (error) {
      console.error('Failed to join room:', error);

      // Сбрасываем состояние при ошибке
      updateStore('connect', false);
      updateStore('isStarted', false);
      updateStore('isConnecting', false);

      // Если это ошибка отключения клиента, не показываем пользователю
      if (error instanceof Error && error.message.includes('Client initiated disconnect')) {
        console.log('Connection was cancelled by client - this is normal during navigation');
        return;
      }

      // Для других ошибок можно показать уведомление пользователю
      console.warn('Connection failed, please try again');
    }
  };

  // saveXInputDeviceId — только после подтверждённого переключения (иначе при
  // неудаче запомним нерабочий deviceId); сериализация вызовов на треке — см.
  // trackDeviceSwitchQueue.ts.
  const handleAudioDeviceChange = useMemo(
    () => async (_kind: MediaDeviceKind, deviceId: string) => {
      try {
        if (audioTrack) {
          const succeeded = await queuedSetDeviceId(audioTrack, deviceId);
          if (!succeeded) {
            throw new Error(`Device did not switch to ${deviceId}`);
          }
        }
        saveAudioInputDeviceId(deviceId);
      } catch (err) {
        console.error('Failed to switch microphone device', err);
      }
    },
    [audioTrack, saveAudioInputDeviceId],
  );

  const handleVideoDeviceChange = useMemo(
    () => async (_kind: MediaDeviceKind, deviceId: string) => {
      try {
        if (videoTrack) {
          const succeeded = await queuedSetDeviceId(videoTrack, deviceId);
          if (!succeeded) {
            throw new Error(`Device did not switch to ${deviceId}`);
          }
        }
        saveVideoInputDeviceId(deviceId);
      } catch (err) {
        console.error('Failed to switch camera device', err);
      }
    },
    [videoTrack, saveVideoInputDeviceId],
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="border-border-control bg-background-surface text-text-primary flex flex-col justify-between rounded-2xl border p-5">
        <div>
          <div className="mb-8">
            <h2 className="text-m-base mb-1 font-sans font-medium">{t('preJoin.camera')}</h2>
            <MediaDeviceMenu
              key={videoMenuKey}
              initialSelection={videoDeviceId}
              kind="videoinput"
              onDeviceSelected={handleVideoDeviceChange}
              disabled={cameraPermission === 'denied'}
            />
          </div>
          <div className="my-4">
            <h2 className="text-m-base mb-1 font-sans font-medium">{t('preJoin.sound')}</h2>
            <div className="flex flex-col gap-2">
              <MediaDeviceMenu
                key={audioInputMenuKey}
                initialSelection={audioDeviceId}
                kind="audioinput"
                onDeviceSelected={handleAudioDeviceChange}
                disabled={microphonePermission === 'denied'}
              />
              <MediaDeviceMenu
                key={audioOutputMenuKey}
                initialSelection={audioOutputDeviceId}
                kind="audiooutput"
                onDeviceSelected={(_, id) => saveAudioOutputDeviceId(id)}
              />
            </div>
          </div>
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Label className="text-text-primary font-medium">{t('preJoin.mirror')}</Label>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      className="inline-flex shrink-0 rounded-sm bg-transparent p-0"
                      aria-label={t('preJoin.mirrorTooltip')}
                    >
                      <HelpCircle className="fill-icon-secondary h-4 w-4" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="top" className="max-w-64">
                    {t('preJoin.mirrorTooltip')}
                  </TooltipContent>
                </Tooltip>
              </div>
              <Toggle checked={mirrorVideo ?? true} onCheckedChange={saveMirrorVideo} />
            </div>
            {isBlurSupported && (
              <div className="flex items-center justify-between">
                <Label className="text-text-primary font-medium">
                  {t('preJoin.backgroundBlur')}
                </Label>
                <Toggle checked={blurEnabled} onCheckedChange={saveBlurEnabled} />
              </div>
            )}
            {noiseCancellation && (
              <NoiseCancellationSettings nc={noiseCancellation} hideOffOption />
            )}
            <VoiceEnhancementSettings compact />
          </div>
        </div>
        <Button
          id="tutor-call-join"
          onClick={() => (hasActiveCallSession ? returnToFullCall() : handleJoin())}
          className="mt-6 w-full"
          disabled={isConnecting && !hasActiveCallSession}
        >
          {hasActiveCallSession
            ? t('preJoin.returnToCall')
            : isConnecting
              ? t('preJoin.connecting')
              : t('preJoin.join')}
        </Button>
      </div>
      <Alert className="h-full w-full max-w-[1720px]" variant="brand">
        <AlertIcon>
          <InfoCircle className="fill-icon-brand" />
        </AlertIcon>
        <AlertContainer className="h-full">
          <AlertDescription>
            {t('preJoin.devicesHint')}{' '}
            <button
              type="button"
              className="text-text-link inline bg-transparent p-0 font-medium underline-offset-2 hover:underline"
              onClick={openPermissionsDialog}
            >
              {t('preJoin.devicesHintLink')}
            </button>
          </AlertDescription>
        </AlertContainer>
      </Alert>
    </div>
  );
};
