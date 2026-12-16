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
