import { useEffect, useRef } from 'react';

export const useResolveInitiallyDefaultDeviceId = <
  T extends { getDeviceId(): Promise<string | undefined> },
>(
  currentId: string,
  track: T | undefined,
  save: (id: string) => void,
) => {
  const isInitiated = useRef(false);
  useEffect(() => {
    if (currentId !== 'default' || !track || isInitiated.current) return;
    let cancelled = false;
    const resolveDefaultDeviceId = async () => {
      const actualDeviceId = await track.getDeviceId();
      if (!cancelled && actualDeviceId && actualDeviceId !== 'default') {
        isInitiated.current = true;
        save(actualDeviceId);
      }
    };
    void resolveDefaultDeviceId().catch(() => {
      // При отключении устройства оставляем системный выбор.
    });
    return () => {
      cancelled = true;
    };
  }, [currentId, track, save]);
};
