// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EngineState } from '../../src/app/audio/engine.ts';
import { CELLS, TUNING_IDS, type TuningId, noteAt } from '../../src/app/music/tunings.ts';
import {
  type Controller,
  type ControllerOptions,
  mountController,
} from '../../src/app/ui/controller.ts';
import { KEY_MAP } from '../../src/app/ui/keyboard.ts';
import { fretAriaLabel } from '../../src/app/ui/markup.ts';
import { FakePlayer, fret, keydown, mountAppDom, pointer, query, view } from './helpers/dom.ts';

let root: HTMLElement;
let player: FakePlayer;
let controller: Controller | undefined;

function mount(options: Partial<ControllerOptions> = {}, state: EngineState = 'ready'): Controller {
  player = new FakePlayer(state);
  controller = mountController(root, player, { initialTuning: 'hon', ...options });
  return controller;
}

function select(): HTMLSelectElement {
  return query<HTMLSelectElement>(root, '[data-tuning-select]');
}

function changeTuning(value: string): void {
  select().value = value;
  select().dispatchEvent(new Event('change', { bubbles: true }));
}

/** 現在時刻（performance.now）を操作できるようにする */
function mockNow(start = 10_000): { set(value: number): void; advance(ms: number): void } {
  let current = start;
  vi.spyOn(view().performance, 'now').mockImplementation(() => current);
  return {
    set(value) {
      current = value;
    },
    advance(ms) {
      current += ms;
    },
  };
}

/**
 * マウス・タッチによる click（detail は押した回数で 1 以上）。
 * HTMLElement.click() やキーボード（Enter / Space）・支援技術の click は detail が 0
 */
function pointerClick(target: Element, detail = 1): MouseEvent {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, detail });
  target.dispatchEvent(event);
  return event;
}

/** キーボード・支援技術による click（detail = 0） */
function keyboardClick(target: Element): MouseEvent {
  return pointerClick(target, 0);
}

/** 状態表示（data-audio・文言・読み上げ用の文言・hidden）をまとめて読む */
function statusOf(): {
  audio: string | undefined;
  text: string | null;
  live: string | null;
  status: unknown;
  retry: unknown;
} {
  return {
    audio: root.dataset.audio,
    text: query(root, '[data-status-text]').textContent,
    live: query(root, '[data-status-live]').textContent,
    // lib.dom では hidden が boolean | 'until-found' なので unknown で比べる
    status: query<HTMLElement>(root, '[data-status]').hidden,
    retry: query<HTMLElement>(root, '[data-retry]').hidden,
  };
}

/** document.visibilityState を差し替えて visibilitychange を送る */
function setVisibility(state: DocumentVisibilityState): void {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  root = mountAppDom('hon');
});

afterEach(() => {
  // document への keydown などのリスナーが次のテストに残らないようにする
  controller?.destroy();
  controller = undefined;
  Reflect.deleteProperty(document, 'visibilityState');
  vi.useRealTimers();
});

describe('前提（happy-dom）', () => {
  it('PointerEvent の pointerId・pointerType・button を扱える', () => {
    const event = pointer('pointerdown', { pointerId: 7, pointerType: 'mouse', button: 2 });
    expect(event).toBeInstanceOf(PointerEvent);
    expect(event.pointerId).toBe(7);
    expect(event.pointerType).toBe('mouse');
    expect(event.button).toBe(2);
    expect(event.bubbles).toBe(true);
  });

  it('index.html から作った盤面に 13 個の勘所ボタンがある', () => {
    expect(root.querySelectorAll('button.fret')).toHaveLength(CELLS.length);
  });
});

describe('マウント', () => {
  it('必要な要素がなければ例外にする', () => {
    select().remove();
    expect(() => mount()).toThrow('要素が見つかりません: [data-tuning-select]');
  });

  it.each(['[data-status]', '[data-status-text]', '[data-status-live]', '[data-retry]'])(
    '%s がなければ例外にする',
    (selector) => {
      query(root, selector).remove();
      expect(() => mountController(root, new FakePlayer(), { initialTuning: 'hon' })).toThrow(
        selector,
      );
    },
  );

  it.each(TUNING_IDS)('initialTuning（%s）を選択欄・data-tuning・読み上げ名に反映する', (id) => {
    const c = mount({ initialTuning: id });
    expect(c.tuning).toBe(id);
    expect(select().value).toBe(id);
    expect(root.dataset.tuning).toBe(id);
    for (const cell of CELLS) {
      const button = fret(root, cell.row, cell.string);
      expect(button.getAttribute('aria-label')).toBe(
        fretAriaLabel(cell.label, cell.string, id, cell.row),
      );
      expect(button.disabled).toBe(false);
    }
  });

  it('マウント時に音声エンジンを購読し、現在の状態を表示する', () => {
    mount({}, 'loading');
    expect(player.subscribe).toHaveBeenCalledTimes(1);
    expect(root.dataset.audio).toBe('loading');
    expect(query(root, '[data-status-text]').textContent).toBe('音を準備しています…');
  });

  it('マウントしただけでは音を鳴らさない', () => {
    mount();
    expect(player.play).not.toHaveBeenCalled();
    expect(player.unlock).not.toHaveBeenCalled();
  });
});

