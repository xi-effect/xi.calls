import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRoomMedia, screenShareFailure } from '../src/mediaCommand.ts';
import { EventEmitter } from 'node:events';
import { ParticipantEvent, Room, Track } from 'livekit-client';
import { createReconnectMedia, watchLocalMedia } from '../src/reconnect.ts';

const timeout = new Error('publication of local track timed out, no response from server');
const flush = () => new Promise((resolve) => setImmediate(resolve));

function setup(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const calls = [],
    errors = [];
  const local = Object.assign(new EventEmitter(), { getTrackPublication: () => undefined });
  const room = { state: 'connected', localParticipant: local, active: true };
  for (const kind of ['Camera', 'Microphone', 'ScreenShare']) {
    local['is' + kind + 'Enabled'] = false;
    local['set' + kind + 'Enabled'] = async (enabled) => {
      calls.push([kind, enabled]);
      if (enabled) await room.publish?.();
      local['is' + kind + 'Enabled'] = enabled;
    };
  }
  local.createScreenTracks = async () => {
    calls.push(['ScreenShare', true]);
    return [{ stop() {} }];
  };
  local.publishTrack = async () => {
    await room.publish?.();
    local.isScreenShareEnabled = true;
  };
  local.unpublishTrack = async () => {
    local.isScreenShareEnabled = false;
  };
  const memory = createReconnectMedia();
  const media = createRoomMedia(
    room,
    memory,
    () => room.active,
    (error, source) => errors.push([source, error]),
  );
  return { room, local, media, memory, calls, errors };
}

for (const state of ['reconnecting', 'signalReconnecting']) {
  test(
    state + ': отложенный запуск, уже активный трек и отсутствие автодемонстрации',
    async (t) => {
      const { room, local, media, calls, memory } = setup(t);
      room.state = state;
      await media.camera.toggle(true);
      await media.microphone.toggle(true);
      await media.screen.toggle(true);
      media.resume();
      assert.deepEqual(calls, []);
      local.isMicrophoneEnabled = true;
      room.state = 'connected';
      media.resume();
      media.resume();
      await flush();
      assert.deepEqual(calls, [['Camera', true]]);
      assert.deepEqual(memory.getSnapshot(), { audio: true, video: true });
    },
  );
}

test('таймаут при разрыве не запускает публикацию до восстановления', async (t) => {
  const { room, media, calls, errors } = setup(t);
  const gate = Promise.withResolvers();
  room.publish = () => gate.promise;
  media.start(false, true);
  room.state = 'reconnecting';
  gate.reject(timeout);
  await flush();
  t.mock.timers.tick(10000);
  assert.equal(calls.length, 1);
  assert.deepEqual(errors, [['camera', timeout]]);
  room.publish = undefined;
  room.state = 'connected';
  media.resume();
  await flush();
  assert.equal(calls.length, 2);
});

test('запоздалый таймаут после reconnect даёт только один повтор', async (t) => {
  const { room, media, calls, errors } = setup(t);
  room.publish = async () => {
    throw timeout;
  };
  await media.microphone.toggle(true);
  t.mock.timers.tick(999);
  assert.equal(calls.length, 1);
  t.mock.timers.tick(1);
  await flush();
  media.resume();
  t.mock.timers.tick(30000);
  assert.equal(calls.length, 2);
  assert.equal(errors.length, 2);
});

for (const action of ['mute', 'leave', 'reset', 'published']) {
  test('отмена повтора при ' + action, async (t) => {
    const { room, media, calls, local } = setup(t);
    room.publish = async () => {
      throw timeout;
    };
    await media.camera.toggle(true);
    if (action === 'mute') await media.camera.toggle(false);
    if (action === 'leave') room.active = false;
    if (action === 'reset') media.reset();
    if (action === 'published') local.isCameraEnabled = true;
    t.mock.timers.tick(2000);
    await flush();
    assert.deepEqual(
      calls.filter(([, on]) => on),
      [['Camera', true]],
    );
  });
}

