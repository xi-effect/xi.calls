import { useEffect } from 'react';
import { usePermissionsStore } from '@xipkg/calls-store';
import { isSafari } from '@xipkg/calls-utils';
import { watchDevicePermission } from './watchDevicePermission';

function observePermissions() {
  const pending = new Set(['camera', 'microphone']);
  usePermissionsStore.setState({
    cameraPermission: undefined,
    microphonePermission: undefined,
    isLoading: true,
  });
  const watchers = (['camera', 'microphone'] as const).map((name) =>
    watchDevicePermission(
      () => navigator.permissions.query({ name: name as PermissionName }),
      (state) => {
        pending.delete(name);
        usePermissionsStore.setState({
          [name + 'Permission']: state,
          isLoading: pending.size > 0,
        });
      },
      isSafari(),
    ),
  );
  const refresh = () => watchers.forEach((watcher) => void watcher.refresh());
  window.addEventListener('focus', refresh);
  return () => {
    window.removeEventListener('focus', refresh);
    watchers.forEach((watcher) => watcher.dispose());
  };
}

// Окно настроек, PreJoin и PermissionsDialog могут быть смонтированы одновременно.
let subscribers = 0;
let dispose: (() => void) | undefined;

export const useWatchPermissions = () => {
  useEffect(() => {
    if (++subscribers === 1) dispose = observePermissions();
    return () => {
      if (--subscribers === 0) {
        dispose?.();
        dispose = undefined;
      }
    };
  }, []);
};
