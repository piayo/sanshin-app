import { describe, expect, it } from 'vitest';

import { SPRITE_MAP } from '../../src/app/audio/sprite.ts';
import {
  CELLS,
  DEFAULT_TUNING,
  NOTE_IDS,
  NOTE_NAMES,
  POSITION_READINGS,
  POSITIONS,
  ROW_COUNT,
  STRING_COUNT,
  TUNING_IDS,
  TUNINGS,
  isTuningId,
  noteAt,
} from '../../src/app/music/tunings.ts';

describe('盤面の定義', () => {
  it('POSITIONS は ROW_COUNT 段 × STRING_COUNT 弦', () => {
    expect(STRING_COUNT).toBe(3);
    expect(POSITIONS).toHaveLength(ROW_COUNT);
    for (const row of POSITIONS) expect(row).toHaveLength(STRING_COUNT);
  });

  it('勘所の名前は重複せず、すべてに読みがある', () => {
    const labels = POSITIONS.flat().filter((label): label is string => label !== null);
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels.filter((label) => !POSITION_READINGS[label])).toEqual([]);
    expect(Object.keys(POSITION_READINGS).toSorted()).toEqual(labels.toSorted());
  });

  it('すべての音 ID に音名がある', () => {
    expect(Object.keys(NOTE_NAMES).toSorted()).toEqual([...NOTE_IDS].toSorted());
    for (const id of NOTE_IDS) expect(NOTE_NAMES[id]).toBeTruthy();
  });
});

describe('CELLS', () => {
  it('勘所のあるマスは 13 個', () => {
    expect(CELLS).toHaveLength(13);
  });

  it('盤面の順に並び、index は row * 3 + string', () => {
    for (const cell of CELLS) {
      expect(cell.index).toBe(cell.row * STRING_COUNT + cell.string);
      expect(cell.label).toBe(POSITIONS[cell.row]?.[cell.string]);
    }
    const indexes = CELLS.map((c) => c.index);
    expect(indexes).toEqual(indexes.toSorted((a, b) => a - b));
    expect(new Set(indexes).size).toBe(indexes.length);
  });

  it('最下段は女弦（八）だけ', () => {
    expect(CELLS.filter((c) => c.row === 4)).toEqual([
      { row: 4, string: 2, index: 14, label: '八' },
    ]);
  });
});

describe('TUNINGS', () => {
  it('TUNING_IDS と TUNINGS のキーが一致し、id も一致する', () => {
    expect(Object.keys(TUNINGS).toSorted()).toEqual([...TUNING_IDS].toSorted());
    for (const id of TUNING_IDS) expect(TUNINGS[id].id).toBe(id);
  });

  it('既定の調子は定義済み', () => {
    expect(isTuningId(DEFAULT_TUNING)).toBe(true);
  });

  describe.each(TUNING_IDS)('%s', (id) => {
    const tuning = TUNINGS[id];

    it('名前・読み・説明がある', () => {
      expect(tuning.name).toBeTruthy();
      expect(tuning.reading).toBeTruthy();
      expect(tuning.description).toBeTruthy();
    });

    it('盤面の形が POSITIONS と同じで、勘所のあるマスにだけ音がある', () => {
      const hasNote = tuning.grid.map((row) => row.map((note) => note !== null));
      const hasPosition = POSITIONS.map((row) => row.map((label) => label !== null));
      expect(hasNote).toEqual(hasPosition);
    });

    it('使っている音はすべて SPRITE_MAP にある', () => {
      const used = tuning.grid.flat().filter((note) => note !== null);
      expect(used.length).toBeGreaterThan(0);
      expect(used.filter((note) => !Object.hasOwn(SPRITE_MAP, note))).toEqual([]);
    });

    it('同じ弦では勘所が下がるほど音が高くなる', () => {
      for (let s = 0; s < STRING_COUNT; s++) {
        const pitches = tuning.grid
          .map((row) => row[s] ?? null)
          .filter((n) => n !== null)
          .map((n) => NOTE_IDS.indexOf(n));
        for (let i = 1; i < pitches.length; i++) {
          expect(pitches[i]).toBeGreaterThan(pitches[i - 1] ?? -1);
        }
      }
    });

    it('noteAt は盤面と同じ音を返す', () => {
      for (const cell of CELLS) {
        expect(noteAt(id, cell.row, cell.string)).toBe(tuning.grid[cell.row]?.[cell.string]);
      }
    });
  });

  it('調子による違い: 二揚は中弦が、三下は女弦が変わる', () => {
    expect(noteAt('hon', 0, 1)).toBe('f1');
    expect(noteAt('niage', 0, 1)).toBe('g1');
    expect(noteAt('hon', 0, 2)).toBe('c2');
    expect(noteAt('sansage', 0, 2)).toBe('bf');
  });
});

describe('isTuningId', () => {
  it.each(TUNING_IDS)('%s は true', (id) => {
    expect(isTuningId(id)).toBe(true);
  });

  it.each([['HON'], [''], ['niage '], ['toString'], [null], [undefined], [1], [{}], [['hon']]])(
    '%j は false',
    (value) => {
      expect(isTuningId(value)).toBe(false);
    },
  );
});

describe('noteAt', () => {
  it('勘所のないマスは null', () => {
    expect(noteAt('hon', 4, 0)).toBeNull();
    expect(noteAt('hon', 4, 1)).toBeNull();
  });

  it.each([
    [-1, 0],
    [5, 0],
    [100, 2],
    [0, -1],
    [0, 3],
    [0, 99],
    [1.5, 0],
    [Number.NaN, 0],
  ])('範囲外 (row=%d, string=%d) は null', (row, string) => {
    for (const id of TUNING_IDS) expect(noteAt(id, row, string)).toBeNull();
  });
});
