/**
 * UI テスト用の DOM ヘルパー。
 *
 * 本物の index.html から本文を取り出し、ビルド時と同じく renderIntoTemplate() で
 * `<!--app:...-->` を埋めてから document に流し込む。テスト用に別のマークアップを
 * 書かないので、index.html と controller.ts のずれもここで検出できる。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { vi } from 'vitest';
import type { EngineState } from '../../../src/app/audio/engine.ts';
import type { NoteId, TuningId } from '../../../src/app/music/tunings.ts';
import type { Player } from '../../../src/app/ui/controller.ts';
import { renderIntoTemplate } from '../../../src/app/ui/markup.ts';

// happy-dom 環境では URL が置き換わり file: を扱えないため、パスで組み立てる
export const INDEX_HTML_PATH = resolve(import.meta.dirname, '../../../index.html');

export function readIndexHtml(): string {
  return readFileSync(INDEX_HTML_PATH, 'utf8');
}

/** index.html の <body> の中身を、マーカーを埋めた状態で返す（<script> は除く） */
export function renderBody(tuning: TuningId = 'hon'): string {
  const html = readIndexHtml()
    .replace('<!--app:head-->', '')
    .replace('<!--app:version-->', '0.0.0-test');
  const body = /<body[^>]*>([\s\S]*)<\/body>/.exec(html)?.[1];
  if (body === undefined) throw new Error('index.html に <body> がありません');
  return renderIntoTemplate(body, tuning).replace(/<script\b[\s\S]*?<\/script>/g, '');
}

/** document.body を index.html の本文で置き換え、[data-app] の要素を返す */
export function mountAppDom(tuning: TuningId = 'hon'): HTMLElement {
  document.body.innerHTML = renderBody(tuning);
  return query<HTMLElement>(document, '[data-app]');
}

/** 見つからなければ例外にする querySelector */
export function query<T extends Element>(root: ParentNode, selector: string): T {
  const el = root.querySelector<T>(selector);
  if (!el) throw new Error(`要素が見つかりません: ${selector}`);
  return el;
}

/** 盤面の (段, 弦) のボタン */
export function fret(root: ParentNode, row: number, string: number): HTMLButtonElement {
  return query<HTMLButtonElement>(root, `button.fret[data-row="${row}"][data-string="${string}"]`);
}

export function view(): Window {
  const win = document.defaultView;
  if (!win) throw new Error('document.defaultView がありません');
  return win;
}

export interface PointerInit {
  readonly pointerId?: number;
  readonly pointerType?: string;
  readonly button?: number;
}

export function pointer(type: string, init: PointerInit = {}): PointerEvent {
  return new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    pointerId: init.pointerId ?? 1,
    pointerType: init.pointerType ?? 'touch',
    button: init.button ?? 0,
  });
}

export function keydown(code: string, init: KeyboardEventInit = {}): KeyboardEvent {
  return new KeyboardEvent('keydown', { bubbles: true, cancelable: true, code, ...init });
}

/** 音声エンジンの代わり。state と subscribe をテストから操作できる */
export class FakePlayer implements Player {
  state: EngineState;
  readonly listeners = new Set<(state: EngineState) => void>();
  readonly play = vi.fn<(note: NoteId, voice: number) => boolean>(() => true);
  readonly unlock = vi.fn<() => void>();
  readonly stopAll = vi.fn<() => void>();
  readonly load = vi.fn<() => Promise<void>>(() => Promise.resolve());
  readonly unsubscribe = vi.fn<() => void>();
  readonly subscribe = vi.fn<(listener: (state: EngineState) => void) => () => void>((listener) => {
    this.listeners.add(listener);
    return () => {
      this.unsubscribe();
      this.listeners.delete(listener);
    };
  });

  constructor(state: EngineState = 'idle') {
    this.state = state;
  }

  /** 状態を変えて購読者に知らせる */
  emit(state: EngineState): void {
    this.state = state;
    for (const listener of this.listeners) listener(state);
  }
}
