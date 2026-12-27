import { test } from 'node:test';
import assert from 'node:assert/strict';
import { watchDevicePermission, inputBlocked } from '../src/hooks/watchDevicePermission.ts';
import {
  inputConstraint,
  captureFailure,
  requestPreview,
  retainFallbackId,
} from '../src/hooks/previewCapture.ts';
import { queuedSetDeviceId } from '../src/hooks/trackDeviceSwitchQueue.ts';

const tick = () => new Promise((resolve) => setImmediate(resolve));
const status = (state) => Object.assign(new EventTarget(), { state });

test('недоступная камера не отменяет доступ к микрофону и его change', async () => {
  const mic = status('granted');
  const events = [];
  const a = watchDevicePermission(
    () => {
      throw new TypeError('unsupported');
    },
    (v) => events.push(['camera', v]),
    false,
  );
  const b = watchDevicePermission(
    async () => mic,
    (v) => events.push(['mic', v]),
    false,
  );
  await tick();
  mic.state = 'denied';
  mic.dispatchEvent(new Event('change'));
  a.dispose();
  b.dispose();
  mic.dispatchEvent(new Event('change'));
  assert.deepEqual(events, [
    ['camera', 'unavailable'],
    ['mic', 'granted'],
    ['mic', 'denied'],
  ]);
});

test('разрешение prompt допускает запрос, unavailable не блокирует захват', () => {
  for (const value of ['granted', 'prompt', 'unavailable', undefined])
    assert.equal(inputBlocked(value), false);
  assert.equal(inputBlocked('denied'), true);
});

test('более позднее change отменяет результат незавершённого опроса', async () => {
  const mic = status('prompt');
  const pending = Promise.withResolvers();
  const values = [];
  let first = true;
  const observer = watchDevicePermission(
    () => {
      if (first) {
        first = false;
        return Promise.resolve(mic);
      }
      return pending.promise;
    },
    (v) => values.push(v),
    true,
  );
  await tick();
  const refresh = observer.refresh();
  mic.state = 'granted';
  mic.dispatchEvent(new Event('change'));
  pending.resolve(status('denied'));
  await refresh;
  observer.dispose();
  assert.deepEqual(values, ['prompt', 'granted']);
});

test('размонтирование до ответа исключает обновление состояния', async () => {
  const values = [];
  const observer = watchDevicePermission(
    async () => status('granted'),
    (v) => values.push(v),
    false,
  );
  observer.dispose();
  await tick();
  assert.deepEqual(values, []);
});

test('ошибка обновления разрешения не сбрасывает известный запрет', async () => {
  let fail = false;
  const values = [];
  const observer = watchDevicePermission(
    async () => {
      if (fail) throw new Error('network');
      return status('denied');
    },
    (v) => values.push(v),
    false,
  );
  await tick();
  fail = true;
  await observer.refresh();
  observer.dispose();
  assert.deepEqual(values, ['denied']);
});

test('поздно полученный трек останавливается после отмены', async () => {
  let stopped = 0;
  const values = [];
  const cancel = requestPreview(
    async () => ({
      stop() {
        stopped++;
      },
    }),
    (v) => values.push(v),
    (v) => values.push(v),
  );
  cancel();
  await tick();
  assert.equal(stopped, 1);
  assert.deepEqual(values, []);
});

test('запоздалый отказ предыдущего устройства не маскирует новое', async () => {
  const events = [];
  const cancel = requestPreview(
    () => Promise.reject(new Error('stale')),
    (v) => events.push(v),
    (v) => events.push(v),
  );
  cancel();
  const next = { stop() {} };
  requestPreview(
    async () => next,
    (v) => events.push(v),
    (v) => events.push(v),
  );
  await tick();
  assert.deepEqual(events, [next]);
});

test('системное устройство не получает несуществующий exact id', () => {
  assert.equal(inputConstraint('default'), undefined);
  assert.equal(inputConstraint(''), undefined);
  assert.deepEqual(inputConstraint('usb'), { exact: 'usb' });
});

