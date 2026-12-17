import { describe, expect, it } from 'vitest';
import { CELLS, POSITIONS } from '../../src/app/music/tunings.ts';
import { cellFromKeyEvent, KEY_MAP, keyFor } from '../../src/app/ui/keyboard.ts';

type KeyEventLike = Parameters<typeof cellFromKeyEvent>[0];

function ev(code: string, init: Partial<KeyEventLike> = {}): KeyEventLike {
  return {
    code,
    repeat: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    target: null,
    ...init,
  };
}

describe('KEY_MAP', () => {
  it('勘所のあるマス（13 か所）すべてに 1 つずつキーが割り当てられている', () => {
    const mapped = Object.values(KEY_MAP)
      .map(({ row, string }) => `${row}:${string}`)
      .toSorted();
    const cells = CELLS.map(({ row, string }) => `${row}:${string}`).toSorted();
    expect(mapped).toEqual(cells);
    expect(new Set(mapped).size).toBe(mapped.length);
  });

  it('勘所のないマスにはキーを割り当てない', () => {
    for (const entry of Object.values(KEY_MAP)) {
      expect(POSITIONS[entry.row]?.[entry.string]).toBeTruthy();
    }
  });

  it('盤面の形をキーボードの並び（1/Q/A/Z の列）に重ねている', () => {
    expect(KEY_MAP).toMatchObject({
      Digit1: { row: 0, string: 0, label: '1' },
      Digit3: { row: 0, string: 2, label: '3' },
      KeyQ: { row: 1, string: 0, label: 'Q' },
      KeyS: { row: 2, string: 1, label: 'S' },
      KeyZ: { row: 3, string: 0, label: 'Z' },
      KeyC: { row: 3, string: 2, label: 'C' },
      KeyV: { row: 4, string: 2, label: 'V' },
    });
  });

  it('表示名は code から Digit / Key を外したもの', () => {
    for (const [code, entry] of Object.entries(KEY_MAP)) {
      expect(entry.label).toBe(code.replace(/^(Digit|Key)/, ''));
    }
  });
});

describe('keyFor', () => {
  it.each([
    [0, 0, '1'],
    [0, 1, '2'],
    [0, 2, '3'],
    [1, 0, 'Q'],
    [1, 1, 'W'],
    [1, 2, 'E'],
    [2, 0, 'A'],
    [2, 1, 'S'],
    [2, 2, 'D'],
    [3, 0, 'Z'],
    [3, 1, 'X'],
    [3, 2, 'C'],
    [4, 2, 'V'],
  ])('(%i, %i) → %s', (row, string, label) => {
    expect(keyFor(row, string)).toBe(label);
  });

  it.each([
    [4, 0],
    [4, 1],
    [5, 0],
    [-1, 0],
    [0, 3],
    [Number.NaN, 0],
  ])('割り当てのない (%d, %d) は null', (row, string) => {
    expect(keyFor(row, string)).toBeNull();
  });
});

describe('cellFromKeyEvent', () => {
  it.each(Object.entries(KEY_MAP))('%s を盤面の位置に変換する', (code, entry) => {
    expect(cellFromKeyEvent(ev(code))).toEqual({ row: entry.row, string: entry.string });
  });

  it('割り当てのないキーは null', () => {
    for (const code of ['KeyR', 'KeyB', 'Digit4', 'Space', 'Enter', 'Escape', 'Numpad1', '']) {
      expect(cellFromKeyEvent(ev(code))).toBeNull();
    }
  });

  it('文字（key）ではなく物理キー（code）で判定する', () => {
    // 例えば Dvorak では KeyQ の位置に「'」が入る。key に依らず code で決まる
    const dvorak: KeyEventLike & { key: string } = { ...ev('KeyQ'), key: "'" };
    expect(cellFromKeyEvent(dvorak)).toEqual({ row: 1, string: 0 });
    const remapped: KeyEventLike & { key: string } = { ...ev('KeyX'), key: 'q' };
    expect(cellFromKeyEvent(remapped)).toEqual({ row: 3, string: 1 });
  });

  it('キーリピートは無視する', () => {
    expect(cellFromKeyEvent(ev('KeyQ', { repeat: true }))).toBeNull();
  });

  it.each(['altKey', 'ctrlKey', 'metaKey', 'shiftKey'] as const)(
    '%s 付きは無視する（ショートカットを奪わない）',
    (mod) => {
      expect(cellFromKeyEvent(ev('KeyQ', { [mod]: true }))).toBeNull();
    },
  );

  // Shift+数字は記号の入力（JIS の Shift+2 は「"」など）や、ブラウザ・支援技術のショートカットに使われる
  it('Shift 付きは、割り当てのあるどのキーでも無視する', () => {
    for (const code of Object.keys(KEY_MAP)) {
      expect(cellFromKeyEvent(ev(code, { shiftKey: true }))).toBeNull();
    }
  });

  it.each(['INPUT', 'TEXTAREA', 'SELECT', 'input', 'textarea', 'select'])(
    '入力欄 <%s> での押下は無視する',
    (tagName) => {
      expect(
        cellFromKeyEvent(ev('KeyQ', { target: { tagName } as unknown as EventTarget })),
      ).toBeNull();
    },
  );

  it('contentEditable な要素での押下は無視する', () => {
    const target = { tagName: 'DIV', isContentEditable: true } as unknown as EventTarget;
    expect(cellFromKeyEvent(ev('KeyQ', { target }))).toBeNull();
  });

  it('ボタンや本文など入力欄以外での押下は受け付ける', () => {
    for (const tagName of ['BUTTON', 'BODY', 'DIV', 'DIALOG']) {
      const target = { tagName, isContentEditable: false } as unknown as EventTarget;
      expect(cellFromKeyEvent(ev('KeyA', { target }))).toEqual({ row: 2, string: 0 });
    }
  });

  it('tagName を持たない target（document・window）でも受け付ける', () => {
    expect(cellFromKeyEvent(ev('KeyA', { target: {} as EventTarget }))).toEqual({
      row: 2,
      string: 0,
    });
    expect(cellFromKeyEvent(ev('KeyA', { target: null }))).toEqual({ row: 2, string: 0 });
  });

  // 回帰テスト: KEY_MAP は通常のオブジェクトなので、KEY_MAP['toString'] などがプロトタイプから
  // 見つかってしまわないよう Object.hasOwn で判定している
  it('Object.prototype のプロパティ名を code に渡しても位置にならない', () => {
    for (const code of ['toString', 'constructor', '__proto__', 'hasOwnProperty']) {
      expect(cellFromKeyEvent(ev(code))).toBeNull();
    }
  });
});