test('отпускание push-to-talk при разрыве отменяет включение и сохраняет mute при следующем входе', async (t) => {
  const { room, media, calls } = setup(t);
  room.state = 'reconnecting';
  await media.microphone.toggle(true);
  await media.microphone.toggle(false);
  room.state = 'connected';
  media.resume();
  media.reset();
  media.start(true, false);
  await flush();
  assert.deepEqual(calls, [['Microphone', false]]);
});

test('отказ в доступе и ошибка демонстрации экрана не повторяются', async (t) => {
  const { room, media, calls } = setup(t);
  room.publish = async () => {
    throw new Error('permission denied');
  };
  await media.camera.toggle(true);
  room.publish = async () => {
    throw timeout;
  };
  await media.screen.toggle(true);
  t.mock.timers.tick(2000);
  media.resume();
  assert.equal(calls.length, 2);
});

test('отложенный запуск сохраняется при ручном connect только внутри звонка', async (t) => {
  const { room, media, calls } = setup(t);
  room.state = 'reconnecting';
  await media.camera.toggle(true);
  room.state = 'disconnected';
  media.disconnect();
  room.state = 'connected';
  media.start(false, false);
  await flush();
  assert.deepEqual(calls, [['Camera', true]]);
  room.state = 'reconnecting';
  await media.microphone.toggle(true);
  media.disconnect();
  media.reset();
  room.state = 'connected';
  media.start(false, false);
  assert.deepEqual(calls, [['Camera', true]]);
});

test('первый вход и кнопка не запускают параллельные публикации', async (t) => {
  const { room, media, calls } = setup(t);
  const gate = Promise.withResolvers();
  room.publish = () => gate.promise;
  media.start(true, true);
  const click = media.camera.toggle(true);
  const mute = media.microphone.toggle(false);
  gate.resolve();
  await Promise.all([click, mute]);
  media.start(true, true);
  await flush();
  assert.deepEqual(calls, [
    ['Microphone', true],
    ['Camera', true],
    ['Microphone', false],
  ]);
});

test('после republish возвращает пропавшую камеру, но не снимает mute существующего микрофона', async (t) => {
  const { room, media, local, calls } = setup(t);
  local.isCameraEnabled = local.isMicrophoneEnabled = true;
  room.state = 'signalReconnecting';
  media.interrupt();
  local.isCameraEnabled = local.isMicrophoneEnabled = false;
  local.getTrackPublication = (source) => (source === 'microphone' ? { isMuted: true } : undefined);
  room.state = 'reconnecting';
  media.interrupt();
  room.state = 'connected';
  media.resume();
  await flush();
  media.resume();
  assert.deepEqual(calls, [['Camera', true]]);
});

test('выключение во время republish важнее вернувшегося трека', async (t) => {
  const { room, media, local, calls } = setup(t);
  local.isCameraEnabled = true;
  room.state = 'reconnecting';
  media.interrupt();
  local.isCameraEnabled = false;
  await media.camera.toggle(false);
  local.isCameraEnabled = true;
  room.state = 'connected';
  media.resume();
  await flush();
  assert.equal(local.isCameraEnabled, false);
  assert.deepEqual(calls, [
    ['Camera', false],
    ['Camera', false],
  ]);
});

test('Push-to-Talk: после таймаута не включает микрофон даже без события отпускания', async (t) => {
  const { room, media, local, calls, errors } = setup(t);
  room.publish = async () => {
    throw timeout;
  };
  media.shortcutMicrophone(true);
  await flush();
  room.publish = undefined;
  t.mock.timers.tick(5000);
  media.resume();
  await flush();
  assert.equal(local.isMicrophoneEnabled, false);
  assert.deepEqual(errors, [['microphone', timeout]]);
  assert.deepEqual(calls, [['Microphone', true]]);
  await media.shortcutMicrophone();
  assert.equal(local.isMicrophoneEnabled, true);
});

