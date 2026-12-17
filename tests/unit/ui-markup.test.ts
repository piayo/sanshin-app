// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import {
  CELLS,
  NOTE_NAMES,
  POSITION_READINGS,
  POSITIONS,
  STRINGS,
  TUNING_IDS,
  TUNINGS,
  noteAt,
} from '../../src/app/music/tunings.ts';
import { keyFor } from '../../src/app/ui/keyboard.ts';
import {
  fretAriaLabel,
  renderFrets,
  renderIntoTemplate,
  renderTuningHelp,
  renderTuningOptions,
} from '../../src/app/ui/markup.ts';
import { readIndexHtml } from './helpers/dom.ts';

/** 文字列の HTML を DOM にして返す */
function parse(html: string): HTMLTemplateElement['content'] {
  const template = document.createElement('template');
  template.innerHTML = html;
  return template.content;
}

const MARKERS = ['<!--app:frets-->', '<!--app:tunings-->', '<!--app:tuning-help-->'] as const;
/** aria-label 属性を取り除く */
function stripAriaLabel(html: string): string {
  return html.replace(/ aria-label="[^"]*"/g, '');
}

const TEMPLATE = `<select>${MARKERS[1]}</select><div>${MARKERS[0]}</div><dl>${MARKERS[2]}</dl>`;

describe('fretAriaLabel', () => {
  it('勘所（読み） 弦 音名 の順に並べる', () => {
    expect(fretAriaLabel('合', 0, 'hon', 0)).toBe('合（あい） 男弦 ド');
    expect(fretAriaLabel('四', 1, 'hon', 0)).toBe('四（し） 中弦 ファ');
    expect(fretAriaLabel('八', 2, 'hon', 4)).toBe('八（はち） 女弦 高いソ');
  });

  it('調子によって音名が変わる', () => {
    expect(fretAriaLabel('四', 1, 'niage', 0)).toBe('四（し） 中弦 ソ');
    expect(fretAriaLabel('工', 2, 'sansage', 0)).toBe('工（こう） 女弦 シ♭');
  });

  it('すべての勘所・調子で読み・弦・音名を含む', () => {
    for (const id of TUNING_IDS) {
      for (const cell of CELLS) {
        const note = noteAt(id, cell.row, cell.string);
        expect(note).not.toBeNull();
        const label = fretAriaLabel(cell.label, cell.string, id, cell.row);
        expect(label).toBe(
          `${cell.label}（${POSITION_READINGS[cell.label]}） ${STRINGS[cell.string]?.name} ${note ? NOTE_NAMES[note] : ''}`,
        );
      }
    }
  });

  it('読みのない勘所名はそのまま使う', () => {
    expect(fretAriaLabel('X', 0, 'hon', 0)).toBe('X 男弦 ド');
  });

  it('音のないマスでは音名を付けない', () => {
    expect(fretAriaLabel('X', 0, 'hon', 4)).toBe('X 男弦');
  });

  it('範囲外の弦・段では空の部分を省く（余計な空白を入れない）', () => {
    expect(fretAriaLabel('X', 3, 'hon', 9)).toBe('X');
    expect(fretAriaLabel('', 5, 'hon', 9)).toBe('');
  });
});

