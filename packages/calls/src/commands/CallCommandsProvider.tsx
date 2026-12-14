import { useCallback, useLayoutEffect, useMemo } from 'react';
import { supportsScreenSharing } from '@livekit/components-core';
import { useConnectionState, useRoomContext, useTrackToggle } from '@livekit/components-react';
import { ConnectionState, Track } from 'livekit-client';
import {
  CallCommandsContextProvider,
  useCallBackNavigation,
  useCannotUseDevice,
} from '@xipkg/calls-hooks';
import { useChat } from '@xipkg/calls-chat';
import { useRaisedHands } from '@xipkg/calls-risehand';
import { useCallStore, useFocusModeStore } from '@xipkg/calls-store';
import {
  useMaybeCallsRuntimeConfig,
  type CallCommandHandlers,
  type CallCommandId,
} from '@xipkg/calls-providers';

/**
 * Единственная регистрация команд конференции.
 * Монтируется вместе с комнатой и не зависит от того, какая панель сейчас видна.
 */
export function CallCommandsProvider({ children }: { children?: React.ReactNode }) {
  const host = useMaybeCallsRuntimeConfig()?.shortcuts;
  const connection = useConnectionState();
  const connected = connection === ConnectionState.Connected;
  const room = useRoomContext();
  const microphoneBlocked = useCannotUseDevice('audioinput');
  const cameraBlocked = useCannotUseDevice('videoinput');
  const microphoneToggle = useTrackToggle({ source: Track.Source.Microphone });
  const cameraToggle = useTrackToggle({ source: Track.Source.Camera });
  const screenShareToggle = useTrackToggle({
    source: Track.Source.ScreenShare,
    captureOptions: { audio: true, selfBrowserSurface: 'include' },
  });
  const { toggleHand, isPending: handPending } = useRaisedHands();
  const { toggleChat } = useChat();
  const { leaveToClassroom } = useCallBackNavigation();
  const carouselType = useCallStore((state) => state.carouselType);
  const preferredFocusLayout = useCallStore((state) => state.preferredFocusLayout);
  const updateCall = useCallStore((state) => state.updateStore);
  const focusMode = useFocusModeStore((state) => state.focusMode);
  const setFocusMode = useFocusModeStore((state) => state.setFocusMode);
  const screenShareSupported = supportsScreenSharing();

  const toggleMicrophone = useCallback(
    (enabled?: boolean) => microphoneToggle.toggle(enabled),
    [microphoneToggle],
  );
  const toggleCamera = useCallback(
    (enabled?: boolean) => cameraToggle.toggle(enabled),
    [cameraToggle],
  );
  const toggleScreenShare = useCallback(() => {
    if (screenShareToggle.enabled) {
      room.localParticipant.getTrackPublications().forEach((publication) => {
        if (
          publication.source === Track.Source.ScreenShare ||
          publication.source === Track.Source.ScreenShareAudio
        ) {
          publication.track?.mediaStreamTrack.stop();
        }
      });
    }
    return screenShareToggle.toggle(screenShareToggle.enabled ? false : undefined);
  }, [room.localParticipant, screenShareToggle]);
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
    return host.register(handlers);
  }, [handlers, host]);

  return <CallCommandsContextProvider value={handlers}>{children}</CallCommandsContextProvider>;
}
