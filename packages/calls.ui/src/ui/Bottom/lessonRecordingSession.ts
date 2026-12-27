import i18n from 'i18next';
import { toast } from 'sonner';
import { useLessonRecordingControlsStore, type LessonRecordingPhaseT } from '@xipkg/calls-store';
import type { ConferenceAudioSourceT } from '@xipkg/calls-hooks';

type Phase = LessonRecordingPhaseT;

type SaveChoice =
  | { kind: 'handle'; handle: FileSystemFileHandle }
  | { kind: 'cancelled' }
  | { kind: 'unavailable' }
  | { kind: 'skipped' };

type PublishPresence = (active: boolean, startedAt: number | null) => void;

type PendingRecording = {
  downloadName: string;
  /** Уже собранный файл этой сессии. После перезагрузки его ещё нет в памяти. */
  file: File | null;
  load: () => Promise<File | null>;
  discard: () => Promise<void>;
};

export type LessonRecordingSnapshot = {
  phase: Phase;
  startedAt: number | null;
  pendingName: string | null;
};

const FILE_PREFIX = 'Sovlium lesson ';
/** 1080p30 и 5 Мбит/с: час урока около 2 ГБ, а не 7 ГБ при 16 Мбит/с и 60 кадрах. */
const VIDEO_BITS_PER_SECOND = 5_000_000;
const AUDIO_BITS_PER_SECOND = 128_000;
const DOWNLOAD_URL_TTL_MS = 30 * 60 * 1000;

type SaveFilePicker = (options: {
  id?: string;
  suggestedName?: string;
  startIn?: 'downloads';
  types?: Array<{ description?: string; accept: Record<string, string[]> }>;
}) => Promise<FileSystemFileHandle>;

type DirectoryEntries = FileSystemDirectoryHandle & {
  entries(): AsyncIterable<[string, FileSystemHandle]>;
};

type MixedInput = {
  sourceTrack: MediaStreamTrack;
  clone: MediaStreamTrack | null;
  node: MediaStreamAudioSourceNode | null;
  /** Узел создан, когда трек уже отдавал звук. Иначе Chrome оставляет его немым и после unmute. */
  connectedLive: boolean;
  onUnmute: () => void;
  onEnded: () => void;
  timer: number;
};

class RecordingMixer {
  private readonly context: AudioContext;
  private readonly destination: MediaStreamAudioDestinationNode;
  private readonly inputs = new Map<string, MixedInput>();
  private readonly keepAlive: AudioScheduledSourceNode;

  constructor() {
    const Ctx = window.AudioContext;
    if (!Ctx) throw new Error('AudioContext is not available');
    this.context = new Ctx();
    try {
      this.destination = this.context.createMediaStreamDestination();
      const gain = this.context.createGain();
      gain.gain.value = 0;
      gain.connect(this.destination);
      this.keepAlive = this.context.createConstantSource?.() ?? this.context.createOscillator();
      this.keepAlive.connect(gain);
      this.keepAlive.start();
    } catch (error) {
      void this.context.close().catch(() => undefined);
      throw error;
    }
  }

  get isRunning(): boolean {
    return this.context.state === 'running';
  }

  get audioTrack(): MediaStreamTrack {
    const [track] = this.destination.stream.getAudioTracks();
    if (!track) throw new Error('Audio mixer has no destination track');
    return track;
  }

  async resume(): Promise<void> {
    if (this.context.state === 'suspended') await this.context.resume();
  }

  sync(sources: ConferenceAudioSourceT[]): void {
    const next = new Map(sources.map((source) => [source.id, source.track]));
    for (const [id, input] of this.inputs) {
      const track = next.get(id);
      if (!track || track !== input.sourceTrack || track.readyState === 'ended') this.detach(id);
    }
    for (const [id, track] of next) {
      if (track.readyState === 'ended') continue;
      if (!this.inputs.has(id)) this.attach(id, track);
      else this.followSource(id);
    }
  }