test('Push-to-Talk: отпускание до завершения публикации поступает сразу', async (t) => {
  const { room, media, local, memory } = setup(t);
  const gate = Promise.withResolvers();
  room.publish = () => gate.promise;
  assert.equal(media.shortcutMicrophone(true), undefined);
  media.shortcutMicrophone(false);
  assert.equal(memory.getSnapshot().audio, false);
  gate.resolve();
  await flush();
  assert.equal(local.isMicrophoneEnabled, false);
});

for (const state of ['reconnecting', 'signalReconnecting', 'disconnected']) {
  test('Push-to-Talk: не возвращается после ' + state, async (t) => {
    const { room, media, local } = setup(t);
    media.shortcutMicrophone(true);
    await flush();
    assert.equal(local.isMicrophoneEnabled, true);
    room.state = state;
    if (state === 'disconnected') {
      media.disconnect();
      local.isMicrophoneEnabled = false;
    } else media.interrupt();
    await flush();
    room.state = 'connected';
    if (state === 'disconnected') media.start(true, false);
    else media.resume();
    await flush();
    assert.equal(local.isMicrophoneEnabled, false);
  });
}

for (const [kind, input, command, source] of [
  ['Microphone', 'audio', 'microphone', Track.Source.Microphone],
  ['Camera', 'video', 'camera', Track.Source.Camera],
]) {
  const live = 'is' + kind + 'Enabled';
  for (const outcome of ['missing', 'muted', 'cancelled']) {
    test(kind + ': публикация завершилась во время переподключения — ' + outcome, async (t) => {
      const { room, media, local, calls, memory } = setup(t);
      media.start(false, false);
      const gate = Promise.withResolvers();
      room.publish = () => gate.promise;
      const started = media[command].toggle(true);
      room.state = 'signalReconnecting';
      media.interrupt();
      gate.resolve();
      await started;
      assert.equal(memory.getSnapshot()[input], true);
      local[live] = false;
      room.state = 'reconnecting';
      media.interrupt();
      if (outcome === 'cancelled') await media[command].toggle(false);
      if (outcome === 'muted') {
        local.getTrackPublication = (key) => (key === source ? { isMuted: true } : undefined);
      }
      room.state = 'connected';
      media.resume();
      await flush();
      media.resume();
      await flush();
      assert.equal(local[live], outcome === 'missing');
      assert.equal(calls.filter(([, on]) => on).length, outcome === 'missing' ? 2 : 1);
    });
  }

  test(kind + ': давний успех не возвращает трек, отсутствовавший до разрыва', async (t) => {
    const { room, media, local, calls } = setup(t);
    await media[command].toggle(true);
    local[live] = false;
    room.state = 'reconnecting';
    media.interrupt();
    room.state = 'connected';
    media.resume();
    await flush();
    assert.deepEqual(calls, [[kind, true]]);
  });

  test(kind + ': повторное нажатие отменяет запуск, включая задержку после таймаута', async (t) => {
    const { media, room, calls, local } = setup(t);
    const button = media[command];
    const states = [];
    const unsubscribe = button.subscribe(() => states.push(button.isStarting()));
    room.state = 'reconnecting';
    await button.toggle();
    assert.equal(states.at(-1), true);
    await button.toggle();
    assert.equal(states.at(-1), false);
    room.state = 'connected';
    media.resume();
    assert.deepEqual(calls, [[kind, false]]);
    room.publish = async () => {
      throw timeout;
    };
    await button.toggle();
    assert.equal(button.isStarting(), true);
    await button.toggle();
    room.publish = undefined;
    t.mock.timers.tick(5000);
    await flush();
    assert.equal(local[live], false);
    assert.equal(button.isStarting(), false);
    assert.equal(calls.filter(([, on]) => on).length, 1);
    unsubscribe();
  });

  test(kind + ': быстрый повторный клик во время захвата отменяет включение', async (t) => {
    const { media, room, local } = setup(t);
    const gate = Promise.withResolvers();
    room.publish = () => gate.promise;
    const first = media[command].toggle();
    const second = media[command].toggle();
    gate.resolve();
    await Promise.all([first, second]);
    assert.equal(local[live], false);
  });

  test(
    kind + ': поздние публикация и unmute после Reconnected физически выключаются',
    async (t) => {
      const { media, room, local, calls, memory } = setup(t);
      const stop = watchLocalMedia(local, media.observe);
      room.state = 'reconnecting';
      media.interrupt();
      await media[command].toggle(false);
      room.state = 'connected';
      media.resume();
      for (const event of ['localTrackPublished', 'trackUnmuted']) {
        local[live] = true;
        local.emit(event, { source, isMuted: false });
        local.emit(event, { source, isMuted: false });
        await flush();
        assert.equal(local[live], false);
        assert.equal(memory.getSnapshot()[input], false);
      }
      assert.equal(calls.length, 3);
      room.publish = async () => local.emit('trackUnmuted', { source, isMuted: false });
      await media[command].toggle(true);
      await flush();
      assert.equal(local[live], true);
      assert.equal(memory.getSnapshot()[input], true);
      stop();
    },
  );

  test(
    kind + ': позднее завершение старого publish после disconnect не отменяет выключение',
    async (t) => {
      const { media, room, local, memory } = setup(t);
      const gate = Promise.withResolvers();
      room.publish = () => gate.promise;
      const start = media[command].toggle(true);
      const stop = media[command].toggle(false);
      room.state = 'disconnected';
      media.disconnect();
      room.state = 'connected';
      media.start(false, false);
      gate.resolve();
      await Promise.all([start, stop]);
      await flush();
      assert.equal(local[live], false);
      assert.equal(memory.getSnapshot()[input], false);
    },
  );

  test(kind + ': при входе сохранённый mute выключает уже активный трек', async (t) => {
    const { media, local } = setup(t);
    await media[command].toggle(false);
    media.disconnect();
    local[live] = true;
    media.start(true, true);
    await flush();
    assert.equal(local[live], false);
  });
}

