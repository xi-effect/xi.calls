import { Track, type LocalTrack, type Room } from 'livekit-client';
import type { createReconnectMedia } from './reconnect';

class ScreenShareInterrupted extends Error {}

// У getDisplayMedia нет общего кода для закрытия диалога. Не считаем
// произвольный AbortError или NotAllowedError отменой.
export function screenShareFailure(error: unknown) {
  if (error instanceof ScreenShareInterrupted) return 'interrupted';
  const name = error instanceof Error ? error.name : '';
  const message = (error instanceof Error ? error.message : String(error ?? '')).trim();
  const denied = name === 'NotAllowedError' || /^NotAllowedError:/i.test(message);
  const detail = message.replace(/^(NotAllowedError|AbortError):\s*/i, '');
  if (denied || name === 'AbortError' || /^AbortError:/i.test(message)) {
    if (
      /^(?:permission dismissed|screen share was cancell?ed|user cancell?ed(?: the request)?|request cancell?ed by user)\.?$/i.test(
        detail,
      )
    )
      return 'cancelled';
    if (denied && /^permission denied by user\.?$/i.test(detail)) return 'declined';
  }
  if (denied || name === 'SecurityError') return 'blocked';
  return 'failed';
}

export async function runMediaCommand(
  toggle: () => Promise<boolean | void>,
  report: (error: Error) => void,
) {
  try {
    const enabled = await toggle();
    return enabled;
  } catch (reason) {
    const error = reason instanceof Error ? reason : new Error('LiveKit media command failed');
    try {
      report(error);
    } catch (reportError) {
      console.warn('LiveKit: failed to report media error', reportError);
    }
    return { ok: false, error } as const;
  }
}

