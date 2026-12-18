import * as React from 'react';
import { useCallback, useMemo } from 'react';
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@xipkg/sheet';
import { Close, Conference, HelpCircle, Microphone, SoundTwo, Music } from '@xipkg/icons';
import { Label } from '@xipkg/label';
import { Toggle } from '@xipkg/toggle';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@xipkg/select';
import { Tooltip, TooltipContent, TooltipTrigger } from '@xipkg/tooltip';
import { useLocalParticipant, useTrackToggle } from '@livekit/components-react';
import { useMediaDeviceSelect } from '@livekit/components-react';
import { Track, LocalAudioTrack, LocalVideoTrack } from 'livekit-client';
import { supportsBackgroundProcessors } from '@livekit/track-processors';

import {
  useUserChoicesStore,
  usePermissionsStore,
  openPermissionsDialog,
} from '@xipkg/calls-store';
import { useRoom, useCallsNavigation, useCallsRuntimeConfig } from '@xipkg/calls-providers';
import {
  usePersistentUserChoices,
  useCallCommands,
  useNoiseCancellation,
  useCannotUseDevice,
  useSwitchDevice,
  useResolvedActiveDeviceId,
} from '@xipkg/calls-hooks';
import { excludeOsDefaultDevices } from '@xipkg/calls-utils';
import { NoiseCancellationSettings } from '../shared/NoiseCancellationSettings';
import { VoiceEnhancementSettings } from '../shared/VoiceEnhancementSettings';
import { Button } from '@xipkg/button';
import { useTranslation } from 'react-i18next';

type SettingsPropsT = {
  children: React.ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
};

