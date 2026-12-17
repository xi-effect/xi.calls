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
) {
  let pending: { target: boolean; result: ReturnType<typeof runMediaCommand> } | undefined;
  let generation = 0;
  function toggle(target = !enabled()) {
    if (pending?.target === target) return pending.result;
    if (!target) remember?.(false);
    const current = generation;
    const execute = () => {
      if (current !== generation || (target && !connected())) return undefined;
      return apply(target);
    };
    const result = pending ? pending.result.then(execute) : Promise.resolve(execute());
    pending = { target, result };
    const clear = () => {
      if (pending?.result === result) pending = undefined;
    };
    void result.then((actual) => {
      if (pending?.result === result && target && actual === true) remember?.(true);
      clear();
    }, clear);
    return result;
  }
  function reset() {
    generation++;
    pending = undefined;
  }
  return { toggle, reset };
}
