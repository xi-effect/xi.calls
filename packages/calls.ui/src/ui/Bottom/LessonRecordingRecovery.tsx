import { useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import {
  discardPendingLessonRecording,
  getLessonRecordingSnapshot,
  restorePendingLessonRecording,
  savePendingLessonRecording,
  subscribeLessonRecording,
} from './lessonRecordingSession';

let owner: symbol | null = null;
const ownerListeners = new Set<() => void>();

function subscribeOwner(listener: () => void): () => void {
  ownerListeners.add(listener);
  return () => ownerListeners.delete(listener);
}

function notifyOwner(): void {
  ownerListeners.forEach((listener) => listener());
}

/** Файл уже на диске вкладки, но пользователь ещё не забрал его в загрузки. */
export function LessonRecordingRecovery() {
  const { t } = useTranslation('calls');
  const [token] = useState(() => Symbol('lesson-recording-recovery'));
  const pendingName = useSyncExternalStore(
    subscribeLessonRecording,
    () => getLessonRecordingSnapshot().pendingName,
    () => null,
  );
  const ownerNow = useSyncExternalStore(
    subscribeOwner,
    () => owner,
    () => null,
  );

  useLayoutEffect(() => {
    restorePendingLessonRecording();
  }, []);

  useLayoutEffect(() => {
    if (owner !== null && owner !== token) return;
    if (owner === token) return;
    owner = token;
    notifyOwner();
  }, [token, ownerNow]);

  useLayoutEffect(() => {
    return () => {
      if (owner !== token) return;
      owner = null;
      notifyOwner();
    };
  }, [token]);

  if (ownerNow !== token || !pendingName) return null;

  return (
    <div
      role="status"
      className="border-border-default bg-background-surface fixed top-4 left-1/2 z-[1000] flex w-[min(32rem,calc(100%-2rem))] -translate-x-1/2 items-center gap-3 rounded-2xl border px-4 py-3 shadow-lg"
    >
      <div className="min-w-0 flex-1">
        <p className="text-text-primary text-sm font-medium">{t('bottomBar.recordingReady')}</p>
        <p className="text-text-secondary truncate text-xs">{pendingName}</p>
      </div>
      <button
        type="button"
        className="bg-action-primary-background-pressed text-text-on-accent shrink-0 rounded-xl px-3 py-2 text-sm font-medium"
        onClick={() => savePendingLessonRecording()}
      >
        {t('bottomBar.downloadRecording')}
      </button>
      <button
        type="button"
        className="text-text-secondary shrink-0 rounded-xl px-2 py-2 text-sm"
        onClick={() => discardPendingLessonRecording()}
      >
        {t('bottomBar.discardRecording')}
      </button>
    </div>
  );
}
