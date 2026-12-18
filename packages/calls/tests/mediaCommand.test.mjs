import { createReconnectMedia } from '../../calls.providers/src/reconnect.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMediaToggle, runMediaCommand } from '../../calls.providers/src/mediaCommand.ts';

test('выключение и отказ различаются, исходная ошибка доступна вызывающему коду', async () => {
  const events = [];
  const report = (error) => events.push(error);
  assert.equal(await runMediaCommand(async () => false, report), false);
  const error = new Error('publication timeout');
  const result = await runMediaCommand(async () => {
    throw error;
  }, report);
  assert.equal(result.ok, false);
  assert.equal(result.error, error);
  assert.deepEqual(events, [error]);
});

test('отказ без причины нормализуется, сбой трекера не приводит к rejected promise', async () => {
  const result = await runMediaCommand(
    () => Promise.reject(),
    () => {
      throw new Error('report failed');
    },
  );
  assert.equal(result.ok, false);
  assert.ok(result.error instanceof Error);
});

test('повторные нажатия объединяются, отпускание push-to-talk дожидается публикации', async () => {
  const calls = [];
  const gate = Promise.withResolvers();
  const mic = createMediaToggle(
    () => true,
    () => false,
    async (next) => {
      calls.push(next);
      if (next) await gate.promise;
      return next;
    },
  );
  const first = mic.toggle(true);
  assert.equal(first, mic.toggle(true));
  const mute = mic.toggle(false);
  assert.deepEqual(calls, [true]);
  gate.resolve();
  assert.equal(await first, true);
  assert.equal(await mute, false);
  assert.deepEqual(calls, [true, false]);
});

test('выход отменяет отложенное включение камеры старой сессии', async () => {
  const calls = [];
  const camera = createMediaToggle(
    () => true,
    () => true,
    async (next) => {
      calls.push(next);
      return next;
    },
  );
  const stop = camera.toggle(false);
  const start = camera.toggle(true);
  camera.reset();
  await Promise.all([stop, start]);
  assert.deepEqual(calls, [false]);
});

test('во время переподключения можно выключить устройство, повторное включение заблокировано', async () => {
  const calls = [];
  const camera = createMediaToggle(
    () => false,
    () => true,
    async (next) => {
      calls.push(next);
      return next;
    },
  );
  await camera.toggle(true);
  await camera.toggle(false);
  assert.deepEqual(calls, [false]);
});

test('ошибка публикации передаётся один раз и освобождает очередь для следующего клика', async () => {
  const errors = [];
  let attempts = 0;
  const screen = createMediaToggle(
    () => true,
    () => false,
    (next) =>
      runMediaCommand(
        async () => {
          attempts++;
          if (attempts === 1) throw new Error('negotiation timed out');
          return next;
        },
        (e) => errors.push(e),
      ),
  );
  const failed = screen.toggle();
  assert.equal(attempts, 1);
  assert.equal(screen.toggle(), failed);
  assert.equal((await failed).ok, false);
  assert.equal(await screen.toggle(), true);
  assert.equal(errors.length, 1);
});

for (const input of ['audio', 'video']) {
  test(
    input + ': выключение переживает disconnect, завершение старой публикации и поздний unmute',
    async () => {
      const media = createReconnectMedia();
      const gate = Promise.withResolvers();
      const toggle = createMediaToggle(
        () => true,
        () => false,
        async (next) => {
          if (next) {
            media.observe(input, true);
            await gate.promise;
          }
          return next;
        },
        (enabled) => media.command(input, enabled),
      );
      const start = toggle.toggle(true);
      const mute = toggle.toggle(false);
      assert.equal(media.getSnapshot()[input], false);
      toggle.reset();
      gate.resolve();
      await Promise.all([start, mute]);
      media.observe(input, true);
      assert.equal(media.getSnapshot()[input], false);
      await toggle.toggle(true);
      assert.equal(media.getSnapshot()[input], true);
      media.reset();
      assert.deepEqual(media.getSnapshot(), {});
    },
  );
}

test('неудачное включение не отменяет запрет на автозапуск при reconnect', async () => {
  const media = createReconnectMedia();
  const mic = createMediaToggle(
    () => true,
    () => false,
    async (enabled) => (enabled ? { ok: false, error: new Error('denied') } : false),
    (enabled) => media.command('audio', enabled),
  );
  await mic.toggle(false);
  await mic.toggle(true);
  media.observe('audio', true);
  assert.equal(media.getSnapshot().audio, false);
});