// Компонент для выбора устройства (перемонтируется по key при смене разрешения, чтобы обновить список)
const DeviceSelector = ({
  kind,
  track,
  pendingDeviceId,
  fallbackDeviceId,
  onDeviceChange,
  icon,
  disabled,
}: {
  kind: 'videoinput' | 'audioinput' | 'audiooutput';
  track?: LocalAudioTrack | LocalVideoTrack;
  pendingDeviceId?: string;
  fallbackDeviceId?: string;
  onDeviceChange: (deviceId: string) => void;
  icon: React.ReactNode;
  disabled?: boolean;
}) => {
  const { t } = useTranslation('calls');
  // activeDeviceId — реально активное устройство (из useMediaDeviceSelect), а не
  // персистентный выбор пользователя: они могут разойтись (первый вход без
  // сохранённого выбора, устройство недоступно и т.п.).
  const { devices: rawDevices, activeDeviceId } = useMediaDeviceSelect({
    requestPermissions: false,
    kind,
  });
  const devices = useMemo(() => excludeOsDefaultDevices(rawDevices), [rawDevices]);
  const resolvedDeviceId = useResolvedActiveDeviceId(devices, activeDeviceId, {
    track,
    pendingDeviceId,
    fallbackDeviceId,
  });

  const placeholders = {
    audioinput: t('settings.device.builtinMic'),
    audiooutput: t('settings.device.builtinSpeakers'),
    videoinput: t('settings.device.builtinCamera'),
  };

  const currentDevice = devices.find((device) => device.deviceId === resolvedDeviceId);
  const displayValue = currentDevice?.label || placeholders[kind];
  const hasDevices = devices.length > 0 && devices[0].deviceId !== '';

  return (
    <Select
      onValueChange={onDeviceChange}
      value={resolvedDeviceId || undefined}
      disabled={disabled || !hasDevices}
    >
      <SelectTrigger
        className="text-text-primary w-full"
        before={
          <span className="fill-icon-primary [&_svg]:fill-icon-primary shrink-0">{icon}</span>
        }
      >
        <SelectValue placeholder={placeholders[kind]}>{displayValue}</SelectValue>
      </SelectTrigger>
      <SelectContent className="w-full">
        {devices.map((device) => (
          <SelectItem
            key={device.deviceId}
            className="text-text-primary h-auto"
            value={device.deviceId}
          >
            {device.label || t('settings.device.unnamed', { shortId: device.deviceId.slice(0, 8) })}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
};

export const Settings = ({ children, open, onOpenChange }: SettingsPropsT) => {
  const { t } = useTranslation('calls');
  const { room } = useRoom();
  const commands = useCallCommands();
  const {
    onCallError,
    noiseCancellation: { featureEnabled: noiseCancellationFeatureEnabled },
  } = useCallsRuntimeConfig();
  const { microphoneTrack, cameraTrack, isMicrophoneEnabled, isCameraEnabled } =
    useLocalParticipant();
  const noiseCancellation = useNoiseCancellation(room);
  // Дублирует enumerate/devicechange-подписку, которую DeviceSelector ниже уже
  // делает для тех же kind — нужен здесь только activeDeviceId, чтобы
  // useSwitchDevice мог сбросить pendingDeviceId по подтверждению от
  // комнаты (см. useSwitchDevice.ts).
  const { activeDeviceId: activeAudioDeviceId } = useMediaDeviceSelect({
    requestPermissions: false,
    kind: 'audioinput',
  });
  const { activeDeviceId: activeVideoDeviceId } = useMediaDeviceSelect({
    requestPermissions: false,
    kind: 'videoinput',
  });
  const {
    userChoices: { audioDeviceId, videoDeviceId },
    saveAudioInputDeviceId,
    saveVideoInputDeviceId,
    saveAudioInputEnabled,
    saveVideoInputEnabled,
  } = usePersistentUserChoices();

  // Получаем audioOutputDeviceId, blurEnabled и mirrorVideo из store напрямую
  // (LiveKit usePersistentUserChoices этих полей не знает)
  const audioOutputDeviceId = useUserChoicesStore((state) => state.audioOutputDeviceId);
  const blurEnabled = useUserChoicesStore((state) => state.blurEnabled);
  const mirrorVideo = useUserChoicesStore((state) => state.mirrorVideo ?? true);

  const navigation = useCallsNavigation();

  const saveAudioOutputDeviceId = useCallback((deviceId: string) => {
    useUserChoicesStore.setState({ audioOutputDeviceId: deviceId });
  }, []);

  const handleBlurToggle = useCallback((checked: boolean) => {
    useUserChoicesStore.setState({ blurEnabled: checked });
  }, []);

  const handleMirrorToggle = useCallback((checked: boolean) => {
    useUserChoicesStore.setState({ mirrorVideo: checked });
  }, []);

  const cameraPermission = usePermissionsStore((s) => s.cameraPermission);
  const microphonePermission = usePermissionsStore((s) => s.microphonePermission);

  // Единая с TrackToggle логика блокировки: если Permissions API недоступен
  // ('unavailable') или права ещё не запрошены ('undefined'), не блокируем
  // управление устройствами намертво — реальный результат покажет getUserMedia.
  const isCameraBlocked = useCannotUseDevice('videoinput');
  const isMicrophoneBlocked = useCannotUseDevice('audioinput');
  const isCameraGranted = !isCameraBlocked;
  const isMicrophoneGranted = !isMicrophoneBlocked;

  // Ключи для перемонтирования селекторов при смене разрешения (обновление списка устройств)
  const videoSelectorKey = `videoinput-${cameraPermission}`;
  const audioInputSelectorKey = `audioinput-${microphonePermission}`;
  const audioOutputSelectorKey = `audiooutput-${microphonePermission}`;

  // Мемоизируем проверку поддержки, чтобы не создавать WebGL контекст при каждом рендере
  const isBlurSupported = useMemo(() => supportsBackgroundProcessors(), []);

  // Получаем треки из публикаций и приводим к правильному типу
  const audioTrack = microphoneTrack?.track as LocalAudioTrack | undefined;
  const videoTrack = cameraTrack?.track as LocalVideoTrack | undefined;

  // Используем useTrackToggle для правильного управления треками
  const microphoneToggle = useTrackToggle({
    source: Track.Source.Microphone,
    onChange: (enabled: boolean, isUserInitiated: boolean) => {
      if (isUserInitiated) {
        saveAudioInputEnabled(enabled);
      }
    },
  });

  const cameraToggle = useTrackToggle({
    source: Track.Source.Camera,
    onChange: (enabled: boolean, isUserInitiated: boolean) => {
      if (isUserInitiated) {
        saveVideoInputEnabled(enabled);
      }
    },
  });

  // Обработчики смены устройств с применением к трекам
  const { switchDeviceHandler: handleAudioDeviceChange, pendingDeviceId: pendingAudioDeviceId } =
    useSwitchDevice({
      selectInactive: room ? (id) => room.switchActiveDevice('audioinput', id) : undefined,
      track: audioTrack,
      activeDeviceId: activeAudioDeviceId,
      saveDeviceId: saveAudioInputDeviceId,
      saveEnabled: saveAudioInputEnabled,
      errorMessage: 'Failed to switch microphone device',
    });

  const { switchDeviceHandler: handleVideoDeviceChange, pendingDeviceId: pendingVideoDeviceId } =
    useSwitchDevice({
      selectInactive: room ? (id) => room.switchActiveDevice('videoinput', id) : undefined,
      track: videoTrack,
      activeDeviceId: activeVideoDeviceId,
      saveDeviceId: saveVideoInputDeviceId,
      saveEnabled: saveVideoInputEnabled,
      errorMessage: 'Failed to switch camera device',
    });

  // У динамиков нет track/isMuted — переключение идёт через room.switchActiveDevice,
  // поэтому это отдельная логика, а не useSwitchDevice.
  const handleAudioOutputDeviceChange = useCallback(
    async (deviceId: string) => {
      try {
        await room.switchActiveDevice('audiooutput', deviceId);
        // Сохраняем выбор только после успешного переключения, иначе при ошибке
        // (устройство отключено/занято) UI покажет активным нерабочее устройство.
        saveAudioOutputDeviceId(deviceId);
      } catch (err) {
        console.error('Failed to switch audio output device', err);
      }
    },
    [room, saveAudioOutputDeviceId],
  );

  // Обработчики включения/выключения
  const handleMicrophoneToggle = useCallback(
    async (enabled: boolean) => {
      try {
        if (commands) await commands.toggleMicrophone();
        else await microphoneToggle.toggle(enabled);
      } catch (reason) {
        const error = reason instanceof Error ? reason : new Error('Failed to toggle microphone');
        if (onCallError) onCallError(error, 'microphone', room.state);
        else console.error(error);
      }
    },
    [microphoneToggle, commands, room, onCallError],
  );

  const handleCameraToggle = useCallback(
    async (enabled: boolean) => {
      try {
        if (commands) await commands.toggleCamera();
        else await cameraToggle.toggle(enabled);
      } catch (reason) {
        const error = reason instanceof Error ? reason : new Error('Failed to toggle camera');
        if (onCallError) onCallError(error, 'camera', room.state);
        else console.error(error);
      }
    },
    [cameraToggle, commands, room, onCallError],
  );

  return (
    <Sheet {...(onOpenChange ? { open, onOpenChange } : {})}>
      <SheetTrigger asChild>{children}</SheetTrigger>
      <SheetContent className="bg-background-surface text-text-primary w-100 rounded-tl-2xl rounded-bl-2xl border-none p-4 shadow-2xl">
        <SheetHeader className="mb-6 flex h-10 flex-row items-center justify-between space-y-0">
          <SheetTitle className="text-text-primary">{t('settings.title')}</SheetTitle>
          <SheetClose className="hover:bg-background-page mt-0 rounded-md bg-transparent p-1">
            <Close className="fill-icon-primary" />
          </SheetClose>
        </SheetHeader>

        <div className="space-y-6">
          {/* Камера */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <Label className="text-text-primary font-medium">{t('settings.camera')}</Label>
              <Toggle
                checked={isCameraEnabled}
                aria-busy={commands?.cameraStarting}
                className={
                  commands?.cameraStarting ? 'animate-pulse ring-2 ring-current' : undefined
                }
                onCheckedChange={handleCameraToggle}
                disabled={!isCameraGranted}
              />
            </div>
            <DeviceSelector
              key={videoSelectorKey}
              kind="videoinput"
              track={videoTrack}
              pendingDeviceId={pendingVideoDeviceId}
              fallbackDeviceId={videoDeviceId}
              onDeviceChange={handleVideoDeviceChange}
              icon={<Conference className="h-4 w-4" />}
              disabled={!isCameraGranted}
            />
            {!isCameraGranted && (
              <Button type="button" size="s" variant="ghost" onClick={openPermissionsDialog}>
                {t('settings.allowCamera')}
              </Button>
            )}
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Label className="text-text-primary font-medium">{t('settings.mirror')}</Label>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      className="inline-flex shrink-0 rounded-sm bg-transparent p-0"
                      aria-label={t('settings.mirrorTooltip')}
                    >
                      <HelpCircle className="fill-icon-secondary h-4 w-4" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="top" className="max-w-64">
                    {t('settings.mirrorTooltip')}
                  </TooltipContent>
                </Tooltip>
              </div>
              <Toggle checked={mirrorVideo} onCheckedChange={handleMirrorToggle} />
            </div>
          </div>

          {/* Микрофон */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <Label className="text-text-primary font-medium">{t('settings.microphone')}</Label>
              <Toggle
                checked={isMicrophoneEnabled}
                aria-busy={commands?.microphoneStarting}
                className={
                  commands?.microphoneStarting ? 'animate-pulse ring-2 ring-current' : undefined
                }
                onCheckedChange={handleMicrophoneToggle}
                disabled={!isMicrophoneGranted}
              />
            </div>
            <DeviceSelector
              key={audioInputSelectorKey}
              kind="audioinput"
              track={audioTrack}
              pendingDeviceId={pendingAudioDeviceId}
              fallbackDeviceId={audioDeviceId}
              onDeviceChange={handleAudioDeviceChange}
              icon={<Microphone className="h-4 w-4" />}
              disabled={!isMicrophoneGranted}
            />
            {!isMicrophoneGranted && (
              <Button type="button" size="s" variant="ghost" onClick={openPermissionsDialog}>
                {t('settings.allowMicrophone')}
              </Button>
            )}

            {noiseCancellationFeatureEnabled && (
              <div className="mt-4">
                <NoiseCancellationSettings nc={noiseCancellation} hideOffOption />
              </div>
            )}
            <div className="border-border-default mt-4 border-t pt-4">
              <VoiceEnhancementSettings />
            </div>
          </div>

          {/* Динамики (список устройств вывода может зависеть от разрешения микрофона в части браузеров) */}
          <div className="space-y-3">
            <Label className="text-text-primary font-medium">{t('settings.speakers')}</Label>
            <DeviceSelector
              key={audioOutputSelectorKey}
              kind="audiooutput"
              fallbackDeviceId={audioOutputDeviceId}
              onDeviceChange={handleAudioOutputDeviceChange}
              icon={<SoundTwo className="h-4 w-4" />}
            />
          </div>

          {/* Размытие фона */}
          {isBlurSupported && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <Label className="text-text-primary font-medium">
                  {t('settings.backgroundBlur')}
                </Label>
                <Toggle checked={blurEnabled} onCheckedChange={handleBlurToggle} />
              </div>
            </div>
          )}

          {/* Кнопка для перехода к настройкам звуков */}
          <div className="border-border-default border-t pt-6">
            <Button
              type="button"
              variant="ghost"
              size="s"
              className="w-full gap-2"
              onClick={() => {
                navigation.replaceSearch({ ...navigation.search, profile: 'effects' });
              }}
            >
              <Music className="h-4 w-4" />
              {t('settings.effects')}
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
};