describe('renderFrets', () => {
  it.each(TUNING_IDS)('%s: 5 段 × 3 弦のマスを左上から順に出す', (id) => {
    const nodes = [...parse(renderFrets(id)).querySelectorAll<HTMLElement>('.fret')];
    expect(nodes).toHaveLength(POSITIONS.length * 3);
    expect(nodes.map((n) => `${n.dataset.row}:${n.dataset.string}`)).toEqual(
      POSITIONS.flatMap((row, r) => row.map((_, s) => `${r}:${s}`)),
    );
  });

  it('勘所のあるマスは押せるボタン、ないマスは読み上げない空の span', () => {
    const frag = parse(renderFrets('hon'));
    const buttons = [...frag.querySelectorAll<HTMLButtonElement>('button.fret')];
    const empties = [...frag.querySelectorAll<HTMLElement>('.fret--empty')];
    expect(buttons).toHaveLength(CELLS.length);
    expect(empties).toHaveLength(2);
    for (const el of empties) {
      expect(el.tagName).toBe('SPAN');
      expect(el.getAttribute('aria-hidden')).toBe('true');
      expect(el.textContent).toBe('');
      expect(el.dataset.row).toBe('4');
    }
    for (const button of buttons) {
      expect(button.type).toBe('button');
      expect(button.disabled).toBe(false);
    }
  });

  it.each(TUNING_IDS)('%s: ボタンに勘所名・読み上げ名・キー割り当てを付ける', (id) => {
    const frag = parse(renderFrets(id));
    for (const cell of CELLS) {
      const button = frag.querySelector<HTMLButtonElement>(
        `button.fret[data-row="${cell.row}"][data-string="${cell.string}"]`,
      );
      expect(button).not.toBeNull();
      expect(button?.getAttribute('aria-label')).toBe(
        fretAriaLabel(cell.label, cell.string, id, cell.row),
      );
      const label = button?.querySelector('.fret__label');
      expect(label?.textContent).toBe(cell.label);
      expect(label?.getAttribute('aria-hidden')).toBe('true');
      const key = keyFor(cell.row, cell.string);
      expect(key).not.toBeNull();
      expect(button?.getAttribute('aria-keyshortcuts')).toBe(key);
      const kbd = button?.querySelector('kbd.fret__key');
      expect(kbd?.textContent).toBe(key);
      expect(kbd?.getAttribute('aria-hidden')).toBe('true');
    }
  });

  it('調子が違えば読み上げ名だけが変わる', () => {
    const hon = renderFrets('hon');
    const niage = renderFrets('niage');
    expect(hon).not.toBe(niage);
    expect(stripAriaLabel(hon)).toBe(stripAriaLabel(niage));
  });
});

describe('renderTuningOptions', () => {
  it.each(TUNING_IDS)('%s を選んだ状態で全調子の option を出す', (selected) => {
    const options = [
      ...parse(`<select>${renderTuningOptions(selected)}</select>`).querySelectorAll('option'),
    ];
    expect(options.map((o) => o.value)).toEqual([...TUNING_IDS]);
    expect(options.map((o) => o.textContent)).toEqual(TUNING_IDS.map((id) => TUNINGS[id].name));
    expect(options.filter((o) => o.hasAttribute('selected')).map((o) => o.value)).toEqual([
      selected,
    ]);
  });
});

describe('renderTuningHelp', () => {
  it('調子ごとに 名前（読み） と説明の dt / dd を出す', () => {
    const frag = parse(`<dl>${renderTuningHelp()}</dl>`);
    const dts = [...frag.querySelectorAll('dt')].map((el) => el.textContent);
    const dds = [...frag.querySelectorAll('dd')].map((el) => el.textContent);
    expect(dts).toEqual(TUNING_IDS.map((id) => `${TUNINGS[id].name}（${TUNINGS[id].reading}）`));
    expect(dds).toEqual(TUNING_IDS.map((id) => TUNINGS[id].description));
  });
});

describe('renderIntoTemplate', () => {
  it('3 つのマーカーをそれぞれの HTML に置き換える', () => {
    const out = renderIntoTemplate(TEMPLATE, 'niage');
    expect(out).toBe(
      `<select>${renderTuningOptions('niage')}</select>` +
        `<div>${renderFrets('niage')}</div>` +
        `<dl>${renderTuningHelp()}</dl>`,
    );
    for (const marker of MARKERS) expect(out).not.toContain(marker);
  });

  it.each(MARKERS)('%s がなければ例外にする', (marker) => {
    expect(() => renderIntoTemplate(TEMPLATE.replace(marker, ''), 'hon')).toThrow(
      `index.html に ${marker} がありません`,
    );
  });

  it('テンプレート中の $ などの特殊文字はそのまま残す', () => {
    const template = `<p>$& $1 $$ $\`</p>${TEMPLATE}`;
    expect(renderIntoTemplate(template, 'hon').startsWith('<p>$& $1 $$ $`</p>')).toBe(true);
  });

  it('マーカーが重複していても最初の 1 つだけを置き換える', () => {
    const out = renderIntoTemplate(`${TEMPLATE}${MARKERS[0]}`, 'hon');
    expect(out.endsWith(MARKERS[0])).toBe(true);
    expect(out.split(MARKERS[0])).toHaveLength(2);
  });

  it('本物の index.html にはすべてのマーカーがあり、埋めると盤面と調子の選択肢ができる', () => {
    const html = readIndexHtml();
    for (const marker of MARKERS) expect(html.split(marker)).toHaveLength(2);
    const out = renderIntoTemplate(html, 'sansage');
    for (const marker of MARKERS) expect(out).not.toContain(marker);

    // happy-dom は <link rel="preload"> を実際に取りに行こうとするため外してから読む
    const doc = new DOMParser().parseFromString(out.replace(/<link\b[^>]*>/g, ''), 'text/html');
    expect(doc.querySelectorAll('[data-app] .board button.fret')).toHaveLength(CELLS.length);
    const select = doc.querySelector<HTMLSelectElement>('[data-tuning-select]');
    expect(select?.querySelectorAll('option')).toHaveLength(TUNING_IDS.length);
    expect(select?.querySelector('option[selected]')?.getAttribute('value')).toBe('sansage');
    expect(doc.querySelectorAll('[data-help] .help__tunings dt')).toHaveLength(TUNING_IDS.length);
  });
});

