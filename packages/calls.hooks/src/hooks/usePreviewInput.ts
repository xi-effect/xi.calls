import { useEffect, useRef, useState } from 'react';
import { TrackEvent, type LocalAudioTrack, type LocalVideoTrack } from 'livekit-client';
import { captureFailure, inputConstraint, requestPreview } from './previewCapture';

type InputTrack = LocalAudioTrack | LocalVideoTrack;

export function usePreviewInput<T extends InputTrack>(
  enabled: boolean,
  deviceId: string,
  create: (device: ReturnType<typeof inputConstraint>) => Promise<T>,
) {
  const [track, setTrack] = useState<T>();
  const [failure, setFailure] = useState<ReturnType<typeof captureFailure>>();
  const [attempt, retry] = useState(0);
  const current = useRef<T | undefined>(undefined);

  useEffect(() => {
    if (!enabled) {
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
    if (!enabled || current.current) return;
    setFailure(undefined);
    return requestPreview(
      () => create(inputConstraint(deviceId)),
      (next) => {
        current.current = next;
        setTrack(next);
      },
      (reason) => setFailure(captureFailure(reason)),
    );
  }, [enabled, deviceId, create, attempt]);

  useEffect(() => {
    if (!track) return;
    const ended = () => {
      if (current.current !== track) return;
      current.current = undefined;
      track.stop();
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
    track: enabled ? track : undefined,
    failure: enabled ? failure : undefined,
    retry: () => retry((n) => n + 1),
  };
}
