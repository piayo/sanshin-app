import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  type AudioContextLike,
  AudioLoadError,
  type EngineState,
  envelopeAt,
  MASTER_GAIN,
  SanshinAudio,
} from '../../src/app/audio/engine.ts';
import { resolveSegments, SPRITE_MAP } from '../../src/app/audio/sprite.ts';
import { NOTE_IDS, type NoteId } from '../../src/app/music/tunings.ts';

// ---------------------------------------------------------------------------
// テスト用の偽 Web Audio（呼び出しを記録するだけ）
// ---------------------------------------------------------------------------

type ParamEvent =
  | { readonly type: 'set'; readonly value: number; readonly time: number }
  | { readonly type: 'ramp'; readonly value: number; readonly time: number }
  | { readonly type: 'cancel'; readonly time: number };

class FakeParam {
  value = 1;
  readonly events: ParamEvent[] = [];
  setValueAtTime(value: number, time: number): this {
    this.events.push({ type: 'set', value, time });
    return this;
  }
  linearRampToValueAtTime(value: number, time: number): this {
    this.events.push({ type: 'ramp', value, time });
    return this;
  }
  cancelScheduledValues(time: number): this {
    this.events.push({ type: 'cancel', time });
    return this;
  }
}

class FakeNode {
  readonly connections: unknown[] = [];
  disconnectCount = 0;
  connect<T>(destination: T): T {
    this.connections.push(destination);
    return destination;
  }
  disconnect(): void {
    this.disconnectCount++;
  }
}

class FakeGain extends FakeNode {
  readonly gain = new FakeParam();
}

class FakeCompressor extends FakeNode {
  readonly threshold = new FakeParam();
  readonly knee = new FakeParam();
  readonly ratio = new FakeParam();
  readonly attack = new FakeParam();
  readonly release = new FakeParam();
}

