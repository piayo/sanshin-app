/**
 * 三線の音を鳴らすエンジン（Web Audio API）。
 *
 * - 音源は 1 本のスプライトを fetch → decodeAudioData で一度だけデコードし、以後は区間再生する。
 *   オフライン時は Service Worker のプリキャッシュから返るので、ここでは区別しない。
 * - 実際の三線と同じく、1 本の弦は同時に 1 音しか鳴らない。同じ弦で次の音を弾くと
 *   前の音を短いフェードで止める（ボイス = 弦）。別の弦の音は重なって鳴る。
 * - iOS Safari などは利用者の操作の中で resume() しないと音が出ないため、
 *   ボタンを押した瞬間に unlock() を呼ぶ。
 */
import type { NoteId } from '../music/tunings.ts';
import { type Segment, resolveSegments, SPRITE_MAP } from './sprite.ts';

export type EngineState = 'idle' | 'loading' | 'ready' | 'error';

/** エンジンが使う AudioContext の機能（テストで差し替えられるよう最小限に絞る） */
export type AudioContextLike = Pick<
  AudioContext,
  | 'currentTime'
  | 'destination'
  | 'state'
  | 'resume'
  | 'decodeAudioData'
  | 'createBufferSource'
  | 'createGain'
> &
  Partial<Pick<AudioContext, 'createDynamicsCompressor'>>;

export interface EngineOptions {
  /** 音源スプライトの URL */
  readonly url: string;
  readonly createContext?: () => AudioContextLike;
  readonly fetch?: typeof globalThis.fetch;
  /** 弾き始めのフェードイン（秒）。ノイズ防止 */
  readonly attack?: number;
  /** 区間の終わり・止めるときのフェードアウト（秒）。ノイズ防止 */
  readonly release?: number;
  /**
   * AudioContext の再開を待っている間に弾かれた音を、再開後に鳴らす猶予（秒）。既定 0.25。
   * これより遅れたら鳴らさない（遅れて鳴る音は演奏の邪魔になるため）
   */
  readonly maxResumeDelay?: number;
  /**
   * 一度も鳴らせる状態（running）になっていない AudioContext を初めて再開するときの猶予（秒）。既定 0.6。
   * 最初の再開は出力機器の起動待ちで遅く、最初の 1 音が鳴らないと「壊れている」と受け取られやすいので長めにする
   */
  readonly firstResumeDelay?: number;
  /** 現在時刻（ミリ秒）。テスト用 */
  readonly now?: () => number;
}

/**
 * 全体の音量。1 音のピークは 0.7〜1.0 あり、和音で重なると 1 を超えて割れるため下げておき、
 * さらにリミッターで頭を抑える（実測: 3 音同時でピーク 2.4）。
 */
export const MASTER_GAIN = 0.6;

interface Voice {
  readonly source: AudioBufferSourceNode;
  readonly gain: GainNode;
  /** 鳴らし始めた時刻（AudioContext の時刻・秒） */
  readonly start: number;
  /** 鳴り終わる時刻（同上） */
  readonly end: number;
}

/**
 * 時刻 t における音量の包絡線（アタック → 1 → リリース）の値。
 * GainNode の AudioParam.value はオートメーション中の値を正しく返さないことがあるため、自前で計算する。
 */
export function envelopeAt(
  t: number,
  start: number,
  end: number,
  attack: number,
  release: number,
): number {
  if (t <= start || t >= end) return 0;
  const rise = attack > 0 ? Math.min(1, (t - start) / attack) : 1;
  const fall = release > 0 ? Math.min(1, (end - t) / release) : 1;
  return Math.max(0, Math.min(rise, fall));
}

export class AudioLoadError extends Error {
  override readonly name = 'AudioLoadError';
}

function defaultCreateContext(): AudioContextLike {
  const Ctor =
    globalThis.AudioContext ??
    (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) throw new AudioLoadError('このブラウザは Web Audio API に対応していません');
  return new Ctor({ latencyHint: 'interactive' });
}

/**
 * iOS 17+ の Safari で、消音スイッチがオンでも音を出すための設定。
 * 代わりに、ほかのアプリで再生中の音楽は止まる（混ぜて鳴らせない）。楽器として鳴ることを優先した
 */
