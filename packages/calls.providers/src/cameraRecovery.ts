/** Повтор возможен только пока эта же сессия всё ещё запрашивает камеру. */
export async function recoverCamera(
  active: () => boolean,
  restart: () => Promise<void>,
  live: () => boolean,
) {
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!active()) return false;
    try {
      await restart();
      if (active() && live()) return true;
    } catch (error) {
      console.warn('LiveKit: failed to restore local camera', error);
    }
  }
  return false;
}
