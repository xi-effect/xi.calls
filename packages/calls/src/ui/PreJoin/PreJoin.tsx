import { Header, UserTile, MediaDevices } from './components';
import { TutorCallGuide, PreviewInputError } from '@xipkg/calls-ui';
import { createLocalVideoTrack, createLocalAudioTrack } from 'livekit-client';
import { getBaselineAudioCaptureOptions } from '@xipkg/calls-config';
import {
  useVideoBlur,
  useWatchPermissions,
  usePreviewInput,
  useCannotUseDevice,
  useMicrophoneVolume,
  useResolveInitiallyDefaultDeviceId,
  usePersistentUserChoices,
  useNoiseCancellation,
} from '@xipkg/calls-hooks';
import { useCallsRuntimeConfig } from '@xipkg/calls-providers';

// Должно совпадать с videoCaptureDefaults в RoomProvider: 720p на группе из
// четырёх человек не пролезает в домашний канал и рвёт соединение.
const CAMERA_RESOLUTION = { width: 960, height: 540 };

const createCamera = (deviceId?: ConstrainDOMString) =>
  createLocalVideoTrack({ deviceId, resolution: CAMERA_RESOLUTION });
const createMicrophone = (deviceId?: ConstrainDOMString) =>
  createLocalAudioTrack({ ...getBaselineAudioCaptureOptions(), deviceId });

export const PreJoin = () => {
  const {
    userChoices: { audioEnabled, videoEnabled, audioDeviceId, videoDeviceId },
    saveAudioInputDeviceId,
    saveVideoInputDeviceId,
  } = usePersistentUserChoices();

  const {
    noiseCancellation: { featureEnabled: noiseCancellationFeatureEnabled },
  } = useCallsRuntimeConfig();

  useWatchPermissions();
  const cameraBlocked = useCannotUseDevice('videoinput');
  const micBlocked = useCannotUseDevice('audioinput');
  const camera = usePreviewInput(videoEnabled && !cameraBlocked, videoDeviceId, createCamera);
  const microphone = usePreviewInput(audioEnabled && !micBlocked, audioDeviceId, createMicrophone);
  const videoTrack = camera.track;
  const audioTrack = microphone.track;

  // Разрешаем device ID для треков
  useResolveInitiallyDefaultDeviceId(audioDeviceId, audioTrack, saveAudioInputDeviceId);
  useResolveInitiallyDefaultDeviceId(videoDeviceId, videoTrack, saveVideoInputDeviceId);

  // Передаем видеотрек для использования блюра
  useVideoBlur(videoTrack);
  useMicrophoneVolume(audioTrack);

  const noiseCancellation = useNoiseCancellation(null, {
    localAudioTrack: audioTrack ?? undefined,
  });

  return (
    <div className="bg-background-page flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      <div
        className="calls-prejoin-scroll h-0 min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-y-contain pb-[var(--calls-layout-bottom-offset,0px)] max-[960px]:h-dvh max-[960px]:max-h-dvh max-[960px]:flex-none"
        style={{ WebkitOverflowScrolling: 'touch' }}
      >
        <div className="min-h-full p-5 pb-8">
          <TutorCallGuide surface="prejoin" />
          <Header />
          <div
            id="tutor-call-preview"
            className="grid grid-cols-1 items-start gap-8 lg:grid-cols-2"
          >
            <UserTile audioTrack={audioTrack} videoTrack={videoTrack} />
            <div className="flex flex-col gap-3">
              <PreviewInputError kind="camera" input={camera} />
              <PreviewInputError kind="microphone" input={microphone} />
              <MediaDevices
                audioTrack={audioTrack}
                videoTrack={videoTrack}
                noiseCancellation={noiseCancellationFeatureEnabled ? noiseCancellation : undefined}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