  async close(): Promise<void> {
    for (const id of [...this.inputs.keys()]) this.detach(id);
    try {
      this.keepAlive.stop();
    } catch {
      // Контекст уже закрыт.
    }
    this.destination.stream.getTracks().forEach((track) => track.stop());
    await this.context.close().catch(() => undefined);
  }

  private attach(id: string, track: MediaStreamTrack): void {
    const onEnded = () => this.detach(id);
    const onUnmute = () => {
      const input = this.inputs.get(id);
      if (!input || input.connectedLive) return;
      this.releaseNode(input);
      this.connect(id);
    };
    const input: MixedInput = {
      sourceTrack: track,
      clone: null,
      node: null,
      connectedLive: false,
      onUnmute,
      onEnded,
      timer: 0,
    };
    this.inputs.set(id, input);
    track.addEventListener('ended', onEnded);
    track.addEventListener('unmute', onUnmute);
    if (track.muted) input.timer = window.setTimeout(() => this.connect(id), 1500);
    else this.connect(id);
  }

  private connect(id: string): void {
    const input = this.inputs.get(id);
    if (!input || input.node || input.sourceTrack.readyState === 'ended') return;
    window.clearTimeout(input.timer);
    input.timer = 0;
    try {
      // Клон, а не исходный трек: тот же микрофон уже уходит в WebRTC,
      // и Chrome часто отдаёт в AudioContext тишину. enabled у клона свой,
      // поэтому mute LiveKit (enabled = false) нужно копировать отдельно.
      const clone = input.sourceTrack.clone();
      clone.enabled = input.sourceTrack.enabled;
      const node = this.context.createMediaStreamSource(new MediaStream([clone]));
      node.connect(this.destination);
      input.clone = clone;
      input.node = node;
      input.connectedLive = !input.sourceTrack.muted && input.sourceTrack.enabled;
    } catch (error) {
      console.warn('Lesson recording: audio source was skipped', error);
    }
  }

  private followSource(id: string): void {
    const input = this.inputs.get(id);
    if (!input || input.sourceTrack.readyState === 'ended') return;
    const audible = input.sourceTrack.enabled && !input.sourceTrack.muted;
    if (!input.node) {
      if (audible) this.connect(id);
      return;
    }
    if (!input.connectedLive && audible) {
      this.releaseNode(input);
      this.connect(id);
      return;
    }
    if (input.clone) input.clone.enabled = input.sourceTrack.enabled;
  }

  private detach(id: string): void {
    const input = this.inputs.get(id);
    if (!input) return;
    window.clearTimeout(input.timer);
    input.sourceTrack.removeEventListener('unmute', input.onUnmute);
    input.sourceTrack.removeEventListener('ended', input.onEnded);
    this.releaseNode(input);
    this.inputs.delete(id);
  }

  private releaseNode(input: MixedInput): void {
    input.node?.disconnect();
    input.node = null;
    input.clone?.stop();
    input.clone = null;
    input.connectedLive = false;
  }
}

class RecordingSink {
  private chain: Promise<void> = Promise.resolve();
  private closed = false;
  private bytes = 0;

  private readonly writable: FileSystemWritableFileStream | null;
  private readonly chunks: Blob[] | null;
  private readonly directory: FileSystemDirectoryHandle | null;
  private readonly onFailure: () => void;
  readonly downloadName: string;
  private failed = false;

  constructor(
    downloadName: string,
    writable: FileSystemWritableFileStream | null,
    directory: FileSystemDirectoryHandle | null,
    onFailure: () => void,
  ) {
    this.downloadName = downloadName;
    this.writable = writable;
    this.chunks = writable ? null : [];
    this.directory = directory;
    this.onFailure = onFailure;
  }

  get size(): number {
    return this.bytes;
  }

  get interrupted(): boolean {
    return this.failed;
  }

