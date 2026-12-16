import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { useCallStore } from '@xipkg/calls-store';
import { useConferenceAudioSources, usePublishLessonRecording } from '@xipkg/calls-hooks';
import {
  getLessonRecordingSnapshot,
  lessonRecordingSession,
  subscribeLessonRecording,
} from './lessonRecordingSession';

/**
 * Одна запись на вкладку. Кнопка в полном звонке и в компактном виде
 * подключаются к ней заново и не начинают второй рекордер.
 */
export function useBuiltinLessonRecording(active: boolean) {
  const publish = usePublishLessonRecording();
  const audio = useConferenceAudioSources();
  const audioRef = useRef(audio);
  audioRef.current = audio;
  const snapshot = useSyncExternalStore(
    subscribeLessonRecording,
    getLessonRecordingSnapshot,
    getLessonRecordingSnapshot,
  );
  const signature = audio.sources
    .map(
      (source) =>
        `${source.id}:${source.track.id}:${source.track.readyState}:${source.track.muted}:${source.track.enabled ? 1 : 0}`,
    )
    .join('|');

  useEffect(() => {
    if (!active) return;
    lessonRecordingSession.setPublish(publish);
    return () => {
      if (!useCallStore.getState().isStarted) {
        void lessonRecordingSession.finish({ gesture: false });
      }
    };
  }, [active, publish]);

  useEffect(() => {
    if (!active) return;
    lessonRecordingSession.syncAudio(audioRef.current.sources);
  }, [active, signature]);

  const start = useCallback(() => {
    if (!active) return;
    lessonRecordingSession.start(audioRef.current.sources);
  }, [active]);

  const stop = useCallback(() => {
    void lessonRecordingSession.finish({ gesture: true });
  }, []);

  return {
    phase: snapshot.phase,
    startedAt: snapshot.startedAt,
    start,
    stop,
  };
}
