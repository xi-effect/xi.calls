import { createMediaToggle, runMediaCommand } from './mediaCommand';
import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import { supportsScreenSharing } from '@livekit/components-core';
import { useConnectionState, useTrackToggle } from '@livekit/components-react';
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
  const onCallError = runtime?.onCallError;
  const connection = useConnectionState();
  const connected = connection === ConnectionState.Connected;
  const { room, reconnectMedia } = useRoom();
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

  const runCommand = useCallback(
    (operation: string, toggle: () => Promise<boolean | void>) =>
      runMediaCommand(toggle, (error) => {
        if (onCallError) onCallError(error, operation, room.state);
        else console.error('LiveKit', operation, error);
      }),
    [onCallError, room],
  );

  const commands = useRef({ runCommand, microphoneToggle, cameraToggle, screenShareToggle });
  commands.current = { runCommand, microphoneToggle, cameraToggle, screenShareToggle };
  const media = useMemo(() => {
    const active = () => room.state === ConnectionState.Connected;
    const local = room.localParticipant;
    const microphone = createMediaToggle(
      active,
      () => local.isMicrophoneEnabled,
      (next) =>
        commands.current.runCommand('microphone', () =>
          commands.current.microphoneToggle.toggle(next),
        ),
      (enabled) => reconnectMedia.command('audio', enabled),
    );
    const camera = createMediaToggle(
      active,
      () => local.isCameraEnabled,
      (next) =>
        commands.current.runCommand('camera', () => commands.current.cameraToggle.toggle(next)),
      (enabled) => reconnectMedia.command('video', enabled),
    );
    const screen = createMediaToggle(
      active,
      () => local.isScreenShareEnabled,
      (next) =>
        commands.current.runCommand('screen_share', () =>
          commands.current.screenShareToggle.toggle(next),
        ),
    );
    return { microphone, camera, screen };
  }, [room, reconnectMedia]);

  useLayoutEffect(() => {
    const reset = () => {
      media.microphone.reset();
      media.camera.reset();
      media.screen.reset();
    };
    room.on('disconnected', reset);
    return () => {
      room.off('disconnected', reset);
      reset();
    };
  }, [media, room]);

  const toggleMicrophone = media.microphone.toggle;
  const toggleCamera = media.camera.toggle;
  const toggleScreenShare = media.screen.toggle;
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
