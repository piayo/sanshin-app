/**
 * 三線の音楽的な定義（工工四の勘所・調子・音名）。
 *
 * 盤面は 5 段 × 3 弦。列は左から 男弦（ウージル）・中弦（ナカジル）・女弦（ミージル）、
 * 段は上から開放弦・第 1 勘所…の順。勘所の名前（合・四・工…）は調子によらず同じで、
 * 調子を変えると各勘所で鳴る音の高さが変わる。
 */

/** 音源スプライト上の音の ID */
export const NOTE_IDS = [
  'c1',
  'd1',
  'e1',
  'f1',
  'g1',
  'a1',
  'bf',
  'b',
  'c2',
  'd2',
  'ef',
  'e2',
  'f2',
  'g2',
] as const;
export type NoteId = (typeof NOTE_IDS)[number];

/** 音名（読み上げ・表示用） */
export const NOTE_NAMES: Readonly<Record<NoteId, string>> = {
  c1: 'ド',
  d1: 'レ',
  e1: 'ミ',
  f1: 'ファ',
  g1: 'ソ',
  a1: 'ラ',
  bf: 'シ♭',
  b: 'シ',
  c2: '高いド',
  d2: '高いレ',
  ef: '高いミ♭',
  e2: '高いミ',
  f2: '高いファ',
  g2: '高いソ',
};

export const STRINGS = [
  { id: 'otoko', name: '男弦', reading: 'ウージル' },
  { id: 'naka', name: '中弦', reading: 'ナカジル' },
  { id: 'mee', name: '女弦', reading: 'ミージル' },
] as const;
export const STRING_COUNT = STRINGS.length;
export const ROW_COUNT = 5;

/** 勘所の名前。null はその弦に勘所がないマス */
export const POSITIONS: ReadonlyArray<readonly [string | null, string | null, string | null]> = [
  ['合', '四', '工'],
  ['乙', '上', '五'],
  ['老', '中', '六'],
  ['下老', '尺', '七'],
  [null, null, '八'],
];

/** 勘所の読み（スクリーンリーダー用） */
export const POSITION_READINGS: Readonly<Record<string, string>> = {
  合: 'あい',
  四: 'し',
  工: 'こう',
  乙: 'おつ',
  上: 'じょう',
  五: 'ご',
  老: 'ろう',
  中: 'ちゅう',
  六: 'ろく',
  下老: 'げろう',
  尺: 'しゃく',
  七: 'しち',
  八: 'はち',
};

type Row = readonly [NoteId | null, NoteId | null, NoteId | null];

export interface Tuning {
  readonly id: TuningId;
  readonly name: string;
  readonly reading: string;
  readonly description: string;
  /** POSITIONS と同じ形（5 段 × 3 弦） */
  readonly grid: readonly [Row, Row, Row, Row, Row];
}

export const TUNING_IDS = ['hon', 'niage', 'sansage'] as const;
export type TuningId = (typeof TUNING_IDS)[number];

export const TUNINGS: Readonly<Record<TuningId, Tuning>> = {
  hon: {
    id: 'hon',
    name: '本調子',
    reading: 'ほんちょうし',
    description: '基本の調弦。男弦・中弦・女弦をド・ファ・ドに合わせます。',
    grid: [
      ['c1', 'f1', 'c2'],
      ['d1', 'g1', 'd2'],
      ['e1', 'a1', 'e2'],
      ['f1', 'bf', 'f2'],
      [null, null, 'g2'],
    ],
  },
  niage: {
    id: 'niage',
    name: '二揚調子',
    reading: 'にあげちょうし',
    description: '中弦を本調子より全音上げた調弦（ド・ソ・ド）。',
    grid: [
      ['c1', 'g1', 'c2'],
      ['d1', 'a1', 'd2'],
      ['e1', 'b', 'e2'],
      ['f1', 'c2', 'f2'],
      [null, null, 'g2'],
    ],
  },
  sansage: {
    id: 'sansage',
    name: '三下調子',
    reading: 'さんさげちょうし',
    description: '女弦を本調子より全音下げた調弦（ド・ファ・シ♭）。',
    grid: [
      ['c1', 'f1', 'bf'],
      ['d1', 'g1', 'c2'],
      ['e1', 'a1', 'd2'],
      ['f1', 'bf', 'ef'],
      [null, null, 'f2'],
    ],
  },
};

export const DEFAULT_TUNING: TuningId = 'hon';

export function isTuningId(value: unknown): value is TuningId {
  return typeof value === 'string' && (TUNING_IDS as readonly string[]).includes(value);
}

export interface Cell {
  readonly row: number;
  readonly string: number;
  /** 盤面上の通し番号（左上から右へ 0, 1, 2, …） */
  readonly index: number;
  readonly label: string;
}

/** 勘所のあるマスの一覧（盤面の順） */
export const CELLS: readonly Cell[] = POSITIONS.flatMap((row, r) =>
  row.flatMap((label, s) =>
    label === null ? [] : [{ row: r, string: s, index: r * 3 + s, label }],
  ),
);

export function noteAt(tuning: TuningId, row: number, string: number): NoteId | null {
  return TUNINGS[tuning].grid[row]?.[string] ?? null;
}
