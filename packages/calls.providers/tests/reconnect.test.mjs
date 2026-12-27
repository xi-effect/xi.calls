import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { DisconnectReason, Track } from 'livekit-client';
import { createReconnect, isTerminalDisconnect, watchLocalMedia } from '../src/reconnect.ts';

function setup(t, connect) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const state = { disconnected: true, attempts: 0, finished: 0 };
  const retry = createReconnect({
    canRetry: () => state.disconnected,
    connect: async () => {
      state.attempts++;
      await connect();
    },
    finish: () => state.finished++,
    graceMs: () => 5000,
    backoffMs: 2000,
    maxAttempts: 2,
  });
  async function advance(ms) {
    t.mock.timers.tick(ms);
    await new Promise((resolve) => setImmediate(resolve));
  }
  return { state, retry, advance };
}

test('повтор без нового Disconnected, затем завершение после двух отказов', async (t) => {
  const { state, retry, advance } = setup(t, async () => {
    throw new Error('timeout');
  });
  retry.schedule();
  retry.schedule();
  await advance(1999);
  assert.equal(state.attempts, 0);
  await advance(1);
  await advance(2000);
  await advance(4999);
  assert.equal(state.attempts, 2);
  assert.equal(state.finished, 0);
  await advance(1);
  assert.equal(state.finished, 1);
});

test('Disconnected во время connect и возврат на вкладку не запускают второй сокет', async (t) => {
  const gate = Promise.withResolvers();
  const { state, retry, advance } = setup(t, () => gate.promise);
  retry.schedule();
  await advance(2000);
  retry.schedule();
  await advance(30000);
  assert.equal(state.attempts, 1);
  assert.equal(state.finished, 0);
  gate.reject(new Error('negotiation timed out'));
  await advance(0);
  await advance(2000);
  assert.equal(state.attempts, 2);
});

test('поздний отказ предыдущей сессии после выхода игнорируется', async (t) => {
  const gate = Promise.withResolvers();
  const { state, retry, advance } = setup(t, () => gate.promise);
  retry.schedule();
  await advance(2000);
  retry.reset();
  gate.reject(new Error('cancelled'));
  await advance(0);
  await advance(30000);
  assert.equal(state.attempts, 1);
  assert.equal(state.finished, 0);
});

test('возврат на вкладку отменяет закрытие и начинает бюджет заново', async (t) => {
  const { state, retry, advance } = setup(t, async () => {
    throw new Error('timeout');
  });
  retry.schedule();
  await advance(2000);
  await advance(2000);
  assert.equal(state.attempts, 2);
  retry.schedule();
  await advance(4999);
  assert.equal(state.finished, 0);
  retry.schedule({ fresh: true });
  await advance(1999);
  assert.equal(state.attempts, 2);
  assert.equal(state.finished, 0);
  await advance(1);
  await advance(2000);
  assert.equal(state.attempts, 4);
  await advance(4999);
  assert.equal(state.finished, 0);
});

test('возврат во время последней попытки не открывает второй сокет', async (t) => {
  const pending = [];
  const { state, retry, advance } = setup(t, () => {
    const gate = Promise.withResolvers();
    pending.push(gate);
    return gate.promise;
  });
  retry.schedule();
  await advance(2000);
  pending[0].reject(new Error('timeout'));
  await advance(0);
  await advance(2000);
  assert.equal(state.attempts, 2);
  retry.schedule({ fresh: true });
  await advance(5000);
  assert.equal(state.attempts, 2);
  assert.equal(state.finished, 0);
  pending[1].reject(new Error('timeout'));
  await advance(0);
  await advance(2000);
  assert.equal(state.attempts, 3);
  assert.equal(state.finished, 0);
});

test('не мешает восстановлению SDK и снимает таймер при восстановлении', async (t) => {
  const { state, retry, advance } = setup(t, async () => {
    state.disconnected = false;
  });
  retry.schedule();
  state.disconnected = false;
  await advance(2000);
  assert.equal(state.attempts, 0);
  state.disconnected = true;
  retry.schedule();
  await advance(2000);
  assert.equal(state.attempts, 1);
  retry.reset();
  state.disconnected = true;
  retry.schedule();
  retry.reset();
  await advance(10000);
  assert.equal(state.attempts, 1);
  assert.equal(state.finished, 0);
});

test('не возвращает пользователя после выхода, удаления, закрытия комнаты или смены устройства', () => {
  for (const reason of [
    'CLIENT_INITIATED',
    'PARTICIPANT_REMOVED',
    'DUPLICATE_IDENTITY',
    'ROOM_DELETED',
    'ROOM_CLOSED',
  ]) {
    assert.equal(isTerminalDisconnect(DisconnectReason[reason]), true);
  }
  assert.equal(isTerminalDisconnect(undefined), false);
  assert.equal(isTerminalDisconnect(DisconnectReason.SIGNAL_CLOSE), false);
});

test('для повторного входа сохраняет mute и игнорирует демонстрацию и события после cleanup', () => {
  const local = new EventEmitter();
  const media = {};
  const stop = watchLocalMedia(local, (key, enabled) => {
    media[key] = enabled;
  });
  const mic = { source: Track.Source.Microphone, isMuted: false };
  local.emit('localTrackPublished', mic);
  local.emit('trackMuted', { ...mic, isMuted: true });
  local.emit('trackUnmuted', { source: Track.Source.Camera, isMuted: false });
  local.emit('localTrackPublished', { source: Track.Source.ScreenShare, isMuted: true });
  stop();
  local.emit('trackUnmuted', mic);
  assert.deepEqual(media, { audio: false, video: true });
  assert.equal(local.eventNames().length, 0);
});

test('таймаут сигнала без Disconnected запускает повтор, оба сигнала дают только один connect', async (t) => {
  const { state, retry, advance } = setup(t, async () => {});
  const error = new Error(
    'could not establish signal connection: room connection has timed out (signal)',
  );
  retry.onError(error);
  await advance(2000);
  assert.equal(state.attempts, 1);
  retry.reset();
  retry.schedule();
  retry.onError(error);
  await advance(2000);
  assert.equal(state.attempts, 2);
  retry.reset();
});

test('не возвращается после выхода, отказа сервера или таймаута отдельного трека', async (t) => {
  const { state, retry, advance } = setup(t, async () => {});
  assert.equal(isTerminalDisconnect(DisconnectReason.USER_REJECTED), true);
  retry.onError(new Error('publication of local track timed out, no response from server'));
  await advance(2000);
  state.disconnected = false;
  retry.onError(new Error('room connection has timed out (signal)'));
  state.disconnected = true;
  await advance(2000);
  retry.onError(new Error('room connection has timed out (signal)'));
  retry.reset();
  await advance(2000);
  assert.equal(state.attempts, 0);
});

for (const message of ['negotiation timed out', 'could not establish pc connection']) {
  test(
    message + ' повторяет вход только для отключённой комнаты и объединяет сигналы',
    async (t) => {
      const { state, retry, advance } = setup(t, async () => {});
      state.disconnected = false;
      retry.onError(new Error(message));
      state.disconnected = true;
      await advance(2000);
      assert.equal(state.attempts, 0);
      retry.onError(new Error(message));
      retry.onError(new Error(message));
      await advance(2000);
      assert.equal(state.attempts, 1);
      retry.reset();
    },
  );
}
