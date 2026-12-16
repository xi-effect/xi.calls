import { useEffect } from 'react';
import { useCallStore } from '@xipkg/calls-store';
import { useMediaDeviceSelect } from '@livekit/components-react';

export const useInitUserDevices = () => {
  const audioDeviceId = useCallStore((state) => state.audioDeviceId);
  const videoDeviceId = useCallStore((state) => state.videoDeviceId);

  const { devices: videoDevices } = useMediaDeviceSelect({
    requestPermissions: false,
    kind: 'videoinput',
  });
  const { devices: audioDevices } = useMediaDeviceSelect({
    requestPermissions: false,
    kind: 'audioinput',
  });

  const updateStore = useCallStore((state) => state.updateStore);

  useEffect(() => {
    if (!audioDeviceId && audioDevices?.[0]?.deviceId) {
      updateStore('audioDeviceId', audioDevices[0].deviceId);
    }
  }, [audioDeviceId, audioDevices, updateStore]);

  useEffect(() => {
    if (!videoDeviceId && videoDevices?.[0]?.deviceId) {
      updateStore('videoDeviceId', videoDevices[0].deviceId);
    }
  }, [videoDeviceId, videoDevices, updateStore]);
};