test('новая публикация, пришедшая во время mute старой, выключается после его завершения', async (t) => {
  const { room, media, local, calls } = setup(t);
  const gate = Promise.withResolvers();
  const original = local.setCameraEnabled;
  local.isCameraEnabled = true;
  local.setCameraEnabled = async () => {
    local.setCameraEnabled = original;
    await gate.promise;
  };
  const stop = media.camera.toggle(false);
  room.state = 'reconnecting';
  media.interrupt();
  room.state = 'connected';
  media.resume();
  media.observe('video', true);
  await flush();
  gate.resolve();
  await stop;
  await flush();
  assert.equal(local.isCameraEnabled, false);
  assert.deepEqual(calls, [['Camera', false]]);
});

test('возврат связи в том же такте не теряет отложенное включение', async (t) => {
  const { room, media, local, calls } = setup(t);
  room.state = 'reconnecting';
  const start = media.camera.toggle();
  room.state = 'connected';
  media.resume();
  await start;
  await flush();
  assert.equal(local.isCameraEnabled, true);
  assert.deepEqual(calls, [['Camera', true]]);
});

test('новый явный запуск во время переподключения отменяет старый запрет mute', async (t) => {
  const { room, media, local, memory } = setup(t);
  await media.microphone.toggle(false);
  room.state = 'reconnecting';
  await media.microphone.toggle();
  local.isMicrophoneEnabled = true;
  media.observe('audio', true);
  await flush();
  room.state = 'connected';
  media.resume();
  assert.equal(local.isMicrophoneEnabled, true);
  assert.equal(memory.getSnapshot().audio, true);
});

