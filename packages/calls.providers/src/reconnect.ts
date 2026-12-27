import {
  DisconnectReason,
  Track,
  type LocalParticipant,
  type TrackPublication,
} from 'livekit-client';

export function isTerminalDisconnect(reason?: DisconnectReason) {
  return (
    reason === DisconnectReason.CLIENT_INITIATED ||
    reason === DisconnectReason.USER_REJECTED ||
    reason === DisconnectReason.PARTICIPANT_REMOVED ||
    reason === DisconnectReason.DUPLICATE_IDENTITY ||
    reason === DisconnectReason.ROOM_DELETED ||
    reason === DisconnectReason.ROOM_CLOSED
  );
}

// SDK может прислать Disconnected до завершения connect или просто отклонить Promise.
// Повтор планирует только владелец текущей попытки, даже если пришли оба сигнала.
export function createReconnect({
  canRetry,
  connect,
  finish,
  graceMs,
  backoffMs,
  maxAttempts,
}: {
  canRetry: () => boolean;
  connect: () => Promise<void>;
  finish: () => void;
  graceMs: () => number;
  backoffMs: number;
  maxAttempts: number;
}) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  let attempts = 0;
  let running = false;
  // Таймер закрытия звонка, а не следующей попытки. Возврат на вкладку снимает только его.
  let finishing = false;

  function reset() {
    generation++;
    clearTimeout(timer);
    timer = undefined;
    finishing = false;
    attempts = 0;
    running = false;
  }

  function schedule(options?: { fresh?: boolean }) {
    if (!canRetry()) return;
    // Пока сокет уже открывается, второй не создаём. Бюджет обнуляем, чтобы
    // отказ этой попытки не закрыл звонок сразу после возврата на вкладку.
    if (options?.fresh && running) {
      attempts = 0;
      return;
    }
    if (options?.fresh && finishing) {
      clearTimeout(timer);
      timer = undefined;
      finishing = false;
    }
    if (options?.fresh && timer === undefined) attempts = 0;
    if (timer !== undefined || running) return;
    const current = generation;
    const exhausted = attempts >= maxAttempts;
    finishing = exhausted;
    timer = setTimeout(
      async () => {
        timer = undefined;
        finishing = false;
        if (!canRetry()) return;
        if (exhausted) {
          reset();
          finish();
          return;
        }
        attempts++;
        running = true;
        try {
          await connect();
        } catch (error) {
          console.warn('LiveKit: manual reconnect failed', error);
        } finally {
          if (generation === current) {
            running = false;
            schedule();
          }
        }
      },
      exhausted ? graceMs() : backoffMs,
    );
  }

  // LiveKitRoom может сообщить об отказе connect только через onError.
  // Не запускаем вход заново из-за ошибок устройства или публикации трека.
  function onError(error: Error) {
    if (
      /room connection has timed out|could not establish signal connection: .*timed out|^(?:could not establish pc connection|negotiation timed out)$/i.test(
        error.message,
      )
    ) {
      schedule();
    }
  }

  return { schedule, reset, onError };
}

export function watchLocalMedia(
  local: LocalParticipant,
  update: (key: 'audio' | 'video', enabled: boolean) => void,
) {
  const sync = (publication: TrackPublication) => {
    if (publication.source === Track.Source.Camera) update('video', !publication.isMuted);
    if (publication.source === Track.Source.Microphone) update('audio', !publication.isMuted);
  };
  local.on('localTrackPublished', sync).on('trackMuted', sync).on('trackUnmuted', sync);
  return () => {
    local.off('localTrackPublished', sync).off('trackMuted', sync).off('trackUnmuted', sync);
  };
}

type Input = 'audio' | 'video';

// Выключение должно пережить сброс очереди при Disconnected. Поздний unmute
// старого трека не отменяет запрет, пока новая команда включения не успешна.
export function createReconnectMedia() {
  let snapshot: Partial<Record<Input, boolean>> = {};
  const muted = new Set<Input>();
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());
  const observe = (input: Input, enabled: boolean) => {
    if (enabled && muted.has(input)) return;
    if (snapshot[input] === enabled) return;
    snapshot = { ...snapshot, [input]: enabled };
    notify();
  };
  return {
    observe,
    isMuted: (input: Input) => muted.has(input),
    command(input: Input, enabled: boolean) {
      if (enabled) muted.delete(input);
      else muted.add(input);
      observe(input, enabled);
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => snapshot,
    reset() {
      muted.clear();
      snapshot = {};
      notify();
    },
  };
}