test('отличает запрет, отсутствующее устройство и занятый источник', () => {
  for (const [name, expected] of Object.entries({
    NotAllowedError: 'access',
    SecurityError: 'access',
    NotFoundError: 'missing',
    OverconstrainedError: 'missing',
    NotReadableError: 'busy',
    AbortError: 'failed',
  })) {
    assert.equal(captureFailure({ name }), expected);
  }
  assert.equal(captureFailure(undefined), 'failed');
});

test('очередь переключений продолжает работать после отказа первого устройства', async () => {
  const order = [];
  const track = {
    async setDeviceId({ exact }) {
      order.push(exact);
      await tick();
      if (exact === 'gone') throw new Error('gone');
      return true;
    },
  };
  const first = queuedSetDeviceId(track, 'gone');
  const second = queuedSetDeviceId(track, 'usb');
  await assert.rejects(first);
  assert.equal(await second, true);
  assert.deepEqual(order, ['gone', 'usb']);
});

for (const error of [
  { name: 'NotFoundError' },
  { name: 'DevicesNotFoundError' },
  { name: 'OverconstrainedError', constraint: 'deviceId' },
  { name: 'OverconstrainedError', constraint: '' },
]) {
  test('однократный резервный захват при ' + JSON.stringify(error), async () => {
    const track = { stop() {} };
    const results = [];
    let fallback = 0;
    requestPreview(
      async () => {
        throw error;
      },
      (next, used) => results.push([next, used]),
      (reason) => results.push(reason),
      async () => {
        fallback++;
        return track;
      },
    );
    await tick();
    assert.equal(fallback, 1);
    assert.deepEqual(results, [[track, true]]);
  });
}

test('нет повторного запроса при отказе в доступе, занятом устройстве или ограничении разрешения', async () => {
  for (const reason of [
    { name: 'NotAllowedError', message: 'Permission denied' },
    { name: 'NotAllowedError', message: 'No device' },
    { name: 'SecurityError' },
    { name: 'NotReadableError' },
    { name: 'OverconstrainedError', constraint: 'width' },
    { name: 'AbortError' },
  ]) {
    const failures = [];
    let attempts = 0;
    requestPreview(
      async () => {
        throw reason;
      },
      () => failures.push('unexpected'),
      (error) => failures.push(error),
      async () => {
        attempts++;
        throw reason;
      },
    );
    await tick();
    assert.equal(attempts, 0);
    assert.deepEqual(failures, [reason]);
  }
  assert.equal(captureFailure({ name: 'NotAllowedError', message: 'No device' }), 'missing');
  assert.equal(
    captureFailure({ name: 'NotAllowedError', message: 'No CoreAudioCaptureSource device' }),
    'missing',
  );
});

test('отмена перед повтором не открывает другое устройство, поздний резервный трек освобождается', async () => {
  const results = [];
  const gate = Promise.withResolvers();
  let attempts = 0,
    stopped = 0;
  const start = () =>
    requestPreview(
      async () => {
        throw { name: 'NotFoundError' };
      },
      (x) => results.push(x),
      (x) => results.push(x),
      async () => {
        attempts++;
        return gate.promise;
      },
    );
  start()();
  await tick();
  assert.equal(attempts, 0);
  const stop = start();
  await tick();
  stop();
  gate.resolve({
    stop() {
      stopped++;
    },
  });
  await tick();
  assert.equal(stopped, 1);
  assert.equal(attempts, 1);
  assert.deepEqual(results, []);
});

test('отказ системного устройства завершает попытку и передаёт последнюю причину', async () => {
  const failures = [];
  let attempts = 0;
  const denied = { name: 'NotAllowedError' };
  requestPreview(
    async () => {
      throw { name: 'NotFoundError' };
    },
    () => failures.push('unexpected'),
    (reason) => failures.push(reason),
    async () => {
      attempts++;
      throw denied;
    },
  );
  await tick();
  assert.equal(attempts, 1);
  assert.deepEqual(failures, [denied]);
});

test('ручной возврат к резервному устройству не возвращает предупреждение', () => {
  for (const id of ['default', 'mic-real', 'camera-real']) {
    let fallback = retainFallbackId(id, id);
    assert.equal(fallback, id);
    fallback = retainFallbackId(fallback, 'other');
    assert.equal(fallback, undefined);
    assert.equal(retainFallbackId(fallback, id), undefined);
  }
});
