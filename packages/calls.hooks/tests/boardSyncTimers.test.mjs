import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { RoomEvent } from 'livekit-client';
import { syncBoardOnJoin, requestBoardOnConnect } from '../src/hooks/boardSyncTimers.ts';

test('при повторном входе с тем же identity старый таймер не отправляет доску', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const room = Object.assign(new EventEmitter(), {
    state: 'connected',
    remoteParticipants: new Map(),
  });
  const sent = [];
  const stop = syncBoardOnJoin(room, (participant) => sent.push(participant));
  const join = (participant) => {
    room.remoteParticipants.set(participant.identity, participant);
    room.emit(RoomEvent.ParticipantConnected, participant);
  };
  join({ identity: 'student', sid: 'old' });
  t.mock.timers.tick(1000);
  const current = { identity: 'student', sid: 'new' };
  join(current);
  t.mock.timers.tick(500);
  assert.deepEqual(sent, []);
  t.mock.timers.tick(1000);
  assert.deepEqual(sent, [current]);
  join({ identity: 'another' });
  stop();
  t.mock.timers.tick(2000);
  assert.deepEqual(sent, [current]);
});

test('обрыв связи отменяет отложенные отправки, восстановление запрашивает актуальную доску один раз', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const room = Object.assign(new EventEmitter(), {
    state: 'connected',
    remoteParticipants: new Map([['a', { identity: 'a' }]]),
  });
  const send = t.mock.fn();
  const request = t.mock.fn();
  const stop = syncBoardOnJoin(room, send);
  const unsubscribe = requestBoardOnConnect(room, request);
  room.emit(RoomEvent.ConnectionStateChanged, 'signalReconnecting');
  t.mock.timers.tick(3000);
  assert.equal(send.mock.callCount(), 0);
  assert.equal(request.mock.callCount(), 0);
  room.emit(RoomEvent.ConnectionStateChanged, 'connected');
  t.mock.timers.tick(3000);
  assert.equal(send.mock.callCount(), 1);
  assert.equal(request.mock.callCount(), 1);
  stop();
  unsubscribe();
  assert.equal(room.listenerCount(RoomEvent.ConnectionStateChanged), 0);
});