class FakeSource extends FakeNode {
  buffer: unknown = null;
  readonly startCalls: [number, number, number][] = [];
  readonly stopCalls: number[] = [];
  readonly listeners = new Map<string, (() => void)[]>();
  throwOnStop = false;
  addEventListener(type: string, listener: () => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  start(when: number, offset: number, duration: number): void {
    this.startCalls.push([when, offset, duration]);
  }
  stop(when: number): void {
    this.stopCalls.push(when);
    if (this.throwOnStop) throw new Error('InvalidStateError');
  }
  /** 再生が終わったことにする */
  fireEnded(): void {
    for (const listener of this.listeners.get('ended') ?? []) listener();
  }
}

/** 発音位置を探せるよう、SPRITE_MAP の各音を +50ms ずらして鳴らした波形 */
const SAMPLE_RATE = 8000;
function spriteSamples(totalSeconds = 10.5): Float32Array {
  const samples = new Float32Array(Math.round(totalSeconds * SAMPLE_RATE));
  for (const id of NOTE_IDS) {
    const from = Math.round((SPRITE_MAP[id][0] / 1000 + 0.05) * SAMPLE_RATE);
    const to = Math.min(samples.length, from + Math.round(0.6 * SAMPLE_RATE));
    for (let i = from; i < to; i++) samples[i] = i % 2 === 0 ? 0.5 : -0.5;
  }
  return samples;
}

function fakeBuffer(samples: Float32Array) {
  return {
    sampleRate: SAMPLE_RATE,
    length: samples.length,
    duration: samples.length / SAMPLE_RATE,
    numberOfChannels: 1,
    getChannelData: () => samples,
  };
}

class FakeContext {
  currentTime = 0;
  readonly destination = { name: 'destination' };
  /** 本物と同じく、利用者の操作の外で作った AudioContext は止まった状態で始まる */
  state: AudioContextState = 'suspended';
  readonly gains: FakeGain[] = [];
  readonly compressors: FakeCompressor[] = [];
  readonly sources: FakeSource[] = [];
  readonly decoded: ArrayBuffer[] = [];
  buffer = fakeBuffer(spriteSamples());
  decodeError: unknown = null;
  readonly resume = vi.fn<() => Promise<void>>(async () => {
    this.state = 'running';
  });
  async decodeAudioData(data: ArrayBuffer) {
    this.decoded.push(data);
    if (this.decodeError) throw this.decodeError;
    return this.buffer;
  }
  createGain(): FakeGain {
    const gain = new FakeGain();
    this.gains.push(gain);
    return gain;
  }
  createBufferSource(): FakeSource {
    const source = new FakeSource();
    this.sources.push(source);
    return source;
  }
  /** リミッターを持つブラウザを再現するとき、インスタンスにこのメソッドを足す */
  createCompressor(): FakeCompressor {
    const compressor = new FakeCompressor();
    this.compressors.push(compressor);
    return compressor;
  }
  /** 最初に作られるゲインは全体の音量（master） */
  get master(): FakeGain {
    const master = this.gains[0];
    if (!master) throw new Error('master がまだない');
    return master;
  }
}

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
  reject(reason: unknown): void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function okResponse(): Response {
  return new Response(new ArrayBuffer(16), { status: 200 });
}

interface SetupOptions {
  readonly fetch?: typeof globalThis.fetch;
  readonly attack?: number;
  readonly release?: number;
  readonly maxResumeDelay?: number;
  /** DynamicsCompressor を持つ AudioContext にする */
  readonly compressor?: boolean;
}

function setup(options: SetupOptions = {}) {
  const ctx = new FakeContext();
  if (options.compressor) {
    Object.assign(ctx, { createDynamicsCompressor: () => ctx.createCompressor() });
  }
  const createContext = vi.fn<() => AudioContextLike>(() => ctx as unknown as AudioContextLike);
  const fetch = vi.fn<typeof globalThis.fetch>(options.fetch ?? (async () => okResponse()));
  /** 現在時刻（ミリ秒）。テストから進める */
  const clock = { now: 0 };
  const engine = new SanshinAudio({
    url: '/audio/sanshin.mp3',
    createContext,
    fetch,
    now: () => clock.now,
    ...(options.attack === undefined ? {} : { attack: options.attack }),
    ...(options.release === undefined ? {} : { release: options.release }),
    ...(options.maxResumeDelay === undefined ? {} : { maxResumeDelay: options.maxResumeDelay }),
  });
  const states: EngineState[] = [];
  engine.subscribe((state) => states.push(state));
  return { ctx, createContext, fetch, engine, states, clock };
}

/** 読み込み済みで、AudioContext が動いている（利用者の操作で再開済みの）状態 */
async function setupReady(options: SetupOptions = {}) {
  const env = setup(options);
  await env.engine.load();
  env.ctx.state = 'running';
  return env;
}

/** Promise のコールバック（resume().then など）をすべて先に進める */
function flushPromises(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function sourceAt(ctx: FakeContext, index: number): FakeSource {
  const source = ctx.sources[index];
  if (!source) throw new Error(`source[${index}] がない`);
  return source;
}

/** play で作られるゲイン（master の次から 1 音に 1 つ） */
function voiceGainAt(ctx: FakeContext, index: number): FakeGain {
  const gain = ctx.gains[index + 1];
  if (!gain) throw new Error(`gain[${index}] がない`);
  return gain;
}

const EXPECTED_SEGMENTS = resolveSegments(spriteSamples(), SAMPLE_RATE);

// ---------------------------------------------------------------------------

describe('SanshinAudio: 読み込み', () => {
  it('最初は idle で、何も作らない', () => {
    const { engine, createContext, fetch, states } = setup();
    expect(engine.state).toBe('idle');
    expect(engine.activeVoices).toBe(0);
    expect(createContext).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(states).toEqual([]);
  });

  it('成功すると idle → loading → ready と変わり、購読者に通知される', async () => {
    const { engine, states } = setup();
    const promise = engine.load();
    expect(engine.state).toBe('loading');
    expect(states).toEqual(['loading']);
    await expect(promise).resolves.toBeUndefined();
    expect(engine.state).toBe('ready');
    expect(states).toEqual(['loading', 'ready']);
  });

  it('指定した URL を fetch し、その中身をデコードする', async () => {
    const body = new ArrayBuffer(32);
    const { ctx, fetch } = await setupReady({
      fetch: async () => new Response(body, { status: 200 }),
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith('/audio/sanshin.mp3');
    expect(ctx.decoded).toHaveLength(1);
    expect(ctx.decoded[0]?.byteLength).toBe(32);
  });

  it('AudioContext は 1 つだけ作り、master ゲイン（音量 MASTER_GAIN）を destination につなぐ', async () => {
    const { ctx, createContext } = await setupReady();
    expect(createContext).toHaveBeenCalledTimes(1);
    expect(ctx.gains).toHaveLength(1);
    expect(MASTER_GAIN).toBe(0.6);
    expect(ctx.master.gain.value).toBe(MASTER_GAIN);
    // DynamicsCompressor がなければリミッターを挟まず、直接 destination へ
    expect(ctx.master.connections).toEqual([ctx.destination]);
  });

  it('DynamicsCompressor があれば master → リミッター → destination の順につなぐ', async () => {
    const { ctx } = await setupReady({ compressor: true });
    expect(ctx.compressors).toHaveLength(1);
    const limiter = ctx.compressors[0];
    if (!limiter) throw new Error('リミッターがない');
    expect(ctx.master.gain.value).toBe(MASTER_GAIN);
    expect(ctx.master.connections).toEqual([limiter]);
    expect(limiter.connections).toEqual([ctx.destination]);
    // -3dB を超えた分を強く圧縮するリミッターの設定
    expect(limiter.threshold.value).toBe(-3);
    expect(limiter.knee.value).toBe(0);
    expect(limiter.ratio.value).toBe(20);
    expect(limiter.attack.value).toBe(0.001);
    expect(limiter.release.value).toBe(0.1);
  });

  it('リミッターがあっても、音は master に集めてからリミッターを通る', async () => {
    const { engine, ctx } = await setupReady({ compressor: true });
    engine.play('c1', 0);
    expect(voiceGainAt(ctx, 0).connections).toEqual([ctx.master]);
    expect(ctx.compressors).toHaveLength(1);
  });

  it('同時に呼んだ load() は同じ Promise を返し、fetch は 1 回だけ', async () => {
    const response = deferred<Response>();
    const { engine, fetch, states } = setup({ fetch: () => response.promise });
    const first = engine.load();
    const second = engine.load();
    expect(second).toBe(first);
    response.resolve(okResponse());
    await Promise.all([first, second]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(states).toEqual(['loading', 'ready']);
  });

  it('読み込み済みなら load() は何もせずに解決する', async () => {
    const { engine, fetch, states } = await setupReady();
    await engine.load();
    await engine.load();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(states).toEqual(['loading', 'ready']);
  });

  it('HTTP エラーなら state は error になり、AudioLoadError で失敗する', async () => {
    const { engine, ctx, states } = setup({
      fetch: async () => new Response(null, { status: 404 }),
    });
    const error = await engine.load().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AudioLoadError);
    expect(error).toBeInstanceOf(Error);
    expect((error as AudioLoadError).name).toBe('AudioLoadError');
    expect((error as AudioLoadError).message).toContain('HTTP 404');
    expect(engine.state).toBe('error');
    expect(states).toEqual(['loading', 'error']);
    expect(ctx.decoded).toHaveLength(0);
  });

  it('デコードに失敗したら、元の例外を cause に持つ AudioLoadError で失敗する', async () => {
    const env = setup();
    const cause = new Error('EncodingError');
    env.ctx.decodeError = cause;
    const error = await env.engine.load().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AudioLoadError);
    expect((error as AudioLoadError).cause).toBe(cause);
    expect(env.engine.state).toBe('error');
    expect(env.states).toEqual(['loading', 'error']);
  });

  it('ネットワークエラー（fetch の reject）も cause 付きの AudioLoadError になる', async () => {
    const cause = new TypeError('Failed to fetch');
    const { engine } = setup({ fetch: async () => Promise.reject(cause) });
    const error = await engine.load().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AudioLoadError);
    expect((error as AudioLoadError).cause).toBe(cause);
    expect(engine.state).toBe('error');
  });

  it('失敗した後にもう一度 load() すると読み込み直せる', async () => {
    let calls = 0;
    const { engine, fetch, createContext, states } = setup({
      fetch: async () => (++calls === 1 ? new Response(null, { status: 503 }) : okResponse()),
    });
    await expect(engine.load()).rejects.toBeInstanceOf(AudioLoadError);
    expect(engine.state).toBe('error');
    expect(engine.play('c1', 0)).toBe(false);

    await expect(engine.load()).resolves.toBeUndefined();
    expect(engine.state).toBe('ready');
    expect(states).toEqual(['loading', 'error', 'loading', 'ready']);
    expect(fetch).toHaveBeenCalledTimes(2);
    // AudioContext は作り直さない
    expect(createContext).toHaveBeenCalledTimes(1);
    expect(engine.play('c1', 0)).toBe(true);
  });

  it('同時に呼んだ load() が失敗したら、どちらも同じ理由で失敗する', async () => {
    const response = deferred<Response>();
    const { engine, fetch } = setup({ fetch: () => response.promise });
    const first = engine.load();
    const second = engine.load();
    response.resolve(new Response(null, { status: 500 }));
    const [a, b] = await Promise.allSettled([first, second]);
    expect(a).toEqual(b);
    expect(a?.status).toBe('rejected');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('購読を解除すると通知されない', async () => {
    const { engine } = setup();
    const listener = vi.fn<(state: EngineState) => void>();
    const unsubscribe = engine.subscribe(listener);
    const promise = engine.load();
    expect(listener).toHaveBeenCalledWith('loading');
    unsubscribe();
    await promise;
    expect(listener).toHaveBeenCalledTimes(1);
    expect(engine.state).toBe('ready');
  });

  it('複数の購読者すべてに通知する', async () => {
    const { engine } = setup();
    const a = vi.fn<(state: EngineState) => void>();
    const b = vi.fn<(state: EngineState) => void>();
    engine.subscribe(a);
    engine.subscribe(b);
    await engine.load();
    expect(a.mock.calls).toEqual([['loading'], ['ready']]);
    expect(b.mock.calls).toEqual([['loading'], ['ready']]);
  });

  it('createContext を渡さず Web Audio API がない環境では AudioLoadError で失敗する', async () => {
    vi.stubGlobal('AudioContext', undefined);
    vi.stubGlobal('webkitAudioContext', undefined);
    const engine = new SanshinAudio({ url: '/a.mp3', fetch: async () => okResponse() });
    const error = await engine.load().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AudioLoadError);
    expect((error as Error).message).toContain('Web Audio API');
    expect(engine.state).toBe('error');
  });

  it('createContext を渡さなければ webkitAudioContext も使う', async () => {
    const ctx = new FakeContext();
    const Ctor = vi.fn<(this: unknown, options: AudioContextOptions) => FakeContext>(function () {
      return ctx;
    });
    vi.stubGlobal('AudioContext', undefined);
    vi.stubGlobal('webkitAudioContext', Ctor);
    const engine = new SanshinAudio({ url: '/a.mp3', fetch: async () => okResponse() });
    await engine.load();
    expect(Ctor).toHaveBeenCalledWith({ latencyHint: 'interactive' });
    expect(engine.state).toBe('ready');
  });

  it('fetch を渡さなければグローバルの fetch を使う', async () => {
    const globalFetch = vi.fn<typeof globalThis.fetch>(async () => okResponse());
    vi.stubGlobal('fetch', globalFetch);
    const ctx = new FakeContext();
    const engine = new SanshinAudio({
      url: '/b.mp3',
      createContext: () => ctx as unknown as AudioContextLike,
    });
    await engine.load();
    expect(globalFetch).toHaveBeenCalledWith('/b.mp3');
  });

  // 回帰テスト: createContext が同期的に throw しても、失敗済みの Promise が残って再試行できなくなってはいけない
  it('createContext が一度失敗しても、もう一度 load() すれば読み込み直せる', async () => {
    const ctx = new FakeContext();
    let calls = 0;
    const createContext = vi.fn<() => AudioContextLike>(() => {
      if (++calls === 1) throw new Error('一時的に作れない');
      return ctx as unknown as AudioContextLike;
    });
    const engine = new SanshinAudio({
      url: '/a.mp3',
      createContext,
      fetch: async () => okResponse(),
    });
    await expect(engine.load()).rejects.toBeInstanceOf(AudioLoadError);
    await expect(engine.load()).resolves.toBeUndefined();
    expect(createContext).toHaveBeenCalledTimes(2);
    expect(engine.state).toBe('ready');
  });
});

describe('SanshinAudio: iOS の消音スイッチ対策', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('navigator.audioSession があれば type を playback にする', async () => {
    const audioSession = { type: 'auto' };
    vi.stubGlobal('navigator', { audioSession });
    await setupReady();
    expect(audioSession.type).toBe('playback');
  });

  it('audioSession.type の設定で例外が出ても読み込みは続ける', async () => {
    const audioSession = {
      get type() {
        return 'auto';
      },
      set type(_value: string) {
        throw new TypeError('not supported');
      },
    };
    vi.stubGlobal('navigator', { audioSession });
    const { engine } = await setupReady();
    expect(engine.state).toBe('ready');
  });

  it('navigator がなくても読み込める', async () => {
    vi.stubGlobal('navigator', undefined);
    const { engine } = await setupReady();
    expect(engine.state).toBe('ready');
  });
});

describe('SanshinAudio: unlock', () => {
  it('読み込み前（AudioContext がない）なら何もしない', () => {
    const { engine, createContext } = setup();
    expect(() => engine.unlock()).not.toThrow();
    expect(createContext).not.toHaveBeenCalled();
  });

  it.each<AudioContextState>(['suspended', 'closed'])(
    'state が %s なら resume() を呼ぶ',
    async (state) => {
      const { engine, ctx } = await setupReady();
      ctx.state = state;
      engine.unlock();
      expect(ctx.resume).toHaveBeenCalledTimes(1);
    },
  );

  it('iOS の interrupted からも resume() を呼ぶ', async () => {
    const { engine, ctx } = await setupReady();
    ctx.state = 'interrupted' as AudioContextState;
    engine.unlock();
    expect(ctx.resume).toHaveBeenCalledTimes(1);
  });

  it('state が running なら resume() を呼ばない', async () => {
    const { engine, ctx } = await setupReady();
    ctx.state = 'running';
    engine.unlock();
    expect(ctx.resume).not.toHaveBeenCalled();
  });

  it('resume() の失敗は握りつぶす（未処理の reject にならない）', async () => {
    const { engine, ctx } = await setupReady();
    ctx.state = 'suspended';
    const unhandled = vi.fn<(reason: unknown) => void>();
    process.on('unhandledRejection', unhandled);
    try {
      ctx.resume.mockImplementationOnce(async () => {
        throw new Error('NotAllowedError');
      });
      expect(() => engine.unlock()).not.toThrow();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(ctx.resume).toHaveBeenCalledTimes(1);
      expect(unhandled).not.toHaveBeenCalled();
      // 次の操作で再試行できる
      engine.unlock();
      expect(ctx.resume).toHaveBeenCalledTimes(2);
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });
});

describe('SanshinAudio: play', () => {
  it('読み込み前は false を返し、何も作らない', () => {
    const { engine, createContext } = setup();
    expect(engine.play('c1', 0)).toBe(false);
    expect(createContext).not.toHaveBeenCalled();
    expect(engine.activeVoices).toBe(0);
  });

  it('読み込み中も false を返す', () => {
    const response = deferred<Response>();
    const { engine, ctx } = setup({ fetch: () => response.promise });
    void engine.load();
    expect(engine.play('c1', 0)).toBe(false);
    expect(ctx.sources).toHaveLength(0);
  });

  it('読み込みに失敗した後は false を返す', async () => {
    const { engine, ctx } = setup({ fetch: async () => new Response(null, { status: 500 }) });
    await engine.load().catch(() => undefined);
    expect(engine.play('c1', 0)).toBe(false);
    expect(ctx.sources).toHaveLength(0);
  });

  it('読み込み後は true を返し、求めた区間（発音位置・長さ）を再生する', async () => {
    const { engine, ctx } = await setupReady();
    ctx.currentTime = 1;
    expect(engine.play('d1', 0)).toBe(true);
    const source = sourceAt(ctx, 0);
    const segment = EXPECTED_SEGMENTS.d1;
    expect(source.startCalls).toEqual([[1, segment.offset, segment.duration]]);
    // 波形上の発音（750ms + 50ms）から preRoll 3ms さかのぼった位置
    expect(segment.offset).toBeCloseTo(0.797, 3);
    expect(segment.duration).toBeCloseTo(0.74, 3);
    expect(source.buffer).toBe(ctx.buffer);
  });

  it.each(NOTE_IDS)('%s の区間を再生する', async (note: NoteId) => {
    const { engine, ctx } = await setupReady();
    expect(engine.play(note, 0)).toBe(true);
    const [, offset, duration] = sourceAt(ctx, 0).startCalls[0] ?? [];
    expect(offset).toBe(EXPECTED_SEGMENTS[note].offset);
    expect(duration).toBe(EXPECTED_SEGMENTS[note].duration);
  });

  it('source → 音ごとのゲイン → master の順につなぐ', async () => {
    const { engine, ctx } = await setupReady();
    engine.play('c1', 0);
    const source = sourceAt(ctx, 0);
    const gain = voiceGainAt(ctx, 0);
    expect(source.connections).toEqual([gain]);
    expect(gain.connections).toEqual([ctx.master]);
  });

  it('フェードイン（attack）と区間の終わりのフェードアウト（release）を予約する', async () => {
    const { engine, ctx } = await setupReady({ attack: 0.01, release: 0.05 });
    ctx.currentTime = 2;
    engine.play('c1', 0);
    const end = 2 + EXPECTED_SEGMENTS.c1.duration;
    expect(voiceGainAt(ctx, 0).gain.events).toEqual([
      { type: 'set', value: 0, time: 2 },
      { type: 'ramp', value: 1, time: 2.01 },
      { type: 'set', value: 1, time: end - 0.05 },
      { type: 'ramp', value: 0, time: end },
    ]);
  });

  it('既定の attack は 2ms、release は 30ms', async () => {
    const { engine, ctx } = await setupReady();
    engine.play('c1', 0);
    const end = EXPECTED_SEGMENTS.c1.duration;
    const events = voiceGainAt(ctx, 0).gain.events;
    expect(events[1]).toEqual({ type: 'ramp', value: 1, time: 0.002 });
    expect(events[2]?.type).toBe('set');
    expect(events[2] && events[2].time).toBeCloseTo(end - 0.03, 9);
  });

  it('区間が attack + release より短くても、フェードアウトの開始は attack の後になる', async () => {
    const { engine, ctx } = await setupReady({ attack: 0.5, release: 0.5 });
    engine.play('c1', 0);
    const events = voiceGainAt(ctx, 0).gain.events;
    expect(events[2]).toEqual({ type: 'set', value: 1, time: 0.5 });
  });

  it('長さ 0 の区間（波形の外の音）は鳴らさず false を返す', async () => {
    const { engine, ctx } = setup();
    ctx.buffer = fakeBuffer(spriteSamples(5));
    await engine.load();
    expect(engine.play('g2', 0)).toBe(false);
    expect(ctx.sources).toHaveLength(0);
    expect(engine.play('c1', 0)).toBe(true);
  });

  it('AudioContext が動いていれば resume() を呼ばずにすぐ鳴らす', async () => {
    const { engine, ctx } = await setupReady();
    expect(engine.play('c1', 0)).toBe(true);
    expect(ctx.resume).not.toHaveBeenCalled();
    expect(ctx.sources).toHaveLength(1);
  });

  it('別の弦の音は止めずに重ねて鳴らす', async () => {
    const { engine, ctx } = await setupReady();
    engine.play('c1', 0);
    engine.play('f1', 1);
    engine.play('c2', 2);
    expect(engine.activeVoices).toBe(3);
    for (const source of ctx.sources) expect(source.stopCalls).toEqual([]);
    for (let i = 0; i < 3; i++) {
      expect(voiceGainAt(ctx, i).gain.events.some((e) => e.type === 'cancel')).toBe(false);
    }
  });

  it('同じ弦で次の音を弾くと、前の音を短いフェードで止める', async () => {
    const { engine, ctx } = await setupReady({ release: 0.03 });
    ctx.currentTime = 1;
    engine.play('c1', 0);
    ctx.currentTime = 1.2;
    const first = voiceGainAt(ctx, 0);
    engine.play('d1', 0);

    // 1.2 秒はアタックとリリースの間なので、音量 1 から下げる
    expect(first.gain.events.slice(4)).toEqual([
      { type: 'cancel', time: 1.2 },
      { type: 'set', value: 1, time: 1.2 },
      { type: 'ramp', value: 0, time: 1.2 + 0.03 },
    ]);
    expect(sourceAt(ctx, 0).stopCalls).toEqual([1.2 + 0.03]);
    // 新しい音は止めない
    expect(sourceAt(ctx, 1).stopCalls).toEqual([]);
    expect(sourceAt(ctx, 1).startCalls[0]?.[0]).toBe(1.2);
    expect(engine.activeVoices).toBe(1);
  });

  it('同じ弦で同じ音を連打しても、前の音を止めて弾き直す', async () => {
    const { engine, ctx } = await setupReady();
    engine.play('c1', 0);
    engine.play('c1', 0);
    expect(sourceAt(ctx, 0).stopCalls).toHaveLength(1);
    expect(ctx.sources).toHaveLength(2);
    expect(engine.activeVoices).toBe(1);
  });
});

/** 読み込み済みで、AudioContext が止まっている（初回のタッチ前・iOS の割り込み後など）状態 */
/** 一度は鳴らせる状態（running）になった後で止まった AudioContext（iOS の割り込み後など） */
async function setupSuspended(options: SetupOptions = {}) {
  const env = setup(options);
  env.ctx.state = 'running';
  await env.engine.load();
  env.ctx.state = 'suspended';
  return env;
}

/** 作られてから一度も running になっていない AudioContext（ページを開いて最初のタップ） */
async function setupNeverRun(options: SetupOptions = {}) {
  const env = setup(options);
  await env.engine.load();
  expect(env.ctx.state).toBe('suspended');
  return env;
}

describe('SanshinAudio: AudioContext が止まっているときの play', () => {
  it('resume() を求め、再開を待たずに true を返す。鳴らすのは再開した後', async () => {
    const { engine, ctx } = await setupSuspended();
    const resume = deferred<undefined>();
    ctx.resume.mockImplementationOnce(() => resume.promise);
    expect(engine.play('c1', 0)).toBe(true);
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    // 止まっている間に予約すると、再開した瞬間に古い音が鳴ってしまうため、まだ作らない
    expect(ctx.sources).toHaveLength(0);

    ctx.currentTime = 0.5;
    ctx.state = 'running';
    resume.resolve(undefined);
    await flushPromises();
    expect(ctx.sources).toHaveLength(1);
    expect(sourceAt(ctx, 0).startCalls[0]?.[0]).toBe(0.5);
    expect(engine.activeVoices).toBe(1);
  });

  it('再開を待つ間の遅れが maxResumeDelay 以内なら鳴らす（境界値ちょうども鳴らす）', async () => {
    const { engine, ctx, clock } = await setupSuspended({ maxResumeDelay: 0.2 });
    const resume = deferred<undefined>();
    ctx.resume.mockImplementationOnce(() => resume.promise);
    clock.now = 1000;
    engine.play('c1', 0);
    clock.now = 1200;
    ctx.state = 'running';
    resume.resolve(undefined);
    await flushPromises();
    expect(ctx.sources).toHaveLength(1);
  });

  it('再開が maxResumeDelay より遅れたら鳴らさない（遅れて鳴る音は演奏の邪魔）', async () => {
    const { engine, ctx, clock } = await setupSuspended({ maxResumeDelay: 0.2 });
    const resume = deferred<undefined>();
    ctx.resume.mockImplementationOnce(() => resume.promise);
    clock.now = 1000;
    expect(engine.play('c1', 0)).toBe(true);
    clock.now = 1201;
    ctx.state = 'running';
    resume.resolve(undefined);
    await flushPromises();
    expect(ctx.sources).toHaveLength(0);
    expect(engine.activeVoices).toBe(0);
  });

  it('maxResumeDelay の既定は 0.25 秒', async () => {
    const late = await setupSuspended();
    const lateResume = deferred<undefined>();
    late.ctx.resume.mockImplementationOnce(() => lateResume.promise);
    late.engine.play('c1', 0);
    late.clock.now = 251;
    late.ctx.state = 'running';
    lateResume.resolve(undefined);
    await flushPromises();
    expect(late.ctx.sources).toHaveLength(0);

    const inTime = await setupSuspended();
    const inTimeResume = deferred<undefined>();
    inTime.ctx.resume.mockImplementationOnce(() => inTimeResume.promise);
    inTime.engine.play('c1', 0);
    inTime.clock.now = 250;
    inTime.ctx.state = 'running';
    inTimeResume.resolve(undefined);
    await flushPromises();
    expect(inTime.ctx.sources).toHaveLength(1);
  });

  it('遅れは、弾いた時刻より後に再開を求めた操作（unlock）の時刻から測る', async () => {
    // タッチでは pointerdown で弾き、指を離した pointerup で初めて再開できる
    const { engine, ctx, clock } = await setupSuspended();
    const resume = deferred<undefined>();
    ctx.resume.mockImplementation(() => resume.promise);
    engine.play('c1', 0); // 時刻 0 に弾く
    clock.now = 200;
    engine.unlock(); // 時刻 200 に指を離して再開を求める
    clock.now = 400; // 弾いてから 400ms、再開を求めてから 200ms で再開した
    ctx.state = 'running';
    resume.resolve(undefined);
    await flushPromises();
    expect(ctx.sources).toHaveLength(1);
  });

  it('最初の再開だけは猶予が長い（firstResumeDelay、既定 0.6 秒）', async () => {
    const first = await setupNeverRun();
    const firstResume = deferred<undefined>();
    first.ctx.resume.mockImplementationOnce(() => firstResume.promise);
    first.engine.play('c1', 0);
    first.clock.now = 600;
    first.ctx.state = 'running';
    firstResume.resolve(undefined);
    await flushPromises();
    expect(first.ctx.sources).toHaveLength(1);

    const tooLate = await setupNeverRun();
    const tooLateResume = deferred<undefined>();
    tooLate.ctx.resume.mockImplementationOnce(() => tooLateResume.promise);
    tooLate.engine.play('c1', 0);
    tooLate.clock.now = 601;
    tooLate.ctx.state = 'running';
    tooLateResume.resolve(undefined);
    await flushPromises();
    expect(tooLate.ctx.sources).toHaveLength(0);
  });

  it('一度 running になった後の再開には、短い猶予（maxResumeDelay）を使う', async () => {
    const { engine, ctx, clock } = await setupNeverRun();
    // 最初の再開（猶予 0.6 秒の範囲内で鳴る）
    const first = deferred<undefined>();
    ctx.resume.mockImplementationOnce(() => first.promise);
    engine.play('c1', 0);
    clock.now = 100;
    ctx.state = 'running';
    first.resolve(undefined);
    await flushPromises();
    expect(ctx.sources).toHaveLength(1);
    // 割り込みなどで止まった後の再開は 0.25 秒まで
    ctx.state = 'suspended';
    const second = deferred<undefined>();
    ctx.resume.mockImplementationOnce(() => second.promise);
    clock.now = 1000;
    engine.play('d1', 0);
    clock.now = 1400;
    ctx.state = 'running';
    second.resolve(undefined);
    await flushPromises();
    expect(ctx.sources).toHaveLength(1);
  });

  it('resume() が解決しても state が running にならなければ鳴らさない', async () => {
    const { engine, ctx } = await setupSuspended();
    ctx.resume.mockImplementationOnce(async () => undefined);
    expect(engine.play('c1', 0)).toBe(true);
    await flushPromises();
    expect(ctx.state).toBe('suspended');
    expect(ctx.sources).toHaveLength(0);
  });

  it('resume() が失敗しても例外にならず（未処理の reject にもならず）、鳴らさない', async () => {
    const { engine, ctx } = await setupSuspended();
    const unhandled = vi.fn<(reason: unknown) => void>();
    process.on('unhandledRejection', unhandled);
    try {
      ctx.resume.mockImplementationOnce(async () => {
        throw new Error('NotAllowedError');
      });
      expect(engine.play('c1', 0)).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(ctx.sources).toHaveLength(0);
      expect(unhandled).not.toHaveBeenCalled();
      // 次の操作で再試行できる
      engine.play('c1', 0);
      expect(ctx.resume).toHaveBeenCalledTimes(2);
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('iOS の interrupted でも resume() を求める', async () => {
    const { engine, ctx } = await setupSuspended();
    ctx.state = 'interrupted' as AudioContextState;
    engine.play('c1', 0);
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    await flushPromises();
    expect(ctx.sources).toHaveLength(1);
  });

  it('再開を待つ間に同じ弦で弾いた音は、後の音が前の音を止める', async () => {
    const { engine, ctx } = await setupSuspended();
    const resume = deferred<undefined>();
    ctx.resume.mockImplementation(() => resume.promise);
    engine.play('c1', 0);
    engine.play('d1', 0);
    ctx.state = 'running';
    resume.resolve(undefined);
    await flushPromises();
    expect(ctx.sources).toHaveLength(2);
    expect(sourceAt(ctx, 0).stopCalls).toHaveLength(1);
    expect(sourceAt(ctx, 1).stopCalls).toEqual([]);
    expect(engine.activeVoices).toBe(1);
  });

  it('読み込み前なら AudioContext が止まっていても resume() を呼ばずに false を返す', () => {
    const { engine, ctx } = setup();
    expect(engine.play('c1', 0)).toBe(false);
    expect(ctx.resume).not.toHaveBeenCalled();
  });
});

describe('envelopeAt', () => {
  it('区間の外（開始以前・終了以後）は 0', () => {
    expect(envelopeAt(0, 1, 2, 0.01, 0.03)).toBe(0);
    expect(envelopeAt(1, 1, 2, 0.01, 0.03)).toBe(0);
    expect(envelopeAt(2, 1, 2, 0.01, 0.03)).toBe(0);
    expect(envelopeAt(3, 1, 2, 0.01, 0.03)).toBe(0);
  });

  it('アタック中は 0 から 1 へ直線で上がる', () => {
    expect(envelopeAt(1.0025, 1, 2, 0.01, 0.03)).toBeCloseTo(0.25, 9);
    expect(envelopeAt(1.005, 1, 2, 0.01, 0.03)).toBeCloseTo(0.5, 9);
    expect(envelopeAt(1.01, 1, 2, 0.01, 0.03)).toBe(1);
  });

  it('アタックとリリースの間は 1', () => {
    expect(envelopeAt(1.5, 1, 2, 0.01, 0.03)).toBe(1);
  });

  it('リリース中は 1 から 0 へ直線で下がる', () => {
    expect(envelopeAt(1.97, 1, 2, 0.01, 0.03)).toBeCloseTo(1, 9);
    expect(envelopeAt(1.985, 1, 2, 0.01, 0.03)).toBeCloseTo(0.5, 9);
  });

  it('アタックとリリースが重なる短い区間では、小さいほうの値になる', () => {
    // 区間 0.1 秒、attack 0.1・release 0.1: 中央で上がり 0.5・下がり 0.5
    expect(envelopeAt(0.05, 0, 0.1, 0.1, 0.1)).toBeCloseTo(0.5, 9);
    expect(envelopeAt(0.08, 0, 0.1, 0.1, 0.1)).toBeCloseTo(0.2, 9);
  });

  it('attack・release が 0 なら区間の中は常に 1', () => {
    expect(envelopeAt(1.000001, 1, 2, 0, 0)).toBe(1);
    expect(envelopeAt(1.999999, 1, 2, 0, 0)).toBe(1);
  });

  it('値は常に 0〜1 の範囲', () => {
    for (let t = -0.5; t <= 2.5; t += 0.01) {
      const v = envelopeAt(t, 0, 2, 0.3, 0.7);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });
});

describe('SanshinAudio: stop / stopAll', () => {
  it('stop() は指定した弦だけを止める', async () => {
    const { engine, ctx } = await setupReady();
    engine.play('c1', 0);
    engine.play('f1', 1);
    ctx.currentTime = 0.5;
    engine.stop(0);
    expect(sourceAt(ctx, 0).stopCalls).toEqual([0.53]);
    expect(sourceAt(ctx, 1).stopCalls).toEqual([]);
    expect(engine.activeVoices).toBe(1);
  });

  it('鳴っていない弦の stop() は何もしない', async () => {
    const { engine, ctx } = await setupReady();
    engine.play('c1', 0);
    engine.stop(2);
    expect(sourceAt(ctx, 0).stopCalls).toEqual([]);
    expect(engine.activeVoices).toBe(1);
  });

  it('読み込み前の stop() / stopAll() は何もしない', () => {
    const { engine } = setup();
    expect(() => engine.stop(0)).not.toThrow();
    expect(() => engine.stopAll()).not.toThrow();
  });

  it('すでに止まっている source の stop() の例外は握りつぶす', async () => {
    const { engine, ctx } = await setupReady();
    engine.play('c1', 0);
    sourceAt(ctx, 0).throwOnStop = true;
    expect(() => engine.stop(0)).not.toThrow();
    expect(engine.activeVoices).toBe(0);
  });

  it('同じ弦を二度 stop() しても、source.stop() は 1 回だけ', async () => {
    const { engine, ctx } = await setupReady();
    engine.play('c1', 0);
    engine.stop(0);
    engine.stop(0);
    expect(sourceAt(ctx, 0).stopCalls).toHaveLength(1);
  });

  it('stopAll() は鳴っているすべての音をフェードで止める', async () => {
    const { engine, ctx } = await setupReady({ release: 0.02 });
    ctx.currentTime = 3;
    engine.play('c1', 0);
    engine.play('f1', 1);
    engine.play('c2', 2);
    ctx.currentTime = 3.2;
    engine.stopAll();
    expect(engine.activeVoices).toBe(0);
    ctx.sources.forEach((source, i) => {
      expect(source.stopCalls).toEqual([3.2 + 0.02]);
      expect(voiceGainAt(ctx, i).gain.events.slice(-3)).toEqual([
        { type: 'cancel', time: 3.2 },
        { type: 'set', value: 1, time: 3.2 },
        { type: 'ramp', value: 0, time: 3.2 + 0.02 },
      ]);
    });
  });

  it('アタック中に止めると、その時点の（小さい）音量から下げる', async () => {
    const { engine, ctx } = await setupReady({ attack: 0.01, release: 0.03 });
    ctx.currentTime = 1;
    engine.play('c1', 0);
    ctx.currentTime = 1.004;
    engine.stop(0);
    const set = voiceGainAt(ctx, 0).gain.events.at(-2);
    expect(set?.type).toBe('set');
    expect(set && 'value' in set ? set.value : Number.NaN).toBeCloseTo(0.4, 9);
  });

  it('区間の終わりのリリース中に止めると、下がりかけの音量から下げる', async () => {
    const { engine, ctx } = await setupReady({ attack: 0.002, release: 0.1 });
    engine.play('c1', 0);
    const end = EXPECTED_SEGMENTS.c1.duration;
    ctx.currentTime = end - 0.025;
    engine.stop(0);
    const set = voiceGainAt(ctx, 0).gain.events.at(-2);
    expect(set && 'value' in set ? set.value : Number.NaN).toBeCloseTo(0.25, 9);
  });

  it('止める音量は AudioParam.value ではなく包絡線から求める（オートメーション中の value は当てにならない）', async () => {
    const { engine, ctx } = await setupReady({ attack: 0.01 });
    ctx.currentTime = 1;
    engine.play('c1', 0);
    const gain = voiceGainAt(ctx, 0);
    gain.gain.value = 0.123;
    ctx.currentTime = 1.005;
    engine.stop(0);
    const set = gain.gain.events.at(-2);
    expect(set && 'value' in set ? set.value : Number.NaN).toBeCloseTo(0.5, 9);
  });

  it('鳴り終わった後（区間の外）に止めると音量 0 から下げる', async () => {
    const { engine, ctx } = await setupReady();
    engine.play('c1', 0);
    ctx.currentTime = EXPECTED_SEGMENTS.c1.duration + 1;
    engine.stop(0);
    expect(voiceGainAt(ctx, 0).gain.events.at(-2)).toEqual({
      type: 'set',
      value: 0,
      time: EXPECTED_SEGMENTS.c1.duration + 1,
    });
  });

  it('stopAll() の後も続けて弾ける', async () => {
    const { engine } = await setupReady();
    engine.play('c1', 0);
    engine.stopAll();
    expect(engine.play('d1', 0)).toBe(true);
    expect(engine.activeVoices).toBe(1);
  });
});

describe('SanshinAudio: 再生終了（ended）', () => {
  it('鳴り終わると弦の記録を消し、ノードを切り離す', async () => {
    const { engine, ctx } = await setupReady();
    engine.play('c1', 0);
    engine.play('f1', 1);
    expect(engine.activeVoices).toBe(2);
    const source = sourceAt(ctx, 0);
    const gain = voiceGainAt(ctx, 0);
    source.fireEnded();
    expect(engine.activeVoices).toBe(1);
    expect(source.disconnectCount).toBe(1);
    expect(gain.disconnectCount).toBe(1);
    // ほかの弦のノードはそのまま
    expect(sourceAt(ctx, 1).disconnectCount).toBe(0);
    expect(ctx.master.disconnectCount).toBe(0);
  });

  it('止めた古い音の ended は、同じ弦の新しい音の記録を消さない', async () => {
    const { engine, ctx } = await setupReady();
    engine.play('c1', 0);
    engine.play('d1', 0);
    const old = sourceAt(ctx, 0);
    old.fireEnded();
    expect(engine.activeVoices).toBe(1);
    expect(old.disconnectCount).toBe(1);
    expect(voiceGainAt(ctx, 0).disconnectCount).toBe(1);
    // 新しい音はまだ止められる
    engine.stop(0);
    expect(sourceAt(ctx, 1).stopCalls).toHaveLength(1);
    expect(engine.activeVoices).toBe(0);
  });

  it('stop() した音の ended でもノードを切り離す', async () => {
    const { engine, ctx } = await setupReady();
    engine.play('c1', 0);
    engine.stop(0);
    sourceAt(ctx, 0).fireEnded();
    expect(sourceAt(ctx, 0).disconnectCount).toBe(1);
    expect(voiceGainAt(ctx, 0).disconnectCount).toBe(1);
    expect(engine.activeVoices).toBe(0);
  });

  it('ended の購読は source ごとに 1 つだけ', async () => {
    const { engine, ctx } = await setupReady();
    engine.play('c1', 0);
    expect(sourceAt(ctx, 0).listeners.get('ended')).toHaveLength(1);
    expect([...sourceAt(ctx, 0).listeners.keys()]).toEqual(['ended']);
  });
});
