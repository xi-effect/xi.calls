import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSubscriptionRetry } from '../src/videoSubscription.ts';

test('объединяет совпадающие повторы и разрешает новую публикацию', () => {
  const request = createSubscriptionRetry(2500);
  let count = 0;
  const track = { isEnabled: true, isSubscribed: false, setSubscribed: () => count++ };
  assert.equal(request(track, 0), 'sent');
  assert.equal(request(track, 500), 'wait');
  assert.equal(request({ ...track }, 500), 'sent');
  assert.equal(request(track, 2500), 'sent');
  assert.equal(count, 3);
});

test('пропускает уже подписанные и выключенные треки', () => {
  const request = createSubscriptionRetry(2500);
  assert.equal(request({ isEnabled: false, isSubscribed: false }), 'skip');
  assert.equal(request({ isEnabled: true, isSubscribed: true }), 'skip');
});

test('отложенная попытка проходит сквозь паузу, пока трек не подписан', () => {
  const request = createSubscriptionRetry(2500);
  let count = 0;
  const track = { isEnabled: true, isSubscribed: false, setSubscribed: () => count++ };
  assert.equal(request(track, 0), 'sent');
  assert.equal(request(track, 500, true), 'sent');
  track.isSubscribed = true;
  assert.equal(request(track, 600, true), 'skip');
  assert.equal(count, 2);
});