// Один источник может управляться сразу из PiP, панели и горячих клавиш.
// Не теряем отпускание push-to-talk, пока микрофон ещё публикуется.
export function createMediaToggle(
  connected: () => boolean,
  enabled: () => boolean,
  apply: (next: boolean) => ReturnType<typeof runMediaCommand>,
  remember?: (enabled: boolean) => void,
  reconnecting?: () => boolean,
  muted?: () => boolean,
) {
  let pending: { target: boolean; result: ReturnType<typeof runMediaCommand> } | undefined;
  let generation = 0;
  let deferred: 'start' | 'retry' | undefined;
  let sequence = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  let holding = false;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());
  const isStarting = () => Boolean(deferred || pending?.target);

  // Поздний unmute или завершение старого publish может прийти уже после
  // Reconnected. Не мешаем новому явному включению и не дублируем mute.
  function enforceMute() {
    if (!pending && !deferred && muted?.() && enabled()) void enqueue(false, false);
  }

  function cancelRetry() {
    deferred = undefined;
    clearTimeout(timer);
    timer = undefined;
  }

  function resume() {
    if (!deferred || !connected()) return;
    const mayRetry = deferred === 'start';
    cancelRetry();
    if (enabled()) {
      remember?.(true);
      notify();
      return;
    }
    void enqueue(true, mayRetry);
  }

  function enqueue(target: boolean, mayRetry: boolean, temporary = false) {
    if (pending?.target === target) return pending.result;
    cancelRetry();
    holding = temporary;
    if (!target) remember?.(false);
    const current = generation;
    const command = ++sequence;
    const execute = () => {
      if (current !== generation || (target && command !== sequence)) return;
      if (target && !connected()) {
        if (!temporary && reconnecting?.()) deferred = mayRetry ? 'start' : 'retry';
        return;
      }
      return apply(target);
    };
    const result = pending ? pending.result.then(execute) : Promise.resolve(execute());
    pending = { target, result };
    notify();
    const clear = () => {
      if (pending?.result === result) pending = undefined;
    };
    void result.then(
      (actual) => {
        if (pending?.result !== result) {
          if (target && current !== generation) enforceMute();
          return;
        }
        clear();
        if (!target) {
          // Пока SDK выключал старый трек, его могла заменить новая публикация.
          // Сверяемся ещё раз, без цикла повторов при ошибке самого mute.
          if (mayRetry) enforceMute();
          notify();
          return;
        }
        if (deferred && connected()) {
          resume();
          return;
        }
        if (temporary && actual !== true) {
          holding = false;
          remember?.(false);
          enforceMute();
        }
        if (actual === true) remember?.(true);
        // Таймаут может прийти уже после Reconnected. Даём SDK завершить
        // republish и проверяем фактическое состояние перед единственным повтором.
        if (
          mayRetry &&
          reconnecting &&
          actual &&
          typeof actual === 'object' &&
          /publication of local track timed out/i.test(actual.error.message)
        ) {
          deferred = 'retry';
          if (connected()) timer = setTimeout(resume, 1000);
          else if (!reconnecting()) cancelRetry();
        }
        notify();
      },
      () => {
        clear();
        notify();
      },
    );
    return result;
  }

  function toggle(target = !(enabled() || (reconnecting && isStarting()))) {
    return enqueue(target, true);
  }

  // Не ждём публикации в очереди горячих клавиш: отпускание должно
  // дойти до нас даже при открытом диалоге доступа к микрофону.
  function beginHold() {
    if (connected() && !enabled() && !isStarting()) void enqueue(true, false, true);
  }

  function endHold() {
    if (holding) void toggle(false);
  }

  // При полном разрыве SDK может перейти от Reconnecting к новому connect.
  // Переносим только явно отложенный запуск внутри этого же звонка.
  function disconnect() {
    if (holding) remember?.(false);
    const requested = deferred === 'start';
    reset();
    if (requested) {
      deferred = 'start';
      notify();
    }
  }

  function start(wanted: boolean) {
    if (deferred) resume();
    else if (wanted && !enabled()) void toggle(true);
    else if (!wanted) {
      remember?.(false);
      enforceMute();
    }
  }

  function reconcile(previouslyOn: boolean, muted: boolean, missing: boolean) {
    if (!connected() || pending) return;
    if (deferred) resume();
    else if (muted && enabled()) void toggle(false);
    else if (previouslyOn && !muted && missing && !enabled()) void toggle(true);
  }

  function reset() {
    holding = false;
    generation++;
    pending = undefined;
    cancelRetry();
    notify();
  }
  return {
    toggle,
    start,
    reconcile,
    disconnect,
    reset,
    enforceMute,
    beginHold,
    endHold,
    isStarting,
    isEnabled: enabled,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

// Начальный вход и команды из всех панелей используют одну очередь на источник.
// Демонстрацию экрана можно начать только по явному жесту пользователя.
export function createRoomMedia(
  room: Room,
  memory: ReturnType<typeof createReconnectMedia>,
  active: () => boolean,
  report: (error: Error, operation: string) => void,
) {
  const local = room.localParticipant;
  const connected = () => active() && room.state === 'connected';
  const reconnecting = () =>
    active() && (room.state === 'reconnecting' || room.state === 'signalReconnecting');
  let restore: { audio: boolean; video: boolean } | undefined;
  function remember(input: 'audio' | 'video', value: boolean) {
    // Начатая до разрыва публикация может завершиться уже после interrupt.
    // Обновляем план только по командам, а не по запоздалым событиям SDK.
    if (restore) restore[input] = value;
    memory.command(input, value);
  }

  function source(
    operation: string,
    enabled: () => boolean,
    set: (next: boolean) => Promise<unknown>,
    input?: 'audio' | 'video',
  ) {
    return createMediaToggle(
      connected,
      enabled,
      (next) =>
        runMediaCommand(
          async () => {
            await set(next);
            return enabled();
          },
          (error) => {
            // Закрытие запроса доступа оставляет устройство выключенным.
            if (
              input &&
              next &&
              (error.name === 'NotAllowedError' || /^NotAllowedError:/i.test(error.message)) &&
              /^(?:NotAllowedError:\s*)?Permission dismissed\.?$/i.test(error.message.trim())
            )
              return;
            if (operation === 'screen_share' && next) {
              const reason = screenShareFailure(error);
              if (reason === 'cancelled' || reason === 'declined' || reason === 'interrupted')
                return;
            }
            report(error, operation);
          },
        ),
      input ? (value) => remember(input, value) : undefined,
      input ? reconnecting : undefined,
      input ? () => memory.isMuted(input) : undefined,
    );
  }
  const microphone = source(
    'microphone',
    () => local.isMicrophoneEnabled,
    (next) => local.setMicrophoneEnabled(next),
    'audio',
  );
  const camera = source(
    'camera',
    () => local.isCameraEnabled,
    (next) => local.setCameraEnabled(next),
    'video',
  );
  // Выбор окна может пережить переподключение. Разделяем запрос доступа
  // и публикацию, чтобы старое разрешение не запускало показ в новой сессии.
  let screenSession = 0;
  let cancelCapture: (() => void) | undefined;
  async function startScreen() {
    const session = ++screenSession;
    let tracks: LocalTrack[] = [];
    let cancelled = false;
    const published = new Set<LocalTrack>();
    const cleanup = () => {
      cancelled = true;
      for (const track of tracks) track.stop();
      tracks = [];
      for (const track of published) {
        void local
          .unpublishTrack(track, false)
          .catch((error) => console.warn('LiveKit: screen cleanup failed', error));
      }
      published.clear();
    };
    cancelCapture = cleanup;
    const check = () => {
      if (cancelled || !connected()) throw new ScreenShareInterrupted();
    };
    try {
      tracks = await local.createScreenTracks({ audio: true, selfBrowserSurface: 'include' });
      check();
      await Promise.all(
        tracks.map(async (track) => {
          check();
          await local.publishTrack(track);
          published.add(track);
          if (cancelled) cleanup();
          check();
        }),
      );
      check();
    } catch (error) {
      const interrupted = cancelled || !connected();
      cleanup();
      // После выхода или нового запуска старый диалог уже не относится к текущему показу.
      if (session !== screenSession) return;
      if (
        interrupted &&
        error instanceof Error &&
        /negotiation timed out|PC manager is closed|publication of local track timed out/i.test(
          error.message,
        )
      ) {
        throw new ScreenShareInterrupted(error.message);
      }
      throw error;
    } finally {
      if (cancelCapture === cleanup) cancelCapture = undefined;
    }
  }

  const screen = source(
    'screen_share',
    () => local.isScreenShareEnabled,
    async (next) => {
      if (!next) await local.setScreenShareEnabled(false);
      else if (!local.isScreenShareEnabled) await startScreen();
    },
  );
  function interruptScreen(reset = false) {
    // Запуск может ещё ждать завершения остановки, когда захват не начат.
    if (!reset && !screen.isStarting() && !cancelCapture) return;
    cancelCapture?.();
    cancelCapture = undefined;
    screen.reset();
  }
  return {
    microphone,
    camera,
    screen: {
      ...screen,
      toggle(next = !screen.isEnabled()) {
        if (next && reconnecting())
          return Promise.resolve({ ok: false, error: new ScreenShareInterrupted() } as const);
        if (!next) {
          screenSession++;
          interruptScreen();
        }
        return screen.toggle(next);
      },
    },
    // В протоколе горячих клавиш v1 явный boolean передаёт Push-to-Talk.
    shortcutMicrophone(pressed?: boolean) {
      if (pressed === undefined) return microphone.toggle();
      if (pressed) microphone.beginHold();
      else microphone.endHold();
    },
    observe(input: 'audio' | 'video', enabled: boolean) {
      memory.observe(input, enabled);
      if (enabled && memory.isMuted(input)) {
        const source = input === 'audio' ? microphone : camera;
        // SDK может синхронно прислать событие из setTrackEnabled.
        queueMicrotask(source.enforceMute);
      }
    },
    start(audio: boolean, video: boolean) {
      const saved = memory.getSnapshot();
      microphone.start(saved.audio ?? audio);
      camera.start(saved.video ?? video);
    },
    interrupt() {
      interruptScreen();
      microphone.endHold();
      restore ??= { audio: local.isMicrophoneEnabled, video: local.isCameraEnabled };
    },
    resume() {
      // SDK сам вызывает republishAllTracks. Возвращаем только потерянные
      // публикации, не снимаем mute с существующей дорожки.
      const saved = memory.getSnapshot();
      const previous = restore;
      restore = undefined;
      microphone.reconcile(
        Boolean(previous?.audio),
        saved.audio === false,
        !local.getTrackPublication(Track.Source.Microphone),
      );
      camera.reconcile(
        Boolean(previous?.video),
        saved.video === false,
        !local.getTrackPublication(Track.Source.Camera),
      );
    },
    disconnect() {
      restore = undefined;
      microphone.disconnect();
      camera.disconnect();
      screenSession++;
      interruptScreen(true);
    },
    reset() {
      restore = undefined;
      microphone.reset();
      camera.reset();
      screenSession++;
      interruptScreen(true);
    },
  };
}