describe('index.html の構造（アクセシビリティ・読み込み）', () => {
  // happy-dom は <link rel="preload"> を実際に取りに行こうとするため外してから読む
  const doc = new DOMParser().parseFromString(
    renderIntoTemplate(readIndexHtml(), 'hon').replace(/<link\b[^>]*>/g, ''),
    'text/html',
  );

  function one(selector: string): Element {
    const found = doc.querySelectorAll(selector);
    if (found.length !== 1)
      throw new Error(`${selector} が ${found.length} 個あります（1 個のはず）`);
    const [el] = found;
    if (!el) throw new Error(`要素が見つかりません: ${selector}`);
    return el;
  }

  it('状態の読み上げ用の領域（role="status"）は常に表示され、見た目の状態表示の外にある', () => {
    const live = one('[data-status-live]');
    expect(live.getAttribute('role')).toBe('status');
    expect(live.hasAttribute('hidden')).toBe(false);
    expect(live.closest('[hidden]')).toBeNull();
    expect(live.classList.contains('visually-hidden')).toBe(true);
    expect(one('[data-status]').contains(live)).toBe(false);
  });

  it('見た目の状態の文言は読み上げない（aria-hidden。読み上げは専用の領域が担う）', () => {
    const text = one('[data-status-text]');
    expect(text.getAttribute('aria-hidden')).toBe('true');
    expect(one('[data-status]').contains(text)).toBe(true);
  });

  it('「?」ボタンには title と読み上げ用の名前がある', () => {
    const button = one('[data-help-open]');
    expect(button.getAttribute('title')).toBe('遊び方');
    expect(button.querySelector('.visually-hidden')?.textContent).toBe('遊び方');
    expect(button.getAttribute('aria-haspopup')).toBe('dialog');
    expect(button.getAttribute('aria-controls')).toBe(one('[data-help]').id);
  });

  it('遊び方ダイアログを開くと見出しにフォーカスする（tabindex="-1" と autofocus）', () => {
    const dialog = one('[data-help]');
    const heading = one('[data-help] h2');
    expect(heading.getAttribute('tabindex')).toBe('-1');
    expect(heading.hasAttribute('autofocus')).toBe(true);
    expect(dialog.getAttribute('aria-labelledby')).toBe(heading.id);
    // autofocus はダイアログの中で 1 つだけ
    expect(dialog.querySelectorAll('[autofocus]')).toHaveLength(1);
  });

  it('通知（トースト）の領域は role="status" の polite な読み上げ領域', () => {
    const toasts = one('[data-toasts]');
    expect(toasts.getAttribute('role')).toBe('status');
    expect(toasts.getAttribute('aria-live')).toBe('polite');
  });

  it('新しいタブで開くリンクは、そのことを読み上げ用の文言で伝え、opener を渡さない', () => {
    const links = [...doc.querySelectorAll('a[target="_blank"]')];
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(link.querySelector('.visually-hidden')?.textContent).toBe('（新しいタブで開きます）');
      expect(link.getAttribute('rel')?.split(/\s+/)).toContain('noopener');
    }
  });

  it('音源の preload は使わない（WebKit は preload の結果を fetch() で再利用せず、二重に取得するため）', () => {
    const html = readIndexHtml();
    expect(html).not.toMatch(/\.mp3/);
    expect(html).not.toMatch(/as="(audio|fetch)"/);
  });

  it('JSON-LD などの head の中身はマーカーで、ビルド時に入れる', () => {
    const html = readIndexHtml();
    expect(html.split('<!--app:head-->')).toHaveLength(2);
    expect(html).not.toMatch(/<title>/);
    expect(html).not.toMatch(/<meta name="description"/);
  });
});