test('LiveKit LocalParticipant повторно глушит вернувшиеся дорожки через события SDK', async (t) => {
  // Настоящие getters, set*Enabled и события SDK. Подменяем только публикацию,
  // чтобы тест не требовал сервера и доступа к камере или микрофону.
  const room = new Room();
  room.state = 'connected';
  const local = room.localParticipant;
  const memory = createReconnectMedia();
  const errors = [];
  const media = createRoomMedia(
    room,
    memory,
    () => true,
    (error) => errors.push(error),
  );
  t.after(watchLocalMedia(local, media.observe));
  for (const [command, source, property] of [
    ['microphone', Track.Source.Microphone, 'isMicrophoneEnabled'],
    ['camera', Track.Source.Camera, 'isCameraEnabled'],
  ]) {
    const publication = {
      source,
      isMuted: true,
      track: {},
      async mute() {
        this.isMuted = true;
        local.emit(ParticipantEvent.TrackMuted, this);
      },
      async unmute() {
        this.isMuted = false;
        local.emit(ParticipantEvent.TrackUnmuted, this);
      },
    };
    local.getTrackPublication = (kind) => (kind === source ? publication : undefined);
    await media[command].toggle(true);
    assert.equal(local[property], true);
    await media[command].toggle(false);
    assert.equal(local[property], false);
    await publication.unmute();
    await flush();
    assert.equal(local[property], false);
  }
  assert.deepEqual(errors, []);
});

for (const [error, expected, reported] of [
  [new Error('NotAllowedError: Screen share was cancelled'), 'cancelled', false],
  [new DOMException('Permission dismissed', 'NotAllowedError'), 'cancelled', false],
  [new DOMException('User cancelled', 'AbortError'), 'cancelled', false],
  [new Error('NotAllowedError: Permission denied by user'), 'declined', false],
  [new DOMException('Permission denied by user', 'NotAllowedError'), 'declined', false],
  [new DOMException('Permission denied by system', 'NotAllowedError'), 'blocked', true],
  [new DOMException('Permission denied', 'NotAllowedError'), 'blocked', true],
  [new DOMException('Permissions policy violation', 'SecurityError'), 'blocked', true],
  [new DOMException('Capture failed', 'AbortError'), 'failed', true],
  [new Error('publication of local track timed out, no response from server'), 'failed', true],
]) {
  test('демонстрация экрана: ' + error.toString(), async (t) => {
    const { media, room, calls, errors } = setup(t);
    room.publish = async () => {
      throw error;
    };
    const result = await media.screen.toggle();
    assert.equal(result.ok, false);
    assert.equal(result.error, error);
    assert.equal(screenShareFailure(error), expected);
    assert.deepEqual(errors, reported ? [['screen_share', error]] : []);
    t.mock.timers.tick(10000);
    media.resume();
    assert.deepEqual(calls, [['ScreenShare', true]]);
    room.publish = undefined;
    assert.equal(await media.screen.toggle(), true);
  });
}

test('отказ при остановке экрана и запрет камеры не считаются отменой выбора', async (t) => {
  const { media, room, local, errors } = setup(t);
  const error = new Error('NotAllowedError: Permission denied by user');
  local.isScreenShareEnabled = true;
  local.setScreenShareEnabled = async () => {
    throw error;
  };
  room.publish = async () => {
    throw error;
  };
  await media.screen.toggle();
  await media.camera.toggle(true);
  assert.deepEqual(errors, [
    ['screen_share', error],
    ['camera', error],
  ]);
});

test('закрытие запроса микрофона не скрывает системный запрет или отказ камеры', async (t) => {
  const { room, media, errors } = setup(t);
  const dismissed = new DOMException('Permission dismissed', 'NotAllowedError');
  room.publish = async () => {
    throw dismissed;
  };
  assert.equal((await media.microphone.toggle()).error, dismissed);
  assert.deepEqual(errors, []);
  const blocked = new DOMException('Permission denied by system', 'NotAllowedError');
  room.publish = async () => {
    throw blocked;
  };
  await media.microphone.toggle();
  const busy = new DOMException('Could not start video source', 'NotReadableError');
  room.publish = async () => {
    throw busy;
  };
  await media.camera.toggle();
  assert.deepEqual(errors, [
    ['microphone', blocked],
    ['camera', busy],
  ]);
});

