import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runMediaCommand } from '../src/commands/mediaCommand.ts';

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
