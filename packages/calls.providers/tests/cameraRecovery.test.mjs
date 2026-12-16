import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recoverCamera } from '../src/cameraRecovery.ts';

test('отмена во время захвата сохраняет последний кадр', async () => {
  let active = true;
  const restored = await recoverCamera(
    () => active,
    async () => {
      active = false;
    },
    () => true,
  );
  assert.equal(restored, false);
});

test('без живой камеры нельзя считать восстановление успешным', async () => {
  let attempts = 0;
  assert.equal(
    await recoverCamera(
      () => true,
      async () => {
        attempts++;
      },
      () => false,
    ),
    false,
  );
  assert.equal(attempts, 2);
});

test('повтор дожидается, пока захват оживёт', async () => {
  let attempts = 0;
  const result = await recoverCamera(
    () => true,
    async () => {
      attempts++;
    },
    () => attempts >= 2,
  );
  assert.equal(result, true);
  assert.equal(attempts, 2);
});

test('выход до повтора исключает вторую публикацию', async () => {
  let attempts = 0;
  const result = await recoverCamera(
    () => attempts === 0,
    async () => {
      attempts++;
      throw new Error('disconnected');
    },
    () => true,
  );
  assert.equal(result, false);
  assert.equal(attempts, 1);
});

test('успешный повтор восстанавливает камеру', async () => {
  let attempts = 0;
  const result = await recoverCamera(
    () => true,
    async () => {
      if (++attempts === 1) throw new Error('timeout');
    },
    () => true,
  );
  assert.equal(result, true);
  assert.equal(attempts, 2);
});
