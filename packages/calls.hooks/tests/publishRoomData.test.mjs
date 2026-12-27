import test from 'node:test';
import assert from 'node:assert/strict';
import { publishRoomData } from '../src/hooks/publishRoomData.ts';

function setup() {
  const calls = [];
  const room = {
    state: 'connected',
    localParticipant: {
      async publishData(...args) {
        calls.push(args);
      },
    },
    remoteParticipants: new Map([['student', {}]]),
  };
  return { room, calls };
}

for (const [type, to] of [['lesson_recording'], ['state_response', 'student'], ['reaction']]) {
  test(type + ': разрыв во время отправки не вызывает unhandled rejection и повтор', async () => {
    const { room, calls } = setup();
    const pending = Promise.withResolvers();
    const send = room.localParticipant.publishData;
    room.localParticipant.publishData = () => pending.promise;
    const result = publishRoomData(room, type, {}, to);
    room.state = 'disconnected';
    pending.reject(new Error('PC manager is closed'));
    assert.equal(await result, false);
    room.state = 'connected';
    room.localParticipant.publishData = send;
    assert.equal(await publishRoomData(room, type, { fresh: true }, to), true);
    assert.equal(calls.length, 1);
    const [[bytes, options]] = calls;
    const message = JSON.parse(new TextDecoder().decode(bytes));
    assert.deepEqual(message, { type, payload: { fresh: true }, timestamp: message.timestamp });
    assert.equal(typeof message.timestamp, 'number');
    assert.deepEqual(
      options,
      to ? { reliable: true, destinationIdentities: [to] } : { reliable: true },
    );
  });
}

test('не отправляем данные без соединения или после ухода адресата', async () => {
  const { room, calls } = setup();
  for (const state of ['connecting', 'reconnecting', 'signalReconnecting', 'disconnected']) {
    room.state = state;
    assert.equal(await publishRoomData(room, 'reaction', {}), false);
  }
  room.state = 'connected';
  assert.equal(await publishRoomData(room, 'state_response', {}, 'gone'), false);
  assert.deepEqual(calls, []);
});

test('лимит учитывает байты UTF-8, ошибки SDK и сериализации обрабатываются', async (t) => {
  const { room, calls } = setup();
  const log = t.mock.method(console, 'error', () => {});
  assert.equal(await publishRoomData(room, 'chat', 'я'.repeat(8192)), false);
  assert.equal(await publishRoomData(room, 'chat', 1n), false);
  assert.deepEqual(calls, []);
  room.localParticipant.publishData = () => {
    throw new Error('SDK');
  };
  assert.equal(await publishRoomData(room, 'chat', 'text'), false);
  assert.equal(log.mock.callCount(), 3);
});
