import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  getLessonRecordingSnapshot,
  lessonRecordingSession as session,
} from '../src/ui/Bottom/lessonRecordingSession.ts';

const tick = () => new Promise((resolve) => setImmediate(resolve));
const snapshot = getLessonRecordingSnapshot;

function setup(t) {
  const values = { chunks: [], removed: 0, closed: 0, stopped: 0, saved: [], writes: 0 };
  const video = Object.assign(new EventTarget(), {
    readyState: 'live',
    muted: false,
    getSettings: () => ({ displaySurface: 'browser' }),
    stop() {
      values.stopped++;
    },
  });
  const stream = { getTracks: () => [video], getVideoTracks: () => [video] };
  values.stream = stream;
  const writable = {
    async write(chunk) {
      values.writes++;
      if (values.full) throw new DOMException('full', 'QuotaExceededError');
      values.chunks.push(chunk);
    },
    async close() {
      if (values.closeError) throw new Error('close failed');
    },
  };
  const directory = {
    async getFileHandle(name) {
      return {
        async createWritable() {
          return writable;
        },
        async getFile() {
          if (values.readError) throw new Error('read failed');
          return new File(values.chunks, name);
        },
      };
    },
    async removeEntry() {
      values.removed++;
    },
  };
  class AudioContext {
    state = 'suspended';
    constructor() {
      if (values.noAudio) throw new Error('audio unavailable');
    }
    createMediaStreamDestination() {
      return { stream: { getAudioTracks: () => [{}], getTracks: () => [] } };
    }
    createGain() {
      return { gain: {}, connect() {} };
    }
    createConstantSource() {
      return { connect() {}, start() {}, stop() {} };
    }
    async resume() {
      if (values.resumeError) throw new Error('resume failed');
      this.state = 'running';
    }
    async close() {
      values.closed++;
    }
  }
  class Recorder extends EventTarget {
    static isTypeSupported() {
      return true;
    }
    start() {
      this.state = 'recording';
      values.recorder = this;
    }
    stop() {
      this.state = 'inactive';
      this.dispatchEvent(new Event('stop'));
    }
  }
  const globals = {
    window: {
      AudioContext,
      addEventListener() {},
      showSaveFilePicker: async () => ({
        createWritable: async () =>
          new WritableStream({
            write(chunk) {
              values.saved.push(...chunk);
            },
          }),
      }),
    },
    navigator: {
      mediaDevices: { getDisplayMedia: async () => values.capture ?? stream },
      storage: { getDirectory: async () => directory },
    },
    MediaRecorder: Recorder,
    MediaStream: class {},
  };
  for (const [key, value] of Object.entries(globals)) {
    const prev = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (prev) Object.defineProperty(globalThis, key, prev);
      else delete globalThis[key];
    });
  }
  t.after(async () => {
    await session.finish({ gesture: false });
    while (snapshot().pendingName) session.discardLatest();
  });
  values.write = (data) => values.recorder.ondataavailable({ data: new Blob([data]) });
  return values;
}

test('повторное чтение после ошибки сохраняет оригинал до успешного копирования', async (t) => {
  const v = setup(t);
  session.start([]);
  await tick();
  v.write('lesson');
  v.readError = true;
  await session.finish({ gesture: true });
  assert.equal(snapshot().phase, 'idle');
  assert.ok(snapshot().pendingName);
  assert.equal(v.removed, 0);
  const picker = window.showSaveFilePicker;
  window.showSaveFilePicker = undefined;
  session.saveLatest();
  await tick();
  assert.ok(snapshot().pendingName);
  assert.equal(v.removed, 0);
  window.showSaveFilePicker = picker;
  v.readError = false;
  session.saveLatest();
  await tick();
  assert.equal(Buffer.from(v.saved).toString(), 'lesson');
  assert.equal(v.removed, 1);
  assert.equal(snapshot().pendingName, null);
});

test('переполнение диска останавливает запись и сохраняет только подтверждённые фрагменты', async (t) => {
  const v = setup(t);
  session.start([]);
  await tick();
  v.write('first');
  await tick();
  v.full = true;
  v.write('second');
  v.write('third');
  await tick();
  assert.equal(snapshot().phase, 'idle');
  assert.equal(v.stopped, 1);
  assert.equal(v.writes, 2);
  assert.equal(v.removed, 0);
  assert.ok(snapshot().pendingName);
  session.saveLatest();
  await tick();
  assert.equal(Buffer.from(v.saved).toString(), 'first');
});