for (const state of ['signalReconnecting', 'reconnecting']) {
  test(state + ': окно выбрано уже после восстановления связи', async (t) => {
    const { room, local, media, errors } = setup(t);
    const picker = Promise.withResolvers();
    const tracks = [{ stop: t.mock.fn() }, { stop: t.mock.fn() }];
    local.createScreenTracks = t.mock.fn(() => picker.promise);
    local.publishTrack = t.mock.fn();
    const pending = media.screen.toggle();
    assert.equal(media.screen.toggle(), pending);
    room.state = state;
    media.interrupt();
    assert.equal(screenShareFailure((await media.screen.toggle()).error), 'interrupted');
    room.state = 'connected';
    media.resume();
    picker.resolve(tracks);
    assert.equal(screenShareFailure((await pending).error), 'interrupted');
    for (const track of tracks) assert.equal(track.stop.mock.callCount(), 1);
    assert.equal(local.publishTrack.mock.callCount(), 0);
    assert.equal(local.createScreenTracks.mock.callCount(), 1);
    assert.deepEqual(errors, []);
  });
}

test('обрыв во время публикации останавливает экран и звук, поздний таймаут не запускает повтор', async (t) => {
  const { room, local, media, errors } = setup(t);
  const audio = Promise.withResolvers();
  const video = { stop: t.mock.fn() };
  const sound = { stop: t.mock.fn() };
  local.createScreenTracks = t.mock.fn(async () => [video, sound]);
  local.publishTrack = async (track) => (track === sound ? audio.promise : undefined);
  local.unpublishTrack = t.mock.fn(async () => {});
  const pending = media.screen.toggle();
  await flush();
  room.state = 'signalReconnecting';
  media.interrupt();
  assert.equal(video.stop.mock.callCount(), 1);
  assert.equal(sound.stop.mock.callCount(), 1);
  room.state = 'connected';
  media.resume();
  audio.reject(new Error('negotiation timed out'));
  assert.equal(screenShareFailure((await pending).error), 'interrupted');
  assert.deepEqual(
    local.unpublishTrack.mock.calls.map((c) => c.arguments[0]),
    [video],
  );
  assert.equal(local.createScreenTracks.mock.callCount(), 1);
  assert.deepEqual(errors, []);
});

test('поздняя публикация после выхода снимается отдельно от новой демонстрации', async (t) => {
  const { room, local, media } = setup(t);
  const pending = Promise.withResolvers();
  const old = { stop: t.mock.fn() };
  const fresh = { stop: t.mock.fn() };
  local.createScreenTracks = async () => [old];
  local.publishTrack = async (track) => {
    if (track === old) await pending.promise;
    else local.isScreenShareEnabled = true;
  };
  local.unpublishTrack = t.mock.fn(async () => {});
  const first = media.screen.toggle();
  await flush();
  room.state = 'disconnected';
  media.disconnect();
  room.state = 'connected';
  local.createScreenTracks = async () => [fresh];
  assert.equal(await media.screen.toggle(), true);
  pending.resolve();
  await first;
  assert.equal(old.stop.mock.callCount(), 1);
  assert.equal(fresh.stop.mock.callCount(), 0);
  assert.equal(local.unpublishTrack.mock.callCount(), 1);
  assert.equal(local.unpublishTrack.mock.calls[0].arguments[0], old);
  room.state = 'reconnecting';
  media.interrupt();
  assert.equal(fresh.stop.mock.callCount(), 0);
  assert.equal(await media.screen.toggle(), false);
});

for (const state of ['signalReconnecting', 'reconnecting']) {
  test(state + ': запуск в очереди за остановкой не переживает обрыв связи', async (t) => {
    const { room, local, media, calls } = setup(t);
    const stop = Promise.withResolvers();
    local.isScreenShareEnabled = true;
    local.setScreenShareEnabled = async (enabled) => {
      assert.equal(enabled, false);
      local.isScreenShareEnabled = false;
      await stop.promise;
    };
    const stopping = media.screen.toggle();
    const queued = media.screen.toggle();
    room.state = state;
    media.interrupt();
    room.state = 'connected';
    media.resume();
    stop.resolve();
    await Promise.all([stopping, queued]);
    assert.deepEqual(calls, []);
    assert.equal(await media.screen.toggle(), true);
    assert.deepEqual(calls, [['ScreenShare', true]]);
  });
}