  write(blob: Blob): void {
    if (this.closed || this.failed || blob.size <= 0) return;
    this.chain = this.chain.then(async () => {
      if (this.failed) return;
      try {
        if (this.writable) await this.writable.write(blob);
        else this.chunks?.push(blob);
        this.bytes += blob.size;
      } catch (error) {
        this.failed = true;
        console.warn('Lesson recording: write failed', error);
        this.onFailure();
      }
    });
  }

  async close(): Promise<void> {
    this.closed = true;
    await this.chain;
    try {
      await this.writable?.close();
    } catch (error) {
      this.failed = true;
      console.warn('Lesson recording: failed to close the file', error);
    }
  }

  async file(): Promise<File | null> {
    if (this.bytes <= 0) return null;
    if (this.directory) {
      const handle = await this.directory.getFileHandle(this.downloadName);
      return handle.getFile();
    }
    if (!this.chunks?.length) return null;
    return new File(this.chunks, this.downloadName, {
      type: this.chunks[0]?.type || 'video/webm',
    });
  }

  async discard(): Promise<void> {
    if (!this.directory) return;
    await this.directory.removeEntry(this.downloadName).catch(() => undefined);
  }
}

class CaptureRejected extends Error {
  constructor() {
    super('capture rejected');
    this.name = 'CaptureRejected';
  }
}

const listeners = new Set<() => void>();
let snapshot: LessonRecordingSnapshot = { phase: 'idle', startedAt: null, pendingName: null };
let lifecycleInstalled = false;

function notify(next: LessonRecordingSnapshot): void {
  snapshot = next;
  listeners.forEach((listener) => listener());
}

