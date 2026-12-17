import { describe, expect, it } from 'vitest';

import { findOnset, resolveSegments, SPRITE_MAP } from '../../src/app/audio/sprite.ts';
import { NOTE_IDS, type NoteId } from '../../src/app/music/tunings.ts';

/** 1 秒あたりのサンプル数。ms がちょうど整数サンプルになる値にする */
const SR = 10_000;
/** 既定の preRoll（秒） */
const PRE_ROLL = 0.003;

type SpriteMap = Readonly<Record<NoteId, readonly [number, number]>>;

interface Burst {
  /** 秒 */
  readonly at: number;
  /** 秒 */
  readonly length: number;
  readonly amplitude?: number;
}

/** 無音の中に、指定した時刻から矩形波（±amplitude）を置いた波形を作る */
function makeSamples(totalSeconds: number, bursts: readonly Burst[]): Float32Array {
  const samples = new Float32Array(Math.round(totalSeconds * SR));
  for (const { at, length, amplitude = 0.5 } of bursts) {
    const from = Math.round(at * SR);
    const to = Math.min(samples.length, Math.round((at + length) * SR));
    for (let i = from; i < to; i++) samples[i] = i % 2 === 0 ? amplitude : -amplitude;
  }
  return samples;
}

/** 一部の音だけを持つ小さなタイムマップ（resolveSegments は渡されたキーだけを扱う） */
function partialMap(entries: Partial<Record<NoteId, readonly [number, number]>>): SpriteMap {
  return entries as unknown as SpriteMap;
}

/** SPRITE_MAP の全音を、目安位置 + shift 秒から鳴らした波形 */
function spriteSamples(shift: number, totalSeconds: number, skip: readonly NoteId[] = []) {
  return makeSamples(
    totalSeconds,
    NOTE_IDS.filter((id) => !skip.includes(id)).map((id) => ({
      at: SPRITE_MAP[id][0] / 1000 + shift,
      length: 0.6,
    })),
  );
}

describe('SPRITE_MAP', () => {
  it('すべての音 ID を 1 つずつ持つ', () => {
    expect(Object.keys(SPRITE_MAP).toSorted()).toEqual([...NOTE_IDS].toSorted());
  });

  it('開始位置は NOTE_IDS の順に単調増加し、長さは正', () => {
    const starts = NOTE_IDS.map((id) => SPRITE_MAP[id][0]);
    for (let i = 1; i < starts.length; i++) {
      expect(starts[i]).toBeGreaterThan(starts[i - 1] ?? Number.NEGATIVE_INFINITY);
    }
    for (const id of NOTE_IDS) expect(SPRITE_MAP[id][1]).toBeGreaterThan(0);
  });

  it('隣の音の開始位置との間隔は、発音を探す範囲（前 30ms + 後 120ms）より広い', () => {
    for (let i = 1; i < NOTE_IDS.length; i++) {
      const prev = SPRITE_MAP[NOTE_IDS[i - 1] as NoteId][0];
      const cur = SPRITE_MAP[NOTE_IDS[i] as NoteId][0];
      expect(cur - prev).toBeGreaterThan(30 + 120);
    }
  });
});

