/**
 * 演奏画面の HTML を組み立てる純粋関数。
 *
 * ビルド時（Vite プラグイン）に index.html へ埋め込むため、DOM API を使わず文字列で返す。
 * JS の実行前から盤面が見え（初回表示の高速化・レイアウトのずれ防止）、
 * 検索エンジンにも内容が伝わる。動きは controller.ts が後から付ける。
 */
import { escapeHtml } from '../../shared/html.ts';
import {
  NOTE_NAMES,
  POSITION_READINGS,
  POSITIONS,
  STRINGS,
  TUNING_IDS,
  TUNINGS,
  type TuningId,
  noteAt,
} from '../music/tunings.ts';
import { keyFor } from './keyboard.ts';

/** ボタンの読み上げ名。例: 「合（あい） 男弦 ド」 */
export function fretAriaLabel(
  label: string,
  string: number,
  tuning: TuningId,
  row: number,
): string {
  const reading = POSITION_READINGS[label];
  const note = noteAt(tuning, row, string);
  const parts = [reading ? `${label}（${reading}）` : label, STRINGS[string]?.name ?? ''];
  if (note) parts.push(NOTE_NAMES[note]);
  return parts.filter(Boolean).join(' ');
}

export function renderFrets(tuning: TuningId): string {
  return POSITIONS.flatMap((row, r) =>
    row.map((label, s) => {
      const pos = `data-row="${r}" data-string="${s}"`;
      if (label === null) {
        return `<span class="fret fret--empty" ${pos} aria-hidden="true"></span>`;
      }
      const key = keyFor(r, s);
      const keyAttr = key ? ` aria-keyshortcuts="${escapeHtml(key)}"` : '';
      const kbd = key ? `<kbd class="fret__key" aria-hidden="true">${escapeHtml(key)}</kbd>` : '';
      return (
        `<button type="button" class="fret" ${pos}` +
        ` aria-label="${escapeHtml(fretAriaLabel(label, s, tuning, r))}"${keyAttr}>` +
        `<span class="fret__label" aria-hidden="true">${escapeHtml(label)}</span>${kbd}</button>`
      );
    }),
  ).join('');
}

export function renderTuningOptions(selected: TuningId): string {
  return TUNING_IDS.map((id) => {
    const t = TUNINGS[id];
    const sel = id === selected ? ' selected' : '';
    return `<option value="${id}"${sel}>${escapeHtml(t.name)}</option>`;
  }).join('');
}

/** index.html の `<!--app:frets-->` などを置き換える */
export function renderIntoTemplate(html: string, tuning: TuningId): string {
  const replacements: Record<string, string> = {
    '<!--app:frets-->': renderFrets(tuning),
    '<!--app:tunings-->': renderTuningOptions(tuning),
    '<!--app:tuning-help-->': renderTuningHelp(),
  };
  let out = html;
  for (const [marker, value] of Object.entries(replacements)) {
    if (!out.includes(marker)) throw new Error(`index.html に ${marker} がありません`);
    out = out.replace(marker, () => value);
  }
  return out;
}

/** 遊び方ダイアログに載せる調子の説明 */
export function renderTuningHelp(): string {
  return TUNING_IDS.map((id) => {
    const t = TUNINGS[id];
    return `<dt>${escapeHtml(t.name)}（${escapeHtml(t.reading)}）</dt><dd>${escapeHtml(t.description)}</dd>`;
  }).join('');
}