export function subscribeLessonRecording(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getLessonRecordingSnapshot(): LessonRecordingSnapshot {
  return snapshot;
}

function text(key: string): string {
  return i18n.t(key, { ns: 'calls' });
}

function fileName(extension: string): string {
  const date = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${FILE_PREFIX}${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()} ${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}.${extension}`;
}

function recordingMime(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
    'video/mp4',
  ];
  return candidates.find((mime) => MediaRecorder.isTypeSupported(mime)) ?? '';
}

function extensionForMime(mime: string): string {
  return mime.includes('mp4') ? 'mp4' : 'webm';
}

function pickerTypes(
  name: string,
): Array<{ description?: string; accept: Record<string, string[]> }> {
  if (name.endsWith('.mp4')) {
    return [{ description: 'MP4', accept: { 'video/mp4': ['.mp4'] } }];
  }
  return [{ description: 'WebM', accept: { 'video/webm': ['.webm'] } }];
}

function isUserCancel(error: unknown): boolean {
  return (
    error instanceof DOMException &&
    (error.name === 'NotAllowedError' || error.name === 'AbortError')
  );
}

function getSavePicker(): SaveFilePicker | null {
  if (typeof window === 'undefined') return null;
  const picker = (window as Window & { showSaveFilePicker?: SaveFilePicker }).showSaveFilePicker;
  return typeof picker === 'function' ? picker.bind(window) : null;
}

function requestSaveHandle(suggestedName: string): Promise<SaveChoice> {
  const picker = getSavePicker();
  if (!picker) return Promise.resolve({ kind: 'unavailable' });
  try {
    return picker({
      id: 'xi-lesson-recording',
      suggestedName,
      startIn: 'downloads',
      types: pickerTypes(suggestedName),
    })
      .then((handle) => ({ kind: 'handle' as const, handle }))
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') {
          return { kind: 'cancelled' as const };
        }
        console.warn('Lesson recording: save picker failed', error);
        return { kind: 'unavailable' as const };
      });
  } catch (error) {
    console.warn('Lesson recording: save picker failed', error);
    return Promise.resolve({ kind: 'unavailable' });
  }
}

function anchorDownload(file: Blob, name: string): void {
  const url = URL.createObjectURL(file);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.style.display = 'none';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_URL_TTL_MS);
}

async function writeToHandle(file: File, handle: FileSystemFileHandle): Promise<void> {
  const writable = await handle.createWritable();
  try {
    await file.stream().pipeTo(writable);
  } catch (error) {
    await writable.abort().catch(() => undefined);
    throw error;
  }
}

function waitForFrames(track: MediaStreamTrack): Promise<void> {
  if (track.readyState === 'ended') return Promise.reject(new Error('capture ended'));
  if (!track.muted) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const finish = (error?: Error) => {
      window.clearTimeout(timer);
      track.removeEventListener('unmute', onUnmute);
      track.removeEventListener('ended', onEnded);
      if (error) reject(error);
      else resolve();
    };
    const onUnmute = () => finish();
    const onEnded = () => finish(new Error('capture ended'));
    const timer = window.setTimeout(() => finish(), 2000);
    track.addEventListener('unmute', onUnmute);
    track.addEventListener('ended', onEnded);
  });
}

async function openSink(downloadName: string, onFailure: () => void): Promise<RecordingSink> {
  try {
    if (typeof navigator.storage?.getDirectory === 'function') {
      const directory = await navigator.storage.getDirectory();
      const handle = await directory.getFileHandle(downloadName, { create: true });
      const writable = await handle.createWritable();
      return new RecordingSink(downloadName, writable, directory, onFailure);
    }
  } catch (error) {
    console.warn('Lesson recording: OPFS is unavailable, keeping the file in memory', error);
  }
  return new RecordingSink(downloadName, null, null, onFailure);
}

async function readStoredRecordings(
  isWriting: (name: string) => boolean,
): Promise<PendingRecording[]> {
  if (typeof navigator.storage?.getDirectory !== 'function') return [];
  try {
    const directory = await navigator.storage.getDirectory();
    const found: PendingRecording[] = [];
    for await (const [name, handle] of (directory as DirectoryEntries).entries()) {
      if (handle.kind !== 'file' || !name.startsWith(FILE_PREFIX) || isWriting(name)) continue;
      const fileHandle = handle as FileSystemFileHandle;
      let file: File;
      try {
        file = await fileHandle.getFile();
      } catch (error) {
        console.warn('Lesson recording: skipped an unreadable file', error);
        continue;
      }
      if (isWriting(name)) continue;
      // Незакрытая запись другой вкладки тоже может выглядеть пустой.
      if (file.size <= 0) continue;
      found.push({
        downloadName: name,
        file: null,
        load: () => fileHandle.getFile(),
        discard: () => directory.removeEntry(name).catch(() => undefined),
      });
    }
    return found;
  } catch (error) {
    console.warn('Lesson recording: failed to read saved files', error);
    return [];
  }
}

class LessonRecordingSession {
  private phase: Phase = 'idle';
  private startedAt: number | null = null;
  private pending: PendingRecording[] = [];
  private runId = 0;
  private stopPromise: Promise<void> | null = null;
  private publish: PublishPresence | null = null;
  private mixer: RecordingMixer | null = null;
  private sink: RecordingSink | null = null;
  private recorder: MediaRecorder | null = null;
  private stopped: Promise<void> | null = null;
  private video: MediaStream | null = null;
  private detachEnded: (() => void) | null = null;
  private downloadName = '';
  private latestSources: ConferenceAudioSourceT[] = [];
  private restored = false;

  setPublish(publish: PublishPresence): void {
    this.publish = publish;
  }

  syncAudio(sources: ConferenceAudioSourceT[]): void {
    this.latestSources = sources;
    this.mixer?.sync(sources);
  }

  start(sources: ConferenceAudioSourceT[]): void {
    if (this.phase !== 'idle') return;
    installLifecycle();
    this.latestSources = sources;
    this.runId += 1;
    const run = this.runId;
    this.phase = 'starting';
    this.emit();
    void this.begin(run);
  }

  finish(options: { gesture: boolean }): Promise<void> {
    if (this.stopPromise) return this.stopPromise;
    if (this.phase === 'starting') {
      this.runId += 1;
      this.phase = 'idle';
      this.startedAt = null;
      this.emit();
      return Promise.resolve();
    }
    if (this.phase !== 'recording') return Promise.resolve();

    this.phase = 'stopping';
    this.publish?.(false, null);
    const choice = options.gesture
      ? requestSaveHandle(this.downloadName)
      : Promise.resolve<SaveChoice>({ kind: 'skipped' });
    this.stopPromise = this.finalize(choice).finally(() => {
      this.stopPromise = null;
    });
    this.emit();
    return this.stopPromise;
  }

  saveLatest(): void {
    const pending = this.pending[this.pending.length - 1];
    if (!pending || this.isWriting(pending.downloadName)) return;
    if (!getSavePicker()) {
      void this.downloadPending(pending);
      return;
    }
    const choice = requestSaveHandle(pending.downloadName);
    void this.commit(pending, choice);
  }

  discardLatest(): void {
    const pending = this.pending[this.pending.length - 1];
    if (!pending || this.isWriting(pending.downloadName)) return;
    this.pending = this.pending.filter((item) => item !== pending);
    this.emit();
    void pending.discard();
  }

  holdsPage(): boolean {
    return this.phase === 'recording' || this.phase === 'stopping';
  }

  flushOnPageHide(): void {
    if (this.phase !== 'recording') return;
    void this.finish({ gesture: false });
  }

  restore(): void {
    if (this.restored) return;
    this.restored = true;
    const isWriting = (name: string) => this.isWriting(name);
    void readStoredRecordings(isWriting).then((found) => {
      for (const item of found) {
        if (this.isWriting(item.downloadName)) continue;
        this.addPending(item);
      }
    });
  }

  private isWriting(name: string): boolean {
    return this.phase !== 'idle' && name === this.downloadName && this.downloadName !== '';
  }

  private emit(): void {
    notify({
      phase: this.phase,
      startedAt: this.startedAt,
      pendingName: this.pending[this.pending.length - 1]?.downloadName ?? null,
    });
  }

  private addPending(item: PendingRecording): void {
    if (this.pending.some((entry) => entry.downloadName === item.downloadName)) return;
    this.pending.push(item);
    this.emit();
  }

  private async begin(run: number): Promise<void> {
    let mixer: RecordingMixer | null = null;
    const captureState: { stream?: MediaStream; cancelled: boolean } = { cancelled: false };
    let sink: RecordingSink | null = null;
    let recorder: MediaRecorder | null = null;
    let downloadName = '';
    try {
      mixer = new RecordingMixer();
      // Оба вызова должны начаться в пользовательском жесте. Если звук отказал,
      // закрываем и тот захват, который разрешили уже после завершения запуска.
      const capture = navigator.mediaDevices
        .getDisplayMedia({
          video: {
            frameRate: { ideal: 30 },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
            displaySurface: 'browser',
          },
          audio: false,
          preferCurrentTab: true,
          selfBrowserSurface: 'include',
          monitorTypeSurfaces: 'exclude',
        } as DisplayMediaStreamOptions)
        .then((value) => {
          if (captureState.cancelled || run !== this.runId) {
            value.getTracks().forEach((track) => track.stop());
            throw new DOMException('Aborted', 'AbortError');
          }
          captureState.stream = value;
          return value;
        });
      const [captured] = await Promise.all([capture, mixer.resume()]);
      this.ensureCurrent(run);
      const [video] = captured.getVideoTracks();
      if (!video || video.getSettings().displaySurface === 'monitor') {
        throw new CaptureRejected();
      }
      video.contentHint = 'detail';
      await waitForFrames(video);
      this.ensureCurrent(run);
      if (mixer.isRunning === false) await mixer.resume();
      this.ensureCurrent(run);
      mixer.sync(this.latestSources);
      if (!mixer.isRunning) toast.error(text('bottomBar.recordingNoAudio'));

      const mimeType = recordingMime();
      downloadName = fileName(extensionForMime(mimeType));
      this.downloadName = downloadName;
      sink = await openSink(downloadName, () => {
        if (this.sink === sink && this.phase === 'recording') {
          void this.finish({ gesture: false });
        }
      });
      this.ensureCurrent(run);

      mixer.sync(this.latestSources);
      const tracks = [video];
      if (mixer.isRunning) tracks.push(mixer.audioTrack);
      recorder = new MediaRecorder(
        new MediaStream(tracks),
        mimeType
          ? {
              mimeType,
              videoBitsPerSecond: VIDEO_BITS_PER_SECOND,
              audioBitsPerSecond: AUDIO_BITS_PER_SECOND,
            }
          : {
              videoBitsPerSecond: VIDEO_BITS_PER_SECOND,
              audioBitsPerSecond: AUDIO_BITS_PER_SECOND,
            },
      );
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) sink?.write(event.data);
      };
      recorder.onerror = (event) => {
        console.warn('Lesson recording: recorder failed', event.error);
        if (this.recorder !== recorder || this.phase !== 'recording') return;
        toast.error(text('bottomBar.recordingInterrupted'));
        void this.finish({ gesture: false });
      };
      const onEnded = () => {
        void this.finish({ gesture: navigator.userActivation?.isActive ?? false });
      };
      video.addEventListener('ended', onEnded);

      const stopped = new Promise<void>((resolve) => {
        recorder?.addEventListener('stop', () => resolve(), { once: true });
      });
      recorder.start(1000);
      this.stopped = stopped;
      void stopped.then(() => {
        if (this.recorder === recorder && this.phase === 'recording') {
          toast.error(text('bottomBar.recordingInterrupted'));
          void this.finish({ gesture: false });
        }
      });
      this.mixer = mixer;
      this.sink = sink;
      this.recorder = recorder;
      this.video = captured;
      this.downloadName = downloadName;
      this.detachEnded = () => video.removeEventListener('ended', onEnded);
      const started = Date.now();
      this.startedAt = started;
      this.phase = 'recording';
      this.emit();
      this.publish?.(true, started);
    } catch (error) {
      captureState.cancelled = true;
      if (run === this.runId && this.video === captureState.stream) {
        this.detachEnded?.();
        this.detachEnded = null;
        this.video = null;
        this.recorder = null;
        this.sink = null;
        this.mixer = null;
      }
      if (recorder && recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          // Рекордер уже остановлен вместе с захватом.
        }
      }
      await sink?.close().catch(() => undefined);
      await sink?.discard().catch(() => undefined);
      captureState.stream?.getTracks().forEach((track) => track.stop());
      await mixer?.close().catch(() => undefined);
      if (run !== this.runId) return;
      if (this.downloadName === downloadName) this.downloadName = '';
      this.phase = 'idle';
      this.startedAt = null;
      this.emit();
      if (isUserCancel(error)) return;
      console.warn('Lesson recording: failed to start', error);
      toast.error(
        text(
          error instanceof CaptureRejected
            ? 'bottomBar.recordingTabOnly'
            : 'bottomBar.recordingFailed',
        ),
      );
    }
  }

  private ensureCurrent(run: number): void {
    if (run !== this.runId) throw new DOMException('Aborted', 'AbortError');
  }

  private async finalize(choice: Promise<SaveChoice>): Promise<void> {
    const recorder = this.recorder;
    const sink = this.sink;
    const downloadName = this.downloadName;
    this.detachEnded?.();
    this.detachEnded = null;
    // inactive может наступить до последнего dataavailable и события stop.
    try {
      if (recorder && recorder.state !== 'inactive') recorder.stop();
      await this.stopped;
    } catch {
      toast.error(text('bottomBar.recordingInterrupted'));
    }
    this.stopped = null;
    await sink?.close();
    this.video?.getTracks().forEach((track) => track.stop());
    this.video = null;
    this.recorder = null;
    this.sink = null;
    const mixer = this.mixer;
    this.mixer = null;
    await mixer?.close().catch(() => undefined);

    const result = await choice;
    if (sink?.interrupted) toast.error(text('bottomBar.recordingWriteFailed'));
    if (sink && sink.size > 0) {
      // Ошибка чтения не означает, что записи нет. Оставляем исходник и
      // повторно открываем файл при следующем нажатии «Скачать».
      const pending: PendingRecording = {
        downloadName,
        file: null,
        load: () => sink.file(),
        discard: () => sink.discard(),
      };
      try {
        const file = await pending.load();
        if (!file?.size) throw new Error('Recording is not readable');
        pending.file = file;
        if (result.kind === 'handle' && !sink.interrupted) {
          await writeToHandle(file, result.handle);
          await pending.discard();
          toast.success(text('bottomBar.recordingSaved'));
        } else {
          this.addPending(pending);
        }
      } catch (error) {
        console.warn('Lesson recording: failed to read or copy the file', error);
        this.addPending(pending);
        toast.error(text('bottomBar.recordingSaveFailed'));
      }
    } else if (sink && !sink.interrupted) {
      await sink.discard();
      toast.error(text('bottomBar.recordingEmpty'));
    }

    this.phase = 'idle';
    this.startedAt = null;
    this.downloadName = '';
    this.emit();
  }

  private async downloadPending(pending: PendingRecording): Promise<void> {
    try {
      const file = pending.file ?? (await pending.load());
      if (!file?.size) throw new Error('Recording is not readable');
      anchorDownload(file, pending.downloadName);
    } catch (error) {
      console.warn('Lesson recording: failed to download', error);
      toast.error(text('bottomBar.recordingSaveFailed'));
      return;
    }
    this.pending = this.pending.filter((item) => item !== pending);
    this.emit();
    window.setTimeout(() => void pending.discard(), DOWNLOAD_URL_TTL_MS);
    toast.success(text('bottomBar.recordingSaved'));
  }

  private async commit(pending: PendingRecording, choice: Promise<SaveChoice>): Promise<void> {
    const result = await choice;
    if (result.kind !== 'handle') return;
    try {
      const file = pending.file ?? (await pending.load());
      if (!file || file.size <= 0) {
        toast.error(text('bottomBar.recordingSaveFailed'));
        return;
      }
      await writeToHandle(file, result.handle);
      await pending.discard();
      this.pending = this.pending.filter((item) => item !== pending);
      this.emit();
      toast.success(text('bottomBar.recordingSaved'));
    } catch (error) {
      console.warn('Lesson recording: failed to save', error);
      toast.error(text('bottomBar.recordingSaveFailed'));
    }
  }
}

export const lessonRecordingSession = new LessonRecordingSession();

function installLifecycle(): void {
  if (lifecycleInstalled || typeof window === 'undefined') return;
  lifecycleInstalled = true;
  window.addEventListener('beforeunload', (event) => {
    if (!lessonRecordingSession.holdsPage()) return;
    event.preventDefault();
    event.returnValue = '';
  });
  window.addEventListener('pagehide', () => {
    lessonRecordingSession.flushOnPageHide();
  });
}

/**
 * Вызывать синхронно из клика «завершить звонок».
 * null — звонок можно закрывать сразу. Promise — сначала дописать файл.
 */
export function takeLessonRecordingOnLeave(): Promise<void> | null {
  const controls = useLessonRecordingControlsStore.getState();
  if (controls.hosted) {
    if (controls.phase !== 'idle') controls.stop();
    return null;
  }
  const { phase } = getLessonRecordingSnapshot();
  if (phase === 'idle') return null;
  if (phase === 'starting') {
    void lessonRecordingSession.finish({ gesture: false });
    return null;
  }
  return lessonRecordingSession.finish({ gesture: true });
}

export function savePendingLessonRecording(): void {
  lessonRecordingSession.saveLatest();
}

export function discardPendingLessonRecording(): void {
  lessonRecordingSession.discardLatest();
}

export function restorePendingLessonRecording(): void {
  lessonRecordingSession.restore();
}
