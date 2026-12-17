/**
 * 音源スプライト（14 音を 1 本につないだ音声ファイル）のタイムマップと、
 * デコード後の波形から実際の発音位置を割り出す処理。
 *
 * 旧アプリのタイムマップは原音（WAV）の発音より約 10ms 早く、MP3 はエンコーダー遅延で
 * さらに約 50ms 後ろにずれる。デコーダーによって先頭の無音の扱いが違うため、
 * 固定のオフセットではなく、デコードした波形から発音位置を毎回探す。
 */
import type { NoteId } from '../music/tunings.ts';

/** 旧アプリのタイムマップ [開始ms, 長さms]。発音位置を探す際の目安として使う */
export const SPRITE_MAP: Readonly<Record<NoteId, readonly [number, number]>> = {
  c1: [0, 740],
  d1: [750, 740],
  e1: [1500, 740],
  f1: [2240, 740],
  g1: [2990, 740],
  a1: [3740, 740],
  bf: [4500, 740],
  b: [5220, 740],
  c2: [5970, 740],
  d2: [6730, 740],
  ef: [7470, 740],
  e2: [8220, 740],
  f2: [8970, 740],
  g2: [9720, 740],
};

export interface Segment {
  /** 秒 */
  readonly offset: number;
  /** 秒 */
  readonly duration: number;
}

export interface OnsetOptions {
  /** 目安位置より前に探す範囲（秒） */
  readonly lookBehind?: number;
  /** 目安位置より後に探す範囲（秒） */
  readonly lookAhead?: number;
  /** 発音とみなす振幅（範囲内の最大振幅に対する比） */
  readonly relativeThreshold?: number;
  /** 発音とみなす最小の振幅（無音部の雑音を拾わないため） */
  readonly absoluteThreshold?: number;
  /** 見つけた発音位置からさかのぼって再生を始める時間（秒）。立ち上がりを削らないため */
  readonly preRoll?: number;
}

const DEFAULTS: Required<OnsetOptions> = {
  lookBehind: 0.03,
  lookAhead: 0.12,
  relativeThreshold: 0.1,
  absoluteThreshold: 0.01,
  preRoll: 0.003,
};

/**
 * 目安位置 `nominal`（秒）の周辺で、振幅が閾値を初めて超えるサンプルの時刻を返す。
 * 見つからなければ `nominal` をそのまま返す。
 */
export function findOnset(
  samples: Float32Array,
  sampleRate: number,
  nominal: number,
  options: OnsetOptions = {},
): number {
  const o = { ...DEFAULTS, ...options };
  const from = Math.max(0, Math.floor((nominal - o.lookBehind) * sampleRate));
  const to = Math.min(samples.length, Math.ceil((nominal + o.lookAhead) * sampleRate));
  if (from >= to) return nominal;

  let peak = 0;
  for (let i = from; i < to; i++) {
    const v = Math.abs(samples[i] ?? 0);
    if (v > peak) peak = v;
  }
  const threshold = Math.max(o.absoluteThreshold, peak * o.relativeThreshold);
  if (peak < threshold) return nominal;

  for (let i = from; i < to; i++) {
    if (Math.abs(samples[i] ?? 0) >= threshold) {
      return Math.max(0, i / sampleRate - o.preRoll);
    }
  }
  return nominal;
}

/**
 * スプライトの各音について、実際に再生する区間を求める。
 * 区間の終わりは「目安の長さ」と「次の音の発音位置」の早い方にして、隣の音を鳴らさない。
 */
export function resolveSegments(
  samples: Float32Array,
  sampleRate: number,
  map: Readonly<Record<NoteId, readonly [number, number]>> = SPRITE_MAP,
  options: OnsetOptions = {},
): Record<NoteId, Segment> {
  const totalDuration = samples.length / sampleRate;
  const entries = (Object.entries(map) as [NoteId, readonly [number, number]][]).toSorted(
    (a, b) => a[1][0] - b[1][0],
  );
  const onsets = entries.map(([, [startMs]]) =>
    findOnset(samples, sampleRate, startMs / 1000, options),
  );

  const result = {} as Record<NoteId, Segment>;
  entries.forEach(([id, [, lengthMs]], i) => {
    const offset = onsets[i] ?? 0;
    const next = onsets[i + 1] ?? totalDuration;
    const end = Math.min(offset + lengthMs / 1000, next, totalDuration);
    result[id] = { offset, duration: Math.max(0, end - offset) };
  });
  return result;
}
