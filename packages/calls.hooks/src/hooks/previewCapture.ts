export function inputConstraint(id: string) {
  return !id || id === 'default' ? undefined : { exact: id };
}

// После смены устройства возврат к прежнему id уже является ручным выбором.
export function retainFallbackId(fallbackId: string | undefined, deviceId: string) {
  return fallbackId === deviceId ? fallbackId : undefined;
}

export function captureFailure(reason: unknown): 'access' | 'missing' | 'busy' | 'failed' {
  const name = reason && typeof reason === 'object' && 'name' in reason ? reason.name : '';
  switch (name) {
    case 'NotAllowedError':
      // В некоторых браузерах отсутствие устройства тоже приходит как NotAllowedError.
      // Доступ повторно не запрашиваем, показываем выбор устройства.
      if (
        reason &&
        typeof reason === 'object' &&
        'message' in reason &&
        /^no (?:(?:audio|video|input|capture|CoreAudioCaptureSource) )?device(?: found)?\.?$/i.test(
          String(reason.message),
        )
      )
        return 'missing';
      return 'access';
    case 'PermissionDeniedError':
    case 'SecurityError':
      return 'access';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
      return 'missing';
    case 'NotReadableError':
    case 'TrackStartError':
      return 'busy';
    default:
      return 'failed';
  }
}

function missingInput(reason: unknown) {
  if (!reason || typeof reason !== 'object' || !('name' in reason)) return false;
  if (reason.name === 'NotFoundError' || reason.name === 'DevicesNotFoundError') return true;
  return (
    reason.name === 'OverconstrainedError' &&
    (!('constraint' in reason) || !reason.constraint || reason.constraint === 'deviceId')
  );
}

// getUserMedia не поддерживает AbortSignal. После отмены освобождаем даже поздний трек.
export function requestPreview<T extends { stop(): void }>(
  create: () => Promise<T>,
  accept: (track: T, usedDefault: boolean) => void,
  fail: (reason: unknown) => void,
  fallback?: () => Promise<T>,
) {
  let cancelled = false;
  void (async () => {
    try {
      let track: T;
      let usedDefault = false;
      try {
        track = await create();
      } catch (reason) {
        if (cancelled || !fallback || !missingInput(reason)) throw reason;
        usedDefault = true;
        track = await fallback();
      }
      if (cancelled) track.stop();
      else accept(track, usedDefault);
    } catch (reason) {
      if (!cancelled) fail(reason);
    }
  })();
  return () => {
    cancelled = true;
  };
}