describe('findOnset', () => {
  it('無音なら目安位置をそのまま返す', () => {
    const samples = makeSamples(2, []);
    expect(findOnset(samples, SR, 1)).toBe(1);
  });

  it('目安位置ちょうどの発音を見つけ、preRoll だけさかのぼる', () => {
    const samples = makeSamples(2, [{ at: 1, length: 0.3 }]);
    expect(findOnset(samples, SR, 1)).toBeCloseTo(1 - PRE_ROLL, 6);
  });

  it('MP3 のエンコーダー遅延のように +50ms ずれた発音を見つける', () => {
    const samples = makeSamples(2, [{ at: 1.05, length: 0.3 }]);
    expect(findOnset(samples, SR, 1)).toBeCloseTo(1.05 - PRE_ROLL, 6);
  });

  it('目安より前（lookBehind の範囲内）の発音も見つける', () => {
    const samples = makeSamples(2, [{ at: 0.98, length: 0.3 }]);
    expect(findOnset(samples, SR, 1)).toBeCloseTo(0.98 - PRE_ROLL, 6);
  });

  it('lookBehind より前で鳴り止んだ音は拾わない', () => {
    const samples = makeSamples(2, [{ at: 0.5, length: 0.4 }]);
    expect(findOnset(samples, SR, 1)).toBe(1);
  });

  it('lookAhead より後の発音は拾わず、目安位置を返す', () => {
    const samples = makeSamples(2, [{ at: 1.2, length: 0.3 }]);
    expect(findOnset(samples, SR, 1)).toBe(1);
  });

  it('lookAhead を広げると遠くの発音も見つける', () => {
    const samples = makeSamples(2, [{ at: 1.2, length: 0.3 }]);
    expect(findOnset(samples, SR, 1, { lookAhead: 0.3 })).toBeCloseTo(1.2 - PRE_ROLL, 6);
  });

  it('absoluteThreshold 未満の小さな雑音は発音とみなさない', () => {
    const samples = makeSamples(2, [{ at: 1.01, length: 0.3, amplitude: 0.005 }]);
    expect(findOnset(samples, SR, 1)).toBe(1);
  });

  it('範囲内の最大振幅に対して relativeThreshold 未満の前ノイズは飛ばす', () => {
    const samples = makeSamples(2, [
      { at: 0.99, length: 0.05, amplitude: 0.02 },
      { at: 1.05, length: 0.3, amplitude: 1 },
    ]);
    expect(findOnset(samples, SR, 1)).toBeCloseTo(1.05 - PRE_ROLL, 6);
  });

  it('小さな音しかなくても absoluteThreshold 以上なら発音とみなす', () => {
    const samples = makeSamples(2, [{ at: 1.02, length: 0.3, amplitude: 0.02 }]);
    expect(findOnset(samples, SR, 1)).toBeCloseTo(1.02 - PRE_ROLL, 6);
  });

  it('負の振幅も絶対値で判定する', () => {
    const samples = new Float32Array(2 * SR);
    samples[Math.round(1.04 * SR)] = -0.8;
    expect(findOnset(samples, SR, 1)).toBeCloseTo(1.04 - PRE_ROLL, 6);
  });

  it('preRoll: 0 なら発音位置そのものを返す', () => {
    const samples = makeSamples(2, [{ at: 1.05, length: 0.3 }]);
    expect(findOnset(samples, SR, 1, { preRoll: 0 })).toBeCloseTo(1.05, 6);
  });

  it('preRoll を指定するとその分さかのぼる', () => {
    const samples = makeSamples(2, [{ at: 1.05, length: 0.3 }]);
    expect(findOnset(samples, SR, 1, { preRoll: 0.01 })).toBeCloseTo(1.04, 6);
  });

  it('先頭付近では preRoll でさかのぼっても 0 未満にならない', () => {
    const samples = makeSamples(1, [{ at: 0.001, length: 0.3 }]);
    expect(findOnset(samples, SR, 0)).toBe(0);
  });

  it('目安位置が 0 でも lookBehind が負の位置を参照しない', () => {
    const samples = makeSamples(1, [{ at: 0.05, length: 0.3 }]);
    expect(findOnset(samples, SR, 0)).toBeCloseTo(0.05 - PRE_ROLL, 6);
  });

  it('目安位置が波形の外なら目安位置をそのまま返す', () => {
    const samples = makeSamples(1, [{ at: 0.5, length: 0.3 }]);
    expect(findOnset(samples, SR, 5)).toBe(5);
  });

  it('空の波形なら目安位置をそのまま返す', () => {
    expect(findOnset(new Float32Array(0), SR, 0.3)).toBe(0.3);
  });

  it('探索範囲の終わりが波形の末尾で切れても、範囲内の発音は見つける', () => {
    const samples = makeSamples(1.06, [{ at: 1.04, length: 0.02 }]);
    expect(findOnset(samples, SR, 1)).toBeCloseTo(1.04 - PRE_ROLL, 6);
  });

  it('サンプルレートが違っても秒で返す', () => {
    const rate = 44_100;
    const samples = new Float32Array(2 * rate);
    const at = Math.round(1.05 * rate);
    samples.fill(0.5, at, at + 1000);
    expect(findOnset(samples, rate, 1)).toBeCloseTo(at / rate - PRE_ROLL, 6);
  });
});

