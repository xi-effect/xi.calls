import { useEffect, useRef, useState } from 'react';
import { TrackEvent, type LocalAudioTrack, type LocalVideoTrack } from 'livekit-client';
import { useUserChoicesStore } from '@xipkg/calls-store';
import {
  captureFailure,
  inputConstraint,
  requestPreview,
  retainFallbackId,
} from './previewCapture';

type InputTrack = LocalAudioTrack | LocalVideoTrack;

export function usePreviewInput<T extends InputTrack>(
  enabled: boolean,
  deviceId: string,
  create: (device: ReturnType<typeof inputConstraint>) => Promise<T>,
) {
  const [track, setTrack] = useState<T>();
  const [failure, setFailure] = useState<ReturnType<typeof captureFailure>>();
  const [fallbackId, setFallbackId] = useState<string>();
  const [attempt, retry] = useState(0);
  const current = useRef<T | undefined>(undefined);

  useEffect(() => {
    if (!enabled) {
      setFallbackId(undefined);
      setTrack(undefined);
      setFailure(undefined);
      return;
    }
    return () => {
      const owned = current.current;
      current.current = undefined;
      owned?.stop();
    };
  }, [enabled]);

  useEffect(() => {
    // Живой трек уже переключён через queuedSetDeviceId до сохранения id.
    if (!enabled) return;
    if (current.current) {
      setFallbackId((id) => retainFallbackId(id, deviceId));
      return;
    }
    setFailure(undefined);
    setFallbackId(undefined);
    const constraint = inputConstraint(deviceId);
    return requestPreview(
      () => create(constraint),
      (next, usedDefault) => {
        const stream = next.mediaStreamTrack;
        const key = stream.kind === 'audio' ? 'audioDeviceId' : 'videoDeviceId';
        if (usedDefault && useUserChoicesStore.getState()[key] !== deviceId) {
          next.stop();
          return;
        }
        current.current = next;
        setTrack(next);
        if (usedDefault && stream.readyState === 'live') {
          const id = stream.getSettings().deviceId || 'default';
          setFallbackId(id);
          useUserChoicesStore.setState({ [key]: id });
        }
      },
      (reason) => setFailure(captureFailure(reason)),
      constraint ? () => create(undefined) : undefined,
    );
  }, [enabled, deviceId, create, attempt]);

  useEffect(() => {
    if (!track) return;
    const ended = () => {
      if (current.current !== track) return;
      current.current = undefined;
      track.stop();
      setFallbackId(undefined);
      setTrack(undefined);
      setFailure('missing');
    };
    track.on(TrackEvent.Ended, ended);
    if (track.mediaStreamTrack.readyState === 'ended') ended();
    return () => {
      track.off(TrackEvent.Ended, ended);
    };
  }, [track]);

  return {
    usedDefault: enabled && !!track && fallbackId === deviceId,
    track: enabled ? track : undefined,
    failure: enabled ? failure : undefined,
    retry: () => retry((n) => n + 1),
  };
}
