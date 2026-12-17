/**
 * 演奏画面の操作（タッチ・マウス・キーボード・調子の切り替え）を音声エンジンにつなぐ。
 *
 * 発音は click ではなく pointerdown で行う（click は指を離した後に発火するため遅れる）。
 * ただしキーボード（Enter / Space）やスクリーンリーダーの操作は click しか発火しないので、
 * 「直前に pointer で弾いていない click」でも鳴らす。
 */
import type { EngineState } from '../audio/engine.ts';
import { type NoteId, type TuningId, isTuningId, noteAt, POSITIONS } from '../music/tunings.ts';
import { cellFromKeyEvent } from './keyboard.ts';
import { fretAriaLabel } from './markup.ts';

export interface Player {
  readonly state: EngineState;
  play(note: NoteId, voice: number): boolean;
  unlock(): void;
  stopAll(): void;
  subscribe(listener: (state: EngineState) => void): () => void;
  load(): Promise<void>;
}

export interface ControllerOptions {
  readonly initialTuning: TuningId;
  readonly onTuningChange?: (tuning: TuningId) => void;
  /** 押したときの強調表示の長さ（ミリ秒）。キーボード・click の場合に使う */
  readonly flashMs?: number;
  /** pointerup の直後に来る click を無視する時間（ミリ秒） */
  readonly clickSuppressMs?: number;
}

export interface Controller {
  readonly tuning: TuningId;
  setTuning(tuning: TuningId): void;
  destroy(): void;
}

const STATUS_TEXT: Record<EngineState, string> = {
  idle: '',
  loading: '音を準備しています…',
  ready: '',
  error: '音を読み込めませんでした。',
};

function required<T extends Element>(root: ParentNode, selector: string): T {
  const el = root.querySelector<T>(selector);
  if (!el) throw new Error(`要素が見つかりません: ${selector}`);
  return el;
}

function cellOf(el: Element): { row: number; string: number } | null {
  const row = Number((el as HTMLElement).dataset.row);
  const string = Number((el as HTMLElement).dataset.string);
  return Number.isInteger(row) && Number.isInteger(string) ? { row, string } : null;
}

