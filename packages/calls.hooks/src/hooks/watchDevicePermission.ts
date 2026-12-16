type State = PermissionState | 'unavailable';

// Один наблюдатель на устройство. Событие change важнее ещё не завершившегося опроса.
export function watchDevicePermission(
  query: () => Promise<PermissionStatus>,
  publish: (state: State) => void,
  pollPrompt: boolean,
) {
  let status: PermissionStatus | undefined;
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  function update() {
    generation++;
    clearTimeout(timer);
    if (!status || disposed) return;
    publish(status.state);
    if (pollPrompt && status.state === 'prompt') timer = setTimeout(refresh, 500);
  }

  async function refresh() {
    if (disposed) return;
    clearTimeout(timer);
    const request = ++generation;
    let next: PermissionStatus;
    try {
      next = await query();
    } catch {
      if (disposed || generation !== request) return;
      // Неподдерживаемый запрос не означает запрет доступа к устройству.
      if (!status) publish('unavailable');
      return;
    }
    if (disposed || generation !== request) return;
    status?.removeEventListener?.('change', update);
    status = next;
    status.addEventListener?.('change', update);
    update();
  }

  void refresh();
  return {
    refresh,
    dispose() {
      disposed = true;
      clearTimeout(timer);
      status?.removeEventListener?.('change', update);
    },
  };
}

export function inputBlocked(state: State | undefined) {
  return state === 'denied';
}