describe('pointer で弾く', () => {
  it('pointerdown で現在の調子の音を、弦番号を voice にして鳴らす', () => {
    mount();
    for (const cell of CELLS) {
      player.play.mockClear();
      fret(root, cell.row, cell.string).dispatchEvent(pointer('pointerdown'));
      expect(player.play).toHaveBeenCalledExactlyOnceWith(
        noteAt('hon', cell.row, cell.string),
        cell.string,
      );
      view().dispatchEvent(pointer('pointerup'));
    }
  });

  it('鳴らす前に unlock（AudioContext の再開）を呼ぶ', () => {
    mount();
    fret(root, 0, 0).dispatchEvent(pointer('pointerdown'));
    // pointerdown は document の capture では unlock しない（strike の中の 1 回だけ）
    expect(player.unlock).toHaveBeenCalledTimes(1);
    const [unlockOrder] = player.unlock.mock.invocationCallOrder;
    const [playOrder] = player.play.mock.invocationCallOrder;
    expect(unlockOrder).toBeLessThan(playOrder ?? 0);
  });

  it('pointerdown で is-active を付け、既定の動作（長押しメニューなど）を止める', () => {
    mount();
    const button = fret(root, 1, 1);
    const event = pointer('pointerdown');
    button.dispatchEvent(event);
    expect(button.classList.contains('is-active')).toBe(true);
    expect(event.defaultPrevented).toBe(true);
  });

  it('ボタン内の文字（子要素）を押しても弾ける', () => {
    mount();
    const label = query<HTMLElement>(fret(root, 2, 2), '.fret__label');
    label.dispatchEvent(pointer('pointerdown'));
    expect(player.play).toHaveBeenCalledWith('e2', 2);
    expect(fret(root, 2, 2).classList.contains('is-active')).toBe(true);
  });

  it.each(['pointerup', 'pointercancel'])('%s で is-active を外す', (type) => {
    mount();
    const button = fret(root, 0, 1);
    button.dispatchEvent(pointer('pointerdown', { pointerId: 3 }));
    view().dispatchEvent(pointer(type, { pointerId: 3 }));
    expect(button.classList.contains('is-active')).toBe(false);
  });

  it('ボタンの上で離しても（バブリングで window に届いて）is-active を外す', () => {
    mount();
    const button = fret(root, 0, 1);
    button.dispatchEvent(pointer('pointerdown', { pointerId: 3 }));
    button.dispatchEvent(pointer('pointerup', { pointerId: 3 }));
    expect(button.classList.contains('is-active')).toBe(false);
  });

  it('別の pointerId の pointerup では外さない', () => {
    mount();
    const button = fret(root, 0, 1);
    button.dispatchEvent(pointer('pointerdown', { pointerId: 3 }));
    view().dispatchEvent(pointer('pointerup', { pointerId: 4 }));
    expect(button.classList.contains('is-active')).toBe(true);
  });

  it('同じボタンを 2 本の指で押したら、両方離すまで is-active を保つ', () => {
    mount();
    const button = fret(root, 0, 0);
    button.dispatchEvent(pointer('pointerdown', { pointerId: 1 }));
    button.dispatchEvent(pointer('pointerdown', { pointerId: 2 }));
    expect(player.play).toHaveBeenCalledTimes(2);
    view().dispatchEvent(pointer('pointerup', { pointerId: 1 }));
    expect(button.classList.contains('is-active')).toBe(true);
    view().dispatchEvent(pointer('pointerup', { pointerId: 2 }));
    expect(button.classList.contains('is-active')).toBe(false);
  });

  it('別々の弦を同時に押せる（和音）', () => {
    mount();
    fret(root, 0, 0).dispatchEvent(pointer('pointerdown', { pointerId: 1 }));
    fret(root, 0, 1).dispatchEvent(pointer('pointerdown', { pointerId: 2 }));
    fret(root, 0, 2).dispatchEvent(pointer('pointerdown', { pointerId: 3 }));
    expect(player.play.mock.calls).toEqual([
      ['c1', 0],
      ['f1', 1],
      ['c2', 2],
    ]);
    view().dispatchEvent(pointer('pointerup', { pointerId: 2 }));
    expect(fret(root, 0, 0).classList.contains('is-active')).toBe(true);
    expect(fret(root, 0, 1).classList.contains('is-active')).toBe(false);
    expect(fret(root, 0, 2).classList.contains('is-active')).toBe(true);
  });

  it.each([1, 2])('マウスの左以外のボタン（button=%i）は無視する', (button) => {
    mount();
    const target = fret(root, 0, 0);
    const event = pointer('pointerdown', { pointerType: 'mouse', button });
    target.dispatchEvent(event);
    expect(player.play).not.toHaveBeenCalled();
    expect(target.classList.contains('is-active')).toBe(false);
    expect(event.defaultPrevented).toBe(false);
  });

  it('マウスの左ボタンでは鳴らす', () => {
    mount();
    fret(root, 3, 1).dispatchEvent(pointer('pointerdown', { pointerType: 'mouse', button: 0 }));
    expect(player.play).toHaveBeenCalledWith('bf', 1);
  });

  it('ペンでも鳴らす', () => {
    mount();
    fret(root, 4, 2).dispatchEvent(pointer('pointerdown', { pointerType: 'pen' }));
    expect(player.play).toHaveBeenCalledWith('g2', 2);
  });

  it('勘所以外（空きマス・盤面の余白・選択欄）の pointerdown は無視する', () => {
    mount();
    const empty = query<HTMLElement>(root, '.fret--empty');
    const board = query<HTMLElement>(root, '.board');
    for (const target of [empty, board, select()]) {
      const event = pointer('pointerdown');
      target.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(player.play).not.toHaveBeenCalled();
  });

  it('root の外にある button.fret は無視する', () => {
    mount();
    const outside = document.createElement('button');
    outside.className = 'fret';
    outside.dataset.row = '0';
    outside.dataset.string = '0';
    document.body.append(outside);
    outside.dispatchEvent(pointer('pointerdown'));
    outside.click();
    expect(player.play).not.toHaveBeenCalled();
  });

  it('無効化されたボタンは鳴らさない', () => {
    mount();
    const button = fret(root, 0, 0);
    button.disabled = true;
    button.dispatchEvent(pointer('pointerdown'));
    expect(player.play).not.toHaveBeenCalled();
  });

  it('data-row / data-string が壊れたボタンは鳴らさない', () => {
    mount();
    const button = fret(root, 0, 0);
    button.dataset.row = 'x';
    button.dispatchEvent(pointer('pointerdown'));
    expect(player.play).not.toHaveBeenCalled();
  });

  it('勘所の上の contextmenu（長押し・右クリックのメニュー）を止める', () => {
    mount();
    const onFret = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    fret(root, 0, 0).dispatchEvent(onFret);
    expect(onFret.defaultPrevented).toBe(true);
    const elsewhere = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    query(root, '.footer').dispatchEvent(elsewhere);
    expect(elsewhere.defaultPrevented).toBe(false);
  });
});

describe('click（キーボード・スクリーンリーダー）', () => {
  it('前提: HTMLElement.click() の detail は 0（キーボード操作と同じ扱い）', () => {
    const button = fret(root, 1, 0);
    const details: number[] = [];
    button.addEventListener('click', (event) => details.push(event.detail));
    button.click();
    expect(details).toEqual([0]);
  });

  it('pointer で弾いた直後の（pointer による）click は無視する（二重に鳴らさない）', () => {
    mockNow();
    mount();
    const button = fret(root, 1, 0);
    button.dispatchEvent(pointer('pointerdown', { pointerType: 'mouse' }));
    view().dispatchEvent(pointer('pointerup', { pointerType: 'mouse' }));
    pointerClick(button);
    expect(player.play).toHaveBeenCalledTimes(1);
    expect(button.classList.contains('is-active')).toBe(false);
  });

  it('押している最中の click も無視する', () => {
    mount();
    const button = fret(root, 1, 0);
    button.dispatchEvent(pointer('pointerdown'));
    pointerClick(button);
    expect(player.play).toHaveBeenCalledTimes(1);
  });

  it('ダブルクリック（detail = 2）の 2 回目も抑止の対象', () => {
    mockNow();
    mount();
    const button = fret(root, 1, 0);
    button.dispatchEvent(pointer('pointerdown', { pointerType: 'mouse' }));
    view().dispatchEvent(pointer('pointerup', { pointerType: 'mouse' }));
    pointerClick(button, 2);
    expect(player.play).toHaveBeenCalledTimes(1);
  });

  it('detail = 0 の click（キーボード・支援技術）は、pointer で弾いた直後でも必ず鳴らす', () => {
    vi.useFakeTimers();
    mockNow();
    mount();
    const button = fret(root, 1, 0);
    button.dispatchEvent(pointer('pointerdown', { pointerType: 'mouse' }));
    view().dispatchEvent(pointer('pointerup', { pointerType: 'mouse' }));
    keyboardClick(button);
    expect(player.play.mock.calls).toEqual([
      ['d1', 0],
      ['d1', 0],
    ]);
    expect(button.classList.contains('is-active')).toBe(true);
  });

  it('detail = 0 の click は、押している最中でも鳴らす', () => {
    mount();
    const button = fret(root, 1, 0);
    button.dispatchEvent(pointer('pointerdown'));
    keyboardClick(button);
    expect(player.play).toHaveBeenCalledTimes(2);
  });

  it('離してから clickSuppressMs 経てば、click でまた鳴らす', () => {
    const clock = mockNow();
    mount({ clickSuppressMs: 300 });
    const button = fret(root, 1, 0);
    button.dispatchEvent(pointer('pointerdown'));
    view().dispatchEvent(pointer('pointerup'));
    clock.advance(299);
    pointerClick(button);
    expect(player.play).toHaveBeenCalledTimes(1);
    clock.advance(1);
    pointerClick(button);
    expect(player.play).toHaveBeenCalledTimes(2);
  });

  it('既定の抑止時間は 600ms', () => {
    const clock = mockNow();
    mount();
    const button = fret(root, 1, 0);
    button.dispatchEvent(pointer('pointerdown'));
    view().dispatchEvent(pointer('pointerup'));
    clock.advance(599);
    pointerClick(button);
    expect(player.play).toHaveBeenCalledTimes(1);
    clock.advance(1);
    pointerClick(button);
    expect(player.play).toHaveBeenCalledTimes(2);
  });

  it('pointer で弾いていないボタンの（pointer による）click は鳴らす', () => {
    mount();
    pointerClick(fret(root, 1, 1));
    expect(player.play).toHaveBeenCalledExactlyOnceWith('g1', 1);
  });

  it('抑止は弾いたボタンだけで、別のボタンの click は鳴らす', () => {
    mockNow();
    mount();
    fret(root, 1, 0).dispatchEvent(pointer('pointerdown'));
    view().dispatchEvent(pointer('pointerup'));
    pointerClick(fret(root, 1, 1));
    expect(player.play.mock.calls).toEqual([
      ['d1', 0],
      ['g1', 1],
    ]);
  });

  it('pointer なしの click で鳴らし、flashMs の間だけ is-active を付ける', () => {
    vi.useFakeTimers();
    mount({ flashMs: 200 });
    const button = fret(root, 2, 1);
    button.click();
    expect(player.play).toHaveBeenCalledExactlyOnceWith('a1', 1);
    // document の capture と strike の中で 1 回ずつ。いずれも play より前
    expect(player.unlock).toHaveBeenCalled();
    const [playOrder = 0] = player.play.mock.invocationCallOrder;
    expect(player.unlock.mock.invocationCallOrder.every((order) => order < playOrder)).toBe(true);
    expect(button.classList.contains('is-active')).toBe(true);
    vi.advanceTimersByTime(199);
    expect(button.classList.contains('is-active')).toBe(true);
    vi.advanceTimersByTime(1);
    expect(button.classList.contains('is-active')).toBe(false);
  });

  it('既定の強調表示は 140ms', () => {
    vi.useFakeTimers();
    mount();
    const button = fret(root, 2, 1);
    button.click();
    vi.advanceTimersByTime(139);
    expect(button.classList.contains('is-active')).toBe(true);
    vi.advanceTimersByTime(1);
    expect(button.classList.contains('is-active')).toBe(false);
  });

  it('続けて押すと強調表示の時間を延長する（前のタイマーを解除する）', () => {
    vi.useFakeTimers();
    mount({ flashMs: 100 });
    const button = fret(root, 2, 1);
    button.click();
    vi.advanceTimersByTime(80);
    button.click();
    vi.advanceTimersByTime(80);
    expect(button.classList.contains('is-active')).toBe(true);
    vi.advanceTimersByTime(20);
    expect(button.classList.contains('is-active')).toBe(false);
    expect(player.play).toHaveBeenCalledTimes(2);
  });

  it('強調表示の終わりでも、指で押している間は is-active を外さない', () => {
    vi.useFakeTimers();
    mount({ flashMs: 100 });
    const button = fret(root, 2, 1);
    button.click();
    button.dispatchEvent(pointer('pointerdown', { pointerId: 9 }));
    vi.advanceTimersByTime(100);
    expect(button.classList.contains('is-active')).toBe(true);
    view().dispatchEvent(pointer('pointerup', { pointerId: 9 }));
    expect(button.classList.contains('is-active')).toBe(false);
  });

  it('play が false（まだ鳴らせない）なら強調表示しない', () => {
    mount();
    player.play.mockReturnValue(false);
    const button = fret(root, 2, 1);
    button.click();
    expect(player.play).toHaveBeenCalledTimes(1);
    expect(button.classList.contains('is-active')).toBe(false);
  });

  it('勘所以外の click は無視する', () => {
    mount();
    query<HTMLElement>(root, '.board').click();
    query<HTMLElement>(root, '.fret--empty').click();
    expect(player.play).not.toHaveBeenCalled();
  });
});

describe('キーボードで弾く', () => {
  it.each(Object.entries(KEY_MAP))('%s で対応する勘所を鳴らす', (code, cell) => {
    mount();
    const event = keydown(code);
    document.body.dispatchEvent(event);
    expect(player.play).toHaveBeenCalledExactlyOnceWith(
      noteAt('hon', cell.row, cell.string),
      cell.string,
    );
    expect(event.defaultPrevented).toBe(true);
  });

  it('押したボタンを一瞬強調表示する', () => {
    vi.useFakeTimers();
    mount({ flashMs: 50 });
    document.body.dispatchEvent(keydown('KeyZ'));
    const button = fret(root, 3, 0);
    expect(button.classList.contains('is-active')).toBe(true);
    vi.advanceTimersByTime(50);
    expect(button.classList.contains('is-active')).toBe(false);
  });

  it('現在の調子の音を鳴らす', () => {
    mount({ initialTuning: 'sansage' });
    document.body.dispatchEvent(keydown('KeyV'));
    document.body.dispatchEvent(keydown('Digit3'));
    expect(player.play.mock.calls).toEqual([
      ['f2', 2],
      ['bf', 2],
    ]);
  });

  it('割り当てのないキー（Space・Enter など）は既定の動作を妨げない', () => {
    mount();
    for (const code of ['Space', 'Enter', 'Tab', 'KeyR']) {
      const event = keydown(code);
      document.body.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(player.play).not.toHaveBeenCalled();
  });

  it('キーリピートは無視する', () => {
    mount();
    document.body.dispatchEvent(keydown('KeyQ', { repeat: true }));
    expect(player.play).not.toHaveBeenCalled();
  });

  it.each(['altKey', 'ctrlKey', 'metaKey', 'shiftKey'] as const)(
    '%s 付きは無視し、ブラウザのショートカットを妨げない',
    (mod) => {
      mount();
      const event = keydown('Digit1', { [mod]: true });
      document.body.dispatchEvent(event);
      expect(player.play).not.toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(false);
    },
  );

  it('調子の選択欄での入力は無視する', () => {
    mount();
    const event = keydown('KeyA');
    select().dispatchEvent(event);
    expect(player.play).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it('ダイアログ（dialog[open]）が開いている間は無視する', () => {
    mount();
    const dialog = query<HTMLDialogElement>(document, '[data-help]');
    dialog.setAttribute('open', '');
    const event = keydown('KeyA');
    document.body.dispatchEvent(event);
    expect(player.play).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    dialog.removeAttribute('open');
    document.body.dispatchEvent(keydown('KeyA'));
    expect(player.play).toHaveBeenCalledWith('e1', 0);
  });

  it('showModal() で開いたダイアログの中でも無視する', () => {
    mount();
    const dialog = query<HTMLDialogElement>(document, '[data-help]');
    dialog.showModal();
    query<HTMLElement>(dialog, 'h2').dispatchEvent(keydown('KeyA'));
    expect(player.play).not.toHaveBeenCalled();
    dialog.close();
  });

  it('勘所ボタンにフォーカスがあっても、押したキーの勘所を鳴らす', () => {
    mount();
    fret(root, 0, 0).dispatchEvent(keydown('KeyD'));
    expect(player.play).toHaveBeenCalledExactlyOnceWith('e2', 2);
  });
});

describe('勘所ボタン上の Enter / Space の押し続け', () => {
  it.each([
    ['Enter', 'Enter'],
    ['Space', ' '],
  ])('%s のキーリピートは既定の動作（click の連発）を止め、鳴らさない', (code, key) => {
    mount();
    const button = fret(root, 1, 1);
    const event = keydown(code, { key, repeat: true });
    button.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(player.play).not.toHaveBeenCalled();
  });

  it('ボタン内の子要素が target でも止める', () => {
    mount();
    const label = query<HTMLElement>(fret(root, 1, 1), '.fret__label');
    const event = keydown('Enter', { key: 'Enter', repeat: true });
    label.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('最初の 1 回（リピートでない）Enter は止めない（ブラウザが click にして鳴らす）', () => {
    mount();
    const event = keydown('Enter', { key: 'Enter' });
    fret(root, 1, 1).dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(player.play).not.toHaveBeenCalled();
  });

  it('勘所以外（選択欄・ほかのボタン・本文）での Enter のリピートは妨げない', () => {
    mount();
    for (const target of [
      select(),
      query<HTMLElement>(root, '[data-help-open]'),
      query<HTMLElement>(root, '[data-retry]'),
      document.body,
    ]) {
      const event = keydown('Enter', { key: 'Enter', repeat: true });
      target.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
  });

  it('勘所の上でも、Enter / Space 以外のキーのリピートは止めない', () => {
    mount();
    const event = keydown('Tab', { key: 'Tab', repeat: true });
    fret(root, 1, 1).dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });

  it('ダイアログが開いている間は関与しない', () => {
    mount();
    const dialog = query<HTMLDialogElement>(document, '[data-help]');
    dialog.setAttribute('open', '');
    const event = keydown('Enter', { key: 'Enter', repeat: true });
    fret(root, 1, 1).dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    dialog.removeAttribute('open');
  });
});

describe('AudioContext の再開（unlock）', () => {
  it.each(['pointerup', 'click', 'keydown'])(
    'document のどこで起きた %s でも unlock() を呼ぶ',
    (type) => {
      mount();
      const footer = query<HTMLElement>(root, '.footer');
      const event =
        type === 'keydown'
          ? keydown('KeyR')
          : type === 'click'
            ? new MouseEvent('click', { bubbles: true })
            : pointer(type);
      footer.dispatchEvent(event);
      expect(player.unlock).toHaveBeenCalledTimes(1);
      expect(player.play).not.toHaveBeenCalled();
    },
  );

  it('touchend でも unlock() を呼ぶ（タッチの活性化は touchend で起きるブラウザがある）', () => {
    mount();
    query<HTMLElement>(root, '.board').dispatchEvent(new Event('touchend', { bubbles: true }));
    expect(player.unlock).toHaveBeenCalledTimes(1);
  });

  it('pointerdown だけでは（勘所以外なら）unlock() しない', () => {
    mount();
    query<HTMLElement>(root, '.footer').dispatchEvent(pointer('pointerdown'));
    expect(player.unlock).not.toHaveBeenCalled();
  });

  it('capture で受けるので、途中で伝播を止められても unlock() する', () => {
    mount();
    const footer = query<HTMLElement>(root, '.footer');
    footer.addEventListener('pointerup', (event) => event.stopPropagation());
    footer.addEventListener('keydown', (event) => event.stopImmediatePropagation());
    footer.dispatchEvent(pointer('pointerup'));
    footer.dispatchEvent(keydown('KeyR'));
    expect(player.unlock).toHaveBeenCalledTimes(2);
  });

  it('root の外（ダイアログの中など）の操作でも unlock() する', () => {
    mount();
    const dialog = query<HTMLDialogElement>(document, '[data-help]');
    query<HTMLElement>(dialog, '[data-help-close]').dispatchEvent(
      new MouseEvent('click', { bubbles: true }),
    );
    expect(player.unlock).toHaveBeenCalledTimes(1);
  });

  it('ダイアログが開いている間のキー操作でも unlock() する（鳴らしはしない）', () => {
    mount();
    const dialog = query<HTMLDialogElement>(document, '[data-help]');
    dialog.setAttribute('open', '');
    document.body.dispatchEvent(keydown('KeyA'));
    expect(player.unlock).toHaveBeenCalledTimes(1);
    expect(player.play).not.toHaveBeenCalled();
    dialog.removeAttribute('open');
  });

  it('勘所をタッチして離すと、pointerdown（strike）と pointerup の両方で unlock() する', () => {
    mount();
    const button = fret(root, 0, 0);
    button.dispatchEvent(pointer('pointerdown'));
    button.dispatchEvent(pointer('pointerup'));
    expect(player.unlock).toHaveBeenCalledTimes(2);
    expect(player.play).toHaveBeenCalledTimes(1);
  });
});

describe('押下状態の解除（ウィンドウを離れたとき）', () => {
  it('window の blur で、押しているすべての勘所の is-active を外す', () => {
    mount();
    const a = fret(root, 0, 0);
    const b = fret(root, 0, 1);
    a.dispatchEvent(pointer('pointerdown', { pointerId: 1 }));
    b.dispatchEvent(pointer('pointerdown', { pointerId: 2 }));
    view().dispatchEvent(new Event('blur'));
    expect(a.classList.contains('is-active')).toBe(false);
    expect(b.classList.contains('is-active')).toBe(false);
  });

  it('blur の後は、押していた扱いが残らない（同じボタンの pointer の click も抑止期間の後は鳴らす）', () => {
    const clock = mockNow();
    mount();
    const button = fret(root, 0, 0);
    button.dispatchEvent(pointer('pointerdown', { pointerId: 1 }));
    view().dispatchEvent(new Event('blur'));
    // 離したのと同じ扱いなので、直後の click は抑止する
    pointerClick(button);
    expect(player.play).toHaveBeenCalledTimes(1);
    clock.advance(600);
    pointerClick(button);
    expect(player.play).toHaveBeenCalledTimes(2);
  });

  it('blur の後に届いた古い pointerup は何もしない', () => {
    mount();
    const button = fret(root, 0, 0);
    button.dispatchEvent(pointer('pointerdown', { pointerId: 1 }));
    view().dispatchEvent(new Event('blur'));
    button.dispatchEvent(pointer('pointerdown', { pointerId: 2 }));
    view().dispatchEvent(pointer('pointerup', { pointerId: 1 }));
    expect(button.classList.contains('is-active')).toBe(true);
  });

  it('blur では鳴っている音は止めない（別のウィンドウを見ながら弾き終える）', () => {
    mount();
    view().dispatchEvent(new Event('blur'));
    expect(player.stopAll).not.toHaveBeenCalled();
  });

  it('何も押していないときの blur は何もしない', () => {
    mount();
    expect(() => view().dispatchEvent(new Event('blur'))).not.toThrow();
  });
});

describe('調子の切り替え', () => {
  it('選択欄を変えると読み上げ名・data-tuning を更新し、onTuningChange を呼ぶ', () => {
    const onTuningChange = vi.fn<(tuning: TuningId) => void>();
    const c = mount({ onTuningChange });
    changeTuning('niage');
    expect(c.tuning).toBe('niage');
    expect(root.dataset.tuning).toBe('niage');
    expect(onTuningChange).toHaveBeenCalledExactlyOnceWith('niage');
    expect(fret(root, 0, 1).getAttribute('aria-label')).toBe('四（し） 中弦 ソ');
    for (const cell of CELLS) {
      expect(fret(root, cell.row, cell.string).getAttribute('aria-label')).toBe(
        fretAriaLabel(cell.label, cell.string, 'niage', cell.row),
      );
    }
  });

  it('切り替えた後の pointerdown は新しい調子の音を鳴らす（二揚調子の中弦 合 → g1）', () => {
    mount();
    fret(root, 0, 1).dispatchEvent(pointer('pointerdown', { pointerId: 1 }));
    changeTuning('niage');
    fret(root, 0, 1).dispatchEvent(pointer('pointerdown', { pointerId: 2 }));
    expect(player.play.mock.calls).toEqual([
      ['f1', 1],
      ['g1', 1],
    ]);
  });

  it('切り替えた後のキーボード・click も新しい調子の音を鳴らす', () => {
    mount();
    changeTuning('sansage');
    document.body.dispatchEvent(keydown('KeyE'));
    fret(root, 3, 2).click();
    expect(player.play.mock.calls).toEqual([
      ['c2', 2],
      ['ef', 2],
    ]);
  });

  it('同じ調子を選び直しても onTuningChange は呼ばない', () => {
    const onTuningChange = vi.fn<(tuning: TuningId) => void>();
    mount({ onTuningChange });
    changeTuning('hon');
    expect(onTuningChange).not.toHaveBeenCalled();
  });

  it('不正な値の change は無視する', () => {
    const onTuningChange = vi.fn<(tuning: TuningId) => void>();
    const c = mount({ onTuningChange });
    const bogus = document.createElement('option');
    bogus.value = 'bogus';
    select().append(bogus);
    changeTuning('bogus');
    expect(onTuningChange).not.toHaveBeenCalled();
    expect(c.tuning).toBe('hon');
    expect(root.dataset.tuning).toBe('hon');
  });

  it('onTuningChange を渡さなくても切り替えられる', () => {
    const c = mount();
    expect(() => changeTuning('niage')).not.toThrow();
    expect(c.tuning).toBe('niage');
  });

  it.each(TUNING_IDS)(
    'setTuning(%s) は表示を更新するが onTuningChange は呼ばない',
    (id: TuningId) => {
      const onTuningChange = vi.fn<(tuning: TuningId) => void>();
      const c = mount({ initialTuning: id === 'hon' ? 'niage' : 'hon', onTuningChange });
      c.setTuning(id);
      expect(c.tuning).toBe(id);
      expect(select().value).toBe(id);
      expect(root.dataset.tuning).toBe(id);
      expect(onTuningChange).not.toHaveBeenCalled();
      fret(root, 4, 2).click();
      expect(player.play).toHaveBeenCalledWith(noteAt(id, 4, 2), 2);
    },
  );
});

describe('音声エンジンの状態表示', () => {
  it.each([
    ['idle', { audio: 'idle', text: '', live: '', status: true, retry: true }],
    [
      'loading',
      {
        audio: 'loading',
        text: '音を準備しています…',
        live: '音を準備しています…',
        status: false,
        retry: true,
      },
    ],
    ['ready', { audio: 'ready', text: '', live: '', status: true, retry: true }],
    [
      'error',
      {
        audio: 'error',
        text: '音を読み込めませんでした。',
        live: '音を読み込めませんでした。',
        status: false,
        retry: false,
      },
    ],
  ] as const)('%s', (state, expected) => {
    mount({}, 'idle');
    player.emit(state);
    expect(statusOf()).toEqual(expected);
  });

  it('loading → error → loading → ready と移り変わる', () => {
    mount({}, 'loading');
    expect(statusOf().status).toBe(false);
    player.emit('error');
    expect(statusOf().retry).toBe(false);
    player.emit('loading');
    expect(statusOf()).toEqual({
      audio: 'loading',
      text: '音を準備しています…',
      live: '音を準備しています…',
      status: false,
      retry: true,
    });
    player.emit('ready');
    expect(statusOf()).toEqual({ audio: 'ready', text: '', live: '', status: true, retry: true });
  });

  // 隠れていた（hidden の）領域に文言を入れても読み上げられないことがあるため、
  // 読み上げ用の領域は常に表示しておき、見た目の文言は読み上げから外す
  it('読み上げ用の領域は状態によらず常に表示され、role="status" を持つ', () => {
    mount({}, 'idle');
    const live = query<HTMLElement>(root, '[data-status-live]');
    for (const state of ['loading', 'error', 'ready', 'idle'] as const) {
      player.emit(state);
      expect(live.hidden).toBe(false);
      expect(live.closest('[hidden]')).toBeNull();
    }
    expect(live.getAttribute('role')).toBe('status');
  });

  it('見た目の文言は aria-hidden で、読み上げ用の領域の外にある（二重に読み上げない）', () => {
    mount({}, 'loading');
    const text = query<HTMLElement>(root, '[data-status-text]');
    const live = query<HTMLElement>(root, '[data-status-live]');
    expect(text.getAttribute('aria-hidden')).toBe('true');
    expect(live.contains(text)).toBe(false);
    expect(text.contains(live)).toBe(false);
  });

  it('「もう一度読み込む」で player.load() を呼ぶ', () => {
    mount({}, 'error');
    query<HTMLButtonElement>(root, '[data-retry]').click();
    expect(player.load).toHaveBeenCalledTimes(1);
  });

  it('load() が失敗しても未処理の Promise 拒否にしない', async () => {
    mount({}, 'error');
    const rejection = vi.fn<(reason: unknown) => void>();
    process.on('unhandledRejection', rejection);
    try {
      player.load.mockRejectedValueOnce(new Error('network'));
      query<HTMLButtonElement>(root, '[data-retry]').click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(player.load).toHaveBeenCalledTimes(1);
      expect(rejection).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', rejection);
    }
  });
});

describe('画面の表示・非表示', () => {
  it('画面が隠れたら鳴っている音を止める', () => {
    mount();
    setVisibility('hidden');
    expect(player.stopAll).toHaveBeenCalledTimes(1);
  });

  it('画面が見えるようになったときは止めない', () => {
    mount();
    setVisibility('visible');
    expect(player.stopAll).not.toHaveBeenCalled();
  });

  it('画面が隠れたら、押している勘所の is-active を外す（隠れている間の pointerup は届かない）', () => {
    mount();
    const a = fret(root, 1, 0);
    const b = fret(root, 2, 2);
    a.dispatchEvent(pointer('pointerdown', { pointerId: 1 }));
    b.dispatchEvent(pointer('pointerdown', { pointerId: 2 }));
    setVisibility('hidden');
    expect(a.classList.contains('is-active')).toBe(false);
    expect(b.classList.contains('is-active')).toBe(false);
  });

  it('画面が見えるようになったときは押下状態を変えない', () => {
    mount();
    const button = fret(root, 1, 0);
    button.dispatchEvent(pointer('pointerdown', { pointerId: 1 }));
    setVisibility('visible');
    expect(button.classList.contains('is-active')).toBe(true);
  });
});

describe('destroy', () => {
  it('購読を解除し、以後の状態変化を表示に反映しない', () => {
    const c = mount({}, 'ready');
    c.destroy();
    expect(player.unsubscribe).toHaveBeenCalledTimes(1);
    player.emit('error');
    expect(root.dataset.audio).toBe('ready');
  });

  it('すべてのイベントリスナーを外す', () => {
    const onTuningChange = vi.fn<(tuning: TuningId) => void>();
    const c = mount({ onTuningChange }, 'error');
    c.destroy();

    const button = fret(root, 0, 0);
    button.dispatchEvent(pointer('pointerdown'));
    button.click();
    document.body.dispatchEvent(keydown('Digit1'));
    changeTuning('niage');
    query<HTMLButtonElement>(root, '[data-retry]').click();
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    const menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    button.dispatchEvent(menu);
    view().dispatchEvent(pointer('pointerup'));
    document.body.dispatchEvent(new Event('touchend', { bubbles: true }));
    view().dispatchEvent(new Event('blur'));

    expect(player.play).not.toHaveBeenCalled();
    expect(player.unlock).not.toHaveBeenCalled();
    expect(player.load).not.toHaveBeenCalled();
    expect(player.stopAll).not.toHaveBeenCalled();
    expect(onTuningChange).not.toHaveBeenCalled();
    expect(button.classList.contains('is-active')).toBe(false);
    expect(menu.defaultPrevented).toBe(false);
  });

  it('destroy 後に作り直せば、二重に鳴らない', () => {
    mount().destroy();
    const first = player;
    mount();
    fret(root, 0, 0).dispatchEvent(pointer('pointerdown'));
    document.body.dispatchEvent(keydown('KeyQ'));
    expect(first.play).not.toHaveBeenCalled();
    expect(player.play).toHaveBeenCalledTimes(2);
  });
});
