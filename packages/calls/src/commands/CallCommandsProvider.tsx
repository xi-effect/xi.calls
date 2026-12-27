import { useCallback, useLayoutEffect, useMemo, useSyncExternalStore } from 'react';
import { supportsScreenSharing } from '@livekit/components-core';
import { useConnectionState } from '@livekit/components-react';
import { ConnectionState } from 'livekit-client';
import {
  CallCommandsContextProvider,
  useCallBackNavigation,
  useCannotUseDevice,
} from '@xipkg/calls-hooks';
import { useToggleScreenShare } from '@xipkg/calls-ui';
import { useChat } from '@xipkg/calls-chat';
import { useRaisedHands } from '@xipkg/calls-risehand';
import { useCallStore, useFocusModeStore } from '@xipkg/calls-store';
import {
  useMaybeCallsRuntimeConfig,
  useRoom,
  type CallCommandHandlers,
  type CallCommandId,
} from '@xipkg/calls-providers';

/**
 * Единственная регистрация команд конференции.
 * Монтируется вместе с комнатой и не зависит от того, какая панель сейчас видна.
 */
export function CallCommandsProvider({ children }: { children?: React.ReactNode }) {
  const runtime = useMaybeCallsRuntimeConfig();
  const host = runtime?.shortcuts;
  const connection = useConnectionState();
  const connected = connection === ConnectionState.Connected;
  const { media } = useRoom();
  const microphoneBlocked = useCannotUseDevice('audioinput');
  const cameraBlocked = useCannotUseDevice('videoinput');
  const { toggleHand, isPending: handPending } = useRaisedHands();
  const { toggleChat } = useChat();
  const { leaveToClassroom } = useCallBackNavigation();
  const carouselType = useCallStore((state) => state.carouselType);
  const preferredFocusLayout = useCallStore((state) => state.preferredFocusLayout);
  const updateCall = useCallStore((state) => state.updateStore);
  const focusMode = useFocusModeStore((state) => state.focusMode);
  const setFocusMode = useFocusModeStore((state) => state.setFocusMode);
  const screenShareSupported = supportsScreenSharing();

  const toggleMicrophone = media.microphone.toggle;
  const toggleCamera = media.camera.toggle;
  const toggleScreenShare = useToggleScreenShare();
  const toggleLayout = useCallback(() => {
    updateCall('carouselType', carouselType === 'grid' ? preferredFocusLayout : 'grid');
  }, [carouselType, preferredFocusLayout, updateCall]);
  const leave = useCallback(() => {
    if (focusMode) setFocusMode(false);
    leaveToClassroom();
  }, [focusMode, leaveToClassroom, setFocusMode]);
  const isAvailable = useCallback(
    (commandId: CallCommandId) => {
      if (!connected) return false;
      if (
        (commandId === 'microphone.toggle' || commandId === 'microphone.pushToTalk') &&
        microphoneBlocked
      ) {
        return false;
      }
      if (commandId === 'camera.toggle' && cameraBlocked) return false;
      if (commandId === 'hand.toggle' && handPending) return false;
      if (commandId === 'screenShare.toggle' && !screenShareSupported) return false;
      return true;
    },
    [cameraBlocked, connected, handPending, microphoneBlocked, screenShareSupported],
  );

  const handlers = useMemo<CallCommandHandlers>(
    () => ({
      toggleMicrophone,
      toggleCamera,
      toggleScreenShare,
      toggleHand,
      toggleChat,
      toggleLayout,
      leave,
      isAvailable,
    }),
    [
      isAvailable,
      leave,
      toggleCamera,
      toggleChat,
      toggleHand,
      toggleLayout,
      toggleMicrophone,
      toggleScreenShare,
    ],
  );

  useLayoutEffect(() => {
    if (!host) return;
    host.claim();
    return host.register({ ...handlers, toggleMicrophone: media.shortcutMicrophone });
  }, [handlers, host, media]);

  useLayoutEffect(() => media.microphone.endHold, [media, host]);

  const microphoneStarting = useSyncExternalStore(
    media.microphone.subscribe,
    media.microphone.isStarting,
    media.microphone.isStarting,
  );
  const cameraStarting = useSyncExternalStore(
    media.camera.subscribe,
    media.camera.isStarting,
    media.camera.isStarting,
  );
  const controls = useMemo(
    () => ({ ...handlers, microphoneStarting, cameraStarting }),
    [handlers, microphoneStarting, cameraStarting],
  );

  return <CallCommandsContextProvider value={controls}>{children}</CallCommandsContextProvider>;
}