export function mountController(
  root: HTMLElement,
  player: Player,
  options: ControllerOptions,
): Controller {
  const doc = root.ownerDocument;
  const view = doc.defaultView;
  const flashMs = options.flashMs ?? 140;
  const clickSuppressMs = options.clickSuppressMs ?? 600;

  const select = required<HTMLSelectElement>(root, '[data-tuning-select]');
  const status = required<HTMLElement>(root, '[data-status]');
  const statusText = required<HTMLElement>(root, '[data-status-text]');
  const statusLive = required<HTMLElement>(root, '[data-status-live]');
  const retry = required<HTMLButtonElement>(root, '[data-retry]');
  const frets = [...root.querySelectorAll<HTMLButtonElement>('button.fret')];

  let tuning: TuningId = options.initialTuning;
  /** 押している指・マウスの pointerId → ボタン */
  const pressed = new Map<number, HTMLButtonElement>();
  /** ボタン → 最後に pointer を離した時刻 */
  const releasedAt = new WeakMap<HTMLButtonElement, number>();
  const flashTimers = new WeakMap<HTMLButtonElement, number>();
  const ac = new AbortController();
  const { signal } = ac;
  const now = (): number => view?.performance.now() ?? Date.now();

  function fretAt(row: number, string: number): HTMLButtonElement | undefined {
    return frets.find((b) => cellOf(b)?.row === row && cellOf(b)?.string === string);
  }

  function strike(button: HTMLButtonElement): boolean {
    const cell = cellOf(button);
    if (!cell || button.disabled) return false;
    const note = noteAt(tuning, cell.row, cell.string);
    if (!note) return false;
    player.unlock();
    return player.play(note, cell.string);
  }

  function flash(button: HTMLButtonElement): void {
    button.classList.add('is-active');
    const prev = flashTimers.get(button);
    if (prev !== undefined) view?.clearTimeout(prev);
    flashTimers.set(
      button,
      view?.setTimeout(() => {
        if (![...pressed.values()].includes(button)) button.classList.remove('is-active');
      }, flashMs) ?? 0,
    );
  }

  function release(pointerId: number): void {
    const button = pressed.get(pointerId);
    if (!button) return;
    pressed.delete(pointerId);
    releasedAt.set(button, now());
    if (![...pressed.values()].includes(button)) button.classList.remove('is-active');
  }

  function releaseAll(): void {
    // release() は Map から消すが、反復中の削除は安全（削除済みの要素は飛ばされる）
    for (const pointerId of pressed.keys()) release(pointerId);
  }

  function applyTuning(next: TuningId): void {
    tuning = next;
    select.value = next;
    root.dataset.tuning = next;
    for (const button of frets) {
      const cell = cellOf(button);
      if (!cell) continue;
      const label = POSITIONS[cell.row]?.[cell.string] ?? '';
      const note = noteAt(next, cell.row, cell.string);
      button.disabled = note === null;
      button.setAttribute('aria-label', fretAriaLabel(label, cell.string, next, cell.row));
    }
  }

  function renderState(state: EngineState): void {
    root.dataset.audio = state;
    statusText.textContent = STATUS_TEXT[state];
    // 読み上げ用の領域は常に表示しておき、文言だけを変える（隠れていた領域は読み上げられないことがある）
    statusLive.textContent = STATUS_TEXT[state];
    status.hidden = state === 'ready' || state === 'idle';
    retry.hidden = state !== 'error';
  }

  // --- イベント ---
  // AudioContext の再開は「利用者の操作」の中でしかできない。タッチの pointerdown は操作とみなさない
  // ブラウザ（仕様上、タッチの活性化は pointerup / touchend）があるため、これらでも再開を試みる。
  for (const type of ['pointerup', 'touchend', 'click', 'keydown'] as const) {
    doc.addEventListener(type, () => player.unlock(), { signal, capture: true, passive: true });
  }
  root.addEventListener(
    'pointerdown',
    (event) => {
      const button = (event.target as Element | null)?.closest<HTMLButtonElement>('button.fret');
      if (!button || !root.contains(button)) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      // タッチでの長押しメニュー・ダブルタップ拡大・テキスト選択を防ぐ
      event.preventDefault();
      pressed.set(event.pointerId, button);
      button.classList.add('is-active');
      strike(button);
    },
    { signal },
  );
  for (const type of ['pointerup', 'pointercancel'] as const) {
    view?.addEventListener(type, (event) => release(event.pointerId), { signal });
  }
  // ウィンドウを離れると pointerup が届かないことがあるので、押下状態を解除する
  view?.addEventListener('blur', releaseAll, { signal });
  root.addEventListener(
    'click',
    (event) => {
      const button = (event.target as Element | null)?.closest<HTMLButtonElement>('button.fret');
      if (!button || !root.contains(button)) return;
      // detail が 0 の click はキーボード（Enter / Space）や支援技術による操作なので、必ず鳴らす。
      // それ以外は pointerdown で鳴らし済みのことが多いので、直後の click は無視する
      if (event.detail !== 0) {
        const isPressed = [...pressed.values()].includes(button);
        const last = releasedAt.get(button);
        if (isPressed || (last !== undefined && now() - last < clickSuppressMs)) return;
      }
      if (strike(button)) flash(button);
    },
    { signal },
  );
  root.addEventListener(
    'contextmenu',
    (event) => {
      if ((event.target as Element | null)?.closest('button.fret')) event.preventDefault();
    },
    { signal },
  );
  doc.addEventListener(
    'keydown',
    (event) => {
      if (doc.querySelector('dialog[open]')) return;
      // フォーカスしたボタンで Enter を押し続けたときの連打を防ぐ（文字キーはリピートを無視している）
      if (
        event.repeat &&
        (event.key === 'Enter' || event.key === ' ') &&
        (event.target as Element | null)?.closest?.('button.fret')
      ) {
        event.preventDefault();
        return;
      }
      const cell = cellFromKeyEvent(event);
      if (!cell) return;
      const button = fretAt(cell.row, cell.string);
      if (!button) return;
      event.preventDefault();
      if (strike(button)) flash(button);
    },
    { signal },
  );
  select.addEventListener(
    'change',
    () => {
      const value = select.value;
      if (!isTuningId(value) || value === tuning) return;
      applyTuning(value);
      options.onTuningChange?.(value);
    },
    { signal },
  );
  retry.addEventListener(
    'click',
    () => {
      player.load().catch(() => {
        // 状態は subscribe 経由で表示に反映される
      });
    },
    { signal },
  );
  // 画面を離れたら鳴っている音を止める（バックグラウンドで鳴り続けないように）
  doc.addEventListener(
    'visibilitychange',
    () => {
      if (doc.visibilityState !== 'hidden') return;
      player.stopAll();
      // 隠れている間の pointerup は届かないことがあるので、押下状態を解除しておく
      releaseAll();
    },
    { signal },
  );

  const unsubscribe = player.subscribe(renderState);
  applyTuning(tuning);
  renderState(player.state);

  return {
    get tuning() {
      return tuning;
    },
    setTuning(next) {
      applyTuning(next);
    },
    destroy() {
      ac.abort();
      unsubscribe();
    },
  };
}