describe('resolveSegments', () => {
  it('すべての音 ID の区間を返す', () => {
    const segments = resolveSegments(spriteSamples(0.05, 10.5), SR);
    expect(Object.keys(segments).toSorted()).toEqual([...NOTE_IDS].toSorted());
  });

  it('エンコーダー遅延（+50ms）でずれた全音の発音位置を見つける', () => {
    const segments = resolveSegments(spriteSamples(0.05, 10.5), SR);
    for (const id of NOTE_IDS) {
      expect({ id, offset: segments[id].offset }).toEqual({
        id,
        offset: expect.closeTo(SPRITE_MAP[id][0] / 1000 + 0.05 - PRE_ROLL, 6),
      });
    }
  });

  it('区間の長さは目安の長さ（740ms）が基本', () => {
    const segments = resolveSegments(spriteSamples(0.05, 10.5), SR);
    expect(segments.c1.duration).toBeCloseTo(0.74, 6);
    expect(segments.e1.duration).toBeCloseTo(0.74, 6);
  });

  it('次の音の発音位置が目安の長さより早ければ、そこで区間を切る', () => {
    // bf (4500ms) と b (5220ms) の間隔は 720ms で、目安の長さ 740ms より短い
    const segments = resolveSegments(spriteSamples(0.05, 10.5), SR);
    expect(segments.bf.duration).toBeCloseTo(0.72, 6);
    expect(segments.bf.offset + segments.bf.duration).toBeCloseTo(segments.b.offset, 6);
  });

  it('どの区間も次の音の発音位置を越えない', () => {
    const segments = resolveSegments(spriteSamples(0.05, 10.5), SR);
    for (let i = 0; i + 1 < NOTE_IDS.length; i++) {
      const cur = segments[NOTE_IDS[i] as NoteId];
      const next = segments[NOTE_IDS[i + 1] as NoteId];
      expect(cur.offset + cur.duration).toBeLessThanOrEqual(next.offset + 1e-9);
    }
  });

  it('最後の音は波形の長さで切る', () => {
    const total = 10.3;
    const segments = resolveSegments(spriteSamples(0.05, total), SR);
    const offset = 9.72 + 0.05 - PRE_ROLL;
    expect(segments.g2.offset).toBeCloseTo(offset, 6);
    expect(segments.g2.duration).toBeCloseTo(total - offset, 6);
  });

  it('発音が見つからない音は目安位置から再生する', () => {
    const segments = resolveSegments(spriteSamples(0.05, 10.5, ['d2']), SR);
    expect(segments.d2.offset).toBe(6.73);
    expect(segments.d2.duration).toBeCloseTo(0.74, 6);
    // 前後の音は影響を受けない
    expect(segments.c2.offset).toBeCloseTo(5.97 + 0.05 - PRE_ROLL, 6);
    expect(segments.ef.offset).toBeCloseTo(7.47 + 0.05 - PRE_ROLL, 6);
  });

  it('発音が見つからない音の目安位置でも、前の音の区間を切る', () => {
    const map = partialMap({ c1: [0, 740], d1: [500, 740] });
    const samples = makeSamples(2, [{ at: 0.05, length: 0.3 }]);
    const segments = resolveSegments(samples, SR, map);
    expect(segments.d1.offset).toBe(0.5);
    expect(segments.c1.duration).toBeCloseTo(0.5 - (0.05 - PRE_ROLL), 6);
  });

  it('全音が無音なら目安どおりの区間になる', () => {
    const segments = resolveSegments(makeSamples(10.5, []), SR);
    for (const id of NOTE_IDS) {
      expect({ id, offset: segments[id].offset }).toEqual({
        id,
        offset: expect.closeTo(SPRITE_MAP[id][0] / 1000, 9),
      });
    }
    expect(segments.c1.duration).toBeCloseTo(0.74, 9);
    expect(segments.bf.duration).toBeCloseTo(0.72, 9);
  });

  it('タイムマップが開始位置の順に並んでいなくても、開始位置の順に区切る', () => {
    const map = partialMap({ e1: [1000, 740], c1: [0, 740], d1: [500, 740] });
    const samples = makeSamples(2, [
      { at: 0, length: 0.3 },
      { at: 0.5, length: 0.3 },
      { at: 1, length: 0.3 },
    ]);
    const segments = resolveSegments(samples, SR, map, { preRoll: 0 });
    expect(segments.c1).toEqual({ offset: 0, duration: 0.5 });
    expect(segments.d1.offset).toBeCloseTo(0.5, 9);
    expect(segments.d1.duration).toBeCloseTo(0.5, 9);
    expect(segments.e1.offset).toBeCloseTo(1, 9);
    expect(segments.e1.duration).toBeCloseTo(0.74, 9);
  });

  it('波形より後ろにある音の長さは 0 になる（負にならない）', () => {
    const map = partialMap({ c1: [0, 740], d1: [3000, 740] });
    const samples = makeSamples(1, [{ at: 0, length: 0.3 }]);
    const segments = resolveSegments(samples, SR, map);
    expect(segments.d1).toEqual({ offset: 3, duration: 0 });
  });

  it('options（preRoll など）を findOnset に渡す', () => {
    const samples = spriteSamples(0.05, 10.5);
    const segments = resolveSegments(samples, SR, SPRITE_MAP, { preRoll: 0 });
    expect(segments.c1.offset).toBeCloseTo(0.05, 6);
    expect(segments.g2.offset).toBeCloseTo(9.77, 6);
  });

  it('既定のタイムマップは SPRITE_MAP', () => {
    const samples = spriteSamples(0.05, 10.5);
    expect(resolveSegments(samples, SR)).toEqual(resolveSegments(samples, SR, SPRITE_MAP));
  });

  it('空の波形でも例外を投げず、すべて長さ 0 になる', () => {
    const segments = resolveSegments(new Float32Array(0), SR);
    expect(NOTE_IDS.filter((id) => segments[id].duration !== 0)).toEqual([]);
  });
});
