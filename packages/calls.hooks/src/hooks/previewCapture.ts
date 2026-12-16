export function inputConstraint(id: string) {
  return !id || id === 'default' ? undefined : { exact: id };
}

export function captureFailure(reason: unknown): 'access' | 'missing' | 'busy' | 'failed' {
  const name = reason && typeof reason === 'object' && 'name' in reason ? reason.name : '';
  switch (name) {
    case 'NotAllowedError':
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

// getUserMedia не поддерживает AbortSignal. После отмены освобождаем даже поздний трек.
export function requestPreview<T extends { stop(): void }>(
  create: () => Promise<T>,
  accept: (track: T) => void,
  fail: (reason: unknown) => void,
) {
  let cancelled = false;
  void (async () => {
    try {
      const track = await create();
      if (cancelled) track.stop();
      else accept(track);
    } catch (reason) {
      if (!cancelled) fail(reason);
    }
  })();
  return () => {
    cancelled = true;
  };
}
