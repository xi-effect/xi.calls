import type { RemoteTrackPublication } from 'livekit-client';

export type SubscriptionAttempt = 'sent' | 'wait' | 'skip';

// Таймер публикации, возврат на вкладку и восстановление комнаты могут совпасть.
// force — единственная отложенная попытка: пауза после недавнего setSubscribed её не отменяет.
export function createSubscriptionRetry(delay: number) {
  const lastRequest = new WeakMap<RemoteTrackPublication, number>();
  return (
    publication: RemoteTrackPublication,
    now = performance.now(),
    force = false,
  ): SubscriptionAttempt => {
    if (!publication.isEnabled || publication.isSubscribed) return 'skip';
    const last = lastRequest.get(publication);
    if (!force && last !== undefined && now - last < delay) return 'wait';
    publication.setSubscribed(true);
    lastRequest.set(publication, now);
    return 'sent';
  };
}