test('отказ первой записи не выдаёт пустой файл за сохранённый', async (t) => {
  const v = setup(t);
  session.start([]);
  await tick();
  v.full = true;
  v.write('lost');
  await tick();
  assert.equal(snapshot().phase, 'idle');
  assert.equal(snapshot().pendingName, null);
  assert.equal(v.saved.length, 0);
});

test('ошибка закрытия хранилища не ведёт к удалению или автоматическому экспорту', async (t) => {
  const v = setup(t);
  session.start([]);
  await tick();
  v.write('lesson');
  v.closeError = true;
  await session.finish({ gesture: true });
  assert.equal(v.saved.length, 0);
  assert.equal(v.removed, 0);
  assert.ok(snapshot().pendingName);
});

test('после отказа AudioContext можно повторить запуск и завершить запись', async (t) => {
  const v = setup(t);
  v.noAudio = true;
  session.start([]);
  await tick();
  assert.equal(snapshot().phase, 'idle');
  v.noAudio = false;
  session.start([]);
  await tick();
  assert.equal(snapshot().phase, 'recording');
  v.write('ok');
  await session.finish({ gesture: true });
  assert.equal(Buffer.from(v.saved).toString(), 'ok');
  assert.equal(v.closed, 1);
});

test('при отказе resume поздно разрешённый захват сразу останавливается', async (t) => {
  const v = setup(t);
  const gate = Promise.withResolvers();
  v.capture = gate.promise;
  v.resumeError = true;
  session.start([]);
  await tick();
  assert.equal(snapshot().phase, 'idle');
  assert.equal(v.closed, 1);
  gate.resolve(v.stream);
  await tick();
  assert.equal(v.stopped, 1);
});

test('при недоступном хранилище запись можно экспортировать из памяти', async (t) => {
  const v = setup(t);
  navigator.storage = undefined;
  session.start([]);
  await tick();
  v.write('part1');
  v.write('part2');
  await session.finish({ gesture: true });
  assert.equal(Buffer.from(v.saved).toString(), 'part1part2');
  assert.equal(v.writes, 0);
  assert.equal(snapshot().phase, 'idle');
  assert.equal(snapshot().pendingName, null);
});

test('если запись на диск отклонена во время остановки, не подтверждаем сохранение', async (t) => {
  const v = setup(t);
  session.start([]);
  await tick();
  v.write('first');
  await tick();
  v.full = true;
  v.write('lost');
  await session.finish({ gesture: true });
  assert.equal(v.saved.length, 0);
  assert.equal(v.removed, 0);
  assert.equal(v.stopped, 1);
  assert.equal(snapshot().phase, 'idle');
  assert.ok(snapshot().pendingName);
});

test('после inactive ждём последний фрагмент и открываем диалог от имени окна', async (t) => {
  const v = setup(t);
  const picker = window.showSaveFilePicker;
  window.showSaveFilePicker = function (options) {
    assert.equal(this, window);
    return picker(options);
  };
  session.start([]);
  await tick();
  v.write('first');
  v.recorder.state = 'inactive';
  const finishing = session.finish({ gesture: true });
  await tick();
  assert.equal(v.closed, 0);
  v.write('last');
  v.recorder.dispatchEvent(new Event('stop'));
  await finishing;
  assert.equal(Buffer.from(v.saved).toString(), 'firstlast');
  assert.equal(v.closed, 1);
});

test('самопроизвольная остановка рекордера оставляет файл для скачивания', async (t) => {
  const v = setup(t);
  session.start([]);
  await tick();
  v.write('video');
  v.recorder.stop();
  await tick();
  assert.equal(snapshot().phase, 'idle');
  assert.ok(snapshot().pendingName);
  assert.equal(v.stopped, 1);
});

test('в узком окне приложения доступна запись через API хоста', async (t) => {
  setup(t);
  const { supportsLessonRecording } = await import('../src/ui/Bottom/supportsLessonRecording.ts');
  assert.equal(supportsLessonRecording(true, false), false);
  assert.equal(supportsLessonRecording(true, true), true);
  navigator.mediaDevices = {};
  window.sovliumDesktop = { recording: {} };
  assert.equal(supportsLessonRecording(true, false), true);
  assert.equal(supportsLessonRecording(false, true), false);
});