function preferPlaybackSession(): void {
  const session = (globalThis.navigator as { audioSession?: { type: string } } | undefined)
    ?.audioSession;
  if (session) {
    try {
      session.type = 'playback';
    } catch {
      // 非対応の値なら無視する
    }
  }
}

export class SanshinAudio {
  #state: EngineState = 'idle';
  #ctx: AudioContextLike | null = null;
  #master: GainNode | null = null;
  #buffer: AudioBuffer | null = null;
  #segments: Record<NoteId, Segment> | null = null;
  #loading: Promise<void> | null = null;
  /** 止まっている AudioContext の再開を最後に求めた時刻（ミリ秒） */
  #unlockedAt = Number.NEGATIVE_INFINITY;
  /** AudioContext が running になったのを一度でも見たか */
  #hasRun = false;
  readonly #voices = new Map<number, Voice>();
  readonly #listeners = new Set<(state: EngineState) => void>();
  readonly #options: Required<Omit<EngineOptions, 'url'>> & { url: string };

  constructor(options: EngineOptions) {
    this.#options = {
      createContext: defaultCreateContext,
      fetch: globalThis.fetch.bind(globalThis),
      attack: 0.002,
      release: 0.03,
      maxResumeDelay: 0.25,
      firstResumeDelay: 0.6,
      now: () => globalThis.performance?.now() ?? Date.now(),
      ...options,
    };
  }

  get state(): EngineState {
    return this.#state;
  }

  /** 状態の変化を購読する。戻り値は購読の解除 */
  subscribe(listener: (state: EngineState) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #setState(state: EngineState): void {
    if (this.#state === state) return;
    this.#state = state;
    for (const listener of this.#listeners) listener(state);
  }

  #context(): AudioContextLike {
    if (!this.#ctx) {
      preferPlaybackSession();
      const ctx = this.#options.createContext();
      const master = ctx.createGain();
      master.gain.value = MASTER_GAIN;
      if (typeof ctx.createDynamicsCompressor === 'function') {
        // リミッターとして使う（-3dB を超えた分を強く圧縮する）。
        // 実測（Chromium）: 先読みのため全体に 6ms の遅れが加わる。また仕様上のメイクアップゲインで
        // 小さい音も約 1.22 倍（+1.7dB）になり、実質の全体音量は約 0.73。3 音の和音でも出力ピークは 0.91 に収まる
        const limiter = ctx.createDynamicsCompressor();
        limiter.threshold.value = -3;
        limiter.knee.value = 0;
        limiter.ratio.value = 20;
        limiter.attack.value = 0.001;
        limiter.release.value = 0.1;
        master.connect(limiter);
        limiter.connect(ctx.destination);
      } else {
        master.connect(ctx.destination);
      }
      this.#ctx = ctx;
      this.#master = master;
    }
    return this.#ctx;
  }

  /**
   * 音源を読み込む。何度呼んでも読み込みは 1 回。失敗した後に呼ぶと読み込み直す。
   */
  load(): Promise<void> {
    if (this.#state === 'ready') return Promise.resolve();
    if (this.#loading) return this.#loading;

    this.#setState('loading');
    // 後始末は then 側で行う。#load() の中で同期的に例外が出ても、
    // 代入より先に #loading を null に戻してしまわないように（そうなると再試行できなくなる）
    const loading = this.#load().finally(() => {
      if (this.#loading === loading) this.#loading = null;
    });
    this.#loading = loading;
    return this.#loading;
  }

  async #load(): Promise<void> {
    try {
      const ctx = this.#context();
      const res = await this.#options.fetch(this.#options.url);
      if (!res.ok) throw new AudioLoadError(`音源を取得できませんでした (HTTP ${res.status})`);
      const data = await res.arrayBuffer();
      const buffer = await ctx.decodeAudioData(data);
      this.#segments = resolveSegments(buffer.getChannelData(0), buffer.sampleRate, SPRITE_MAP);
      this.#buffer = buffer;
      if (ctx.state === 'running') this.#hasRun = true;
      this.#setState('ready');
    } catch (error) {
      this.#setState('error');
      throw error instanceof AudioLoadError
        ? error
        : new AudioLoadError('音源を読み込めませんでした', { cause: error });
    }
  }

  /**
   * 利用者の操作（pointerdown / keydown）の中で呼ぶ。止まっている AudioContext を再開する。
   * iOS では一度 interrupted / suspended になった後も、ここで再開できる。
   */
  unlock(): void {
    const ctx = this.#ctx;
    if (ctx && ctx.state !== 'running') {
      this.#unlockedAt = this.#options.now();
      ctx.resume().catch(() => {
        // 操作の外で呼ばれた場合などは失敗するが、次の操作で再試行されるので無視する
      });
    }
  }

  /**
   * 音を鳴らす。`voice` は弦の番号。同じ弦で鳴っている音は止める。
   * 読み込み前・失敗時は何もせず false を返す。
   *
   * AudioContext が止まっている（初回のタッチ・iOS の割り込み後など）ときは再開を求め、
   * 再開できたら鳴らす。タッチの pointerdown は「利用者の操作」とみなされず再開できない
   * ブラウザがあるため、controller は pointerup / click / keydown でも unlock() を呼ぶ。
   */
  play(note: NoteId, voice: number): boolean {
    const ctx = this.#ctx;
    const segment = this.#segments?.[note];
    if (!ctx || !this.#buffer || !segment || !this.#master || segment.duration <= 0) return false;

    if (ctx.state === 'running') {
      this.#hasRun = true;
      this.#start(ctx, segment, voice);
      return true;
    }
    const limit = this.#hasRun ? this.#options.maxResumeDelay : this.#options.firstResumeDelay;
    const requestedAt = this.#options.now();
    // 止まっている間は currentTime が進まないので、ここで予約すると再開した瞬間に古い音が鳴ってしまう
    ctx.resume().then(
      () => {
        // 遅れは「弾いた時刻」と「再開を求めた操作の時刻」の遅い方から測る。タッチでは再開できるのが
        // 指を離した後（pointerup）なので、弾いた時刻から測ると少し長く押しただけで捨ててしまう
        const lateSeconds = (this.#options.now() - Math.max(requestedAt, this.#unlockedAt)) / 1000;
        if (ctx.state !== 'running') return false;
        this.#hasRun = true;
        if (lateSeconds > limit) return false;
        this.#start(ctx, segment, voice);
        return true;
      },
      () => false, // 操作の外で呼ばれたなどで再開できなかった。次の操作で再試行される
    );
    return true;
  }

  #start(ctx: AudioContextLike, segment: Segment, voice: number): void {
    const buffer = this.#buffer;
    const master = this.#master;
    if (!buffer || !master) return;
    this.stop(voice);

    const { attack, release } = this.#options;
    const now = ctx.currentTime;
    const end = now + segment.duration;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(1, now + attack);
    gain.gain.setValueAtTime(1, Math.max(now + attack, end - release));
    gain.gain.linearRampToValueAtTime(0, end);
    gain.connect(master);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(gain);
    const entry: Voice = { source, gain, start: now, end };
    source.addEventListener('ended', () => {
      if (this.#voices.get(voice) === entry) this.#voices.delete(voice);
      source.disconnect();
      gain.disconnect();
    });
    source.start(now, segment.offset, segment.duration);
    this.#voices.set(voice, entry);
  }

  /** 指定した弦の音を短いフェードで止める */
  stop(voice: number): void {
    const ctx = this.#ctx;
    const current = this.#voices.get(voice);
    if (!ctx || !current) return;
    this.#voices.delete(voice);
    const now = ctx.currentTime;
    const { attack, release } = this.#options;
    const param = current.gain.gain;
    // その時点の音量から 0 へ下げる（アタック中に止めても一瞬大きくならないように）
    const level = envelopeAt(now, current.start, current.end, attack, release);
    param.cancelScheduledValues(now);
    param.setValueAtTime(level, now);
    param.linearRampToValueAtTime(0, now + release);
    try {
      current.source.stop(now + release);
    } catch {
      // すでに止まっている
    }
  }

  /** 鳴っているすべての音を止める */
  stopAll(): void {
    for (const voice of this.#voices.keys()) this.stop(voice);
  }

  /** 現在鳴っている弦の数（テスト・デバッグ用） */
  get activeVoices(): number {
    return this.#voices.size;
  }
}
