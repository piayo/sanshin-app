/**
 * PC のキーボードで弾くための割り当て。
 * 盤面（5 段 × 3 弦）の形をキーボードの並びに重ねる:
 *
 *   1 2 3   合 四 工
 *   Q W E   乙 上 五
 *   A S D   老 中 六
 *   Z X C   下老 尺 七
 *       V         八
 *
 * 配列（JIS / US / Dvorak など）に左右されないよう、KeyboardEvent.code（物理キー）で判定する。
 */
export const KEY_MAP: Readonly<Record<string, { row: number; string: number; label: string }>> = {
  Digit1: { row: 0, string: 0, label: '1' },
  Digit2: { row: 0, string: 1, label: '2' },
  Digit3: { row: 0, string: 2, label: '3' },
  KeyQ: { row: 1, string: 0, label: 'Q' },
  KeyW: { row: 1, string: 1, label: 'W' },
  KeyE: { row: 1, string: 2, label: 'E' },
  KeyA: { row: 2, string: 0, label: 'A' },
  KeyS: { row: 2, string: 1, label: 'S' },
  KeyD: { row: 2, string: 2, label: 'D' },
  KeyZ: { row: 3, string: 0, label: 'Z' },
  KeyX: { row: 3, string: 1, label: 'X' },
  KeyC: { row: 3, string: 2, label: 'C' },
  KeyV: { row: 4, string: 2, label: 'V' },
};

/** 盤面の位置に割り当てたキーの表示名。割り当てがなければ null */
export function keyFor(row: number, string: number): string | null {
  for (const entry of Object.values(KEY_MAP)) {
    if (entry.row === row && entry.string === string) return entry.label;
  }
  return null;
}

/**
 * キーイベントを盤面の位置に変換する。修飾キー付き・入力欄での押下・キーリピートは無視する。
 */
export function cellFromKeyEvent(
  event: Pick<
    KeyboardEvent,
    'code' | 'repeat' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'target'
  >,
): { row: number; string: number } | null {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return null;
  const target = event.target as { tagName?: string; isContentEditable?: boolean } | null;
  if (target?.isContentEditable) return null;
  const tag = target?.tagName?.toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return null;
  // Object.prototype のプロパティ名（toString など）に一致させない
  const hit = Object.hasOwn(KEY_MAP, event.code) ? KEY_MAP[event.code] : undefined;
  return hit ? { row: hit.row, string: hit.string } : null;
}
