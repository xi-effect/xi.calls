import { usePermissionsStore } from '@xipkg/calls-store';
import { inputBlocked } from './watchDevicePermission';

export const useCannotUseDevice = (kind: MediaDeviceKind) =>
  usePermissionsStore((state) => {
    if (kind === 'audiooutput') return false;
    return inputBlocked(
      kind === 'videoinput' ? state.cameraPermission : state.microphonePermission,
    );
  });
