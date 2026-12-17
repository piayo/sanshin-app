// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setupHelp } from '../../src/app/ui/help.ts';
import { mountAppDom, query } from './helpers/dom.ts';

let dialog: HTMLDialogElement;
let openButton: HTMLButtonElement;

beforeEach(() => {
  // 本物の index.html の遊び方ダイアログを使う
  mountAppDom();
  dialog = query<HTMLDialogElement>(document, '[data-help]');
  openButton = query<HTMLButtonElement>(document, '[data-help-open]');
  // happy-dom はレイアウトしないので、ダイアログ本体の矩形を決めておく
  vi.spyOn(dialog, 'getBoundingClientRect').mockReturnValue(
    DOMRect.fromRect({ x: 100, y: 50, width: 400, height: 300 }),
  );
});

/** ダイアログ要素そのもの（target が dialog）を、画面上の (x, y) でクリックする */
function clickDialogAt(clientX: number, clientY: number): void {
  dialog.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX, clientY }));
}

/** 背景（::backdrop）のクリック。ダイアログ本体の矩形の外 */
function clickBackdrop(): void {
  clickDialogAt(10, 10);
}

it('happy-dom は HTMLDialogElement.showModal を実装している（前提の確認）', () => {
  expect(typeof dialog.showModal).toBe('function');
  expect(dialog.open).toBe(false);
});

describe('setupHelp', () => {
  it('「?」ボタンで showModal() を使って開く', () => {
    const showModal = vi.spyOn(dialog, 'showModal');
    setupHelp(document);
    openButton.click();
    expect(showModal).toHaveBeenCalledTimes(1);
    expect(dialog.open).toBe(true);
  });

  it('背景（ダイアログ本体の矩形の外）のクリックで閉じる', () => {
    setupHelp(document);
    openButton.click();
    clickBackdrop();
    expect(dialog.open).toBe(false);
  });

  it.each([
    ['左', 99, 200],
    ['右', 501, 200],
    ['上', 300, 49],
    ['下', 300, 351],
  ])('矩形のすぐ%s（%d, %d）のクリックで閉じる', (_side, x, y) => {
    setupHelp(document);
    openButton.click();
    clickDialogAt(x, y);
    expect(dialog.open).toBe(false);
  });

  // スクロールバーや余白のクリックも target が dialog になる
  it('target がダイアログ要素でも、矩形の内側のクリックでは閉じない', () => {
    setupHelp(document);
    openButton.click();
    clickDialogAt(495, 200); // 右端のスクロールバーのあたり
    clickDialogAt(300, 200);
    expect(dialog.open).toBe(true);
  });

  it.each([
    [100, 50],
    [500, 350],
    [100, 350],
    [500, 50],
  ])('矩形の角（%d, %d）ちょうどは内側とみなして閉じない', (x, y) => {
    setupHelp(document);
    openButton.click();
    clickDialogAt(x, y);
    expect(dialog.open).toBe(true);
  });

  it('キーボードで押したボタンの click（座標 0, 0）でも、中身なら閉じない', () => {
    setupHelp(document);
    openButton.click();
    query<HTMLElement>(dialog, '.help__body').dispatchEvent(
      new MouseEvent('click', { bubbles: true, clientX: 0, clientY: 0 }),
    );
    expect(dialog.open).toBe(true);
  });

  it('ダイアログの中身のクリックでは閉じない', () => {
    setupHelp(document);
    openButton.click();
    query<HTMLElement>(dialog, 'h2').click();
    query<HTMLElement>(dialog, '.help__body').click();
    expect(dialog.open).toBe(true);
  });

  it('閉じるボタンで閉じる', () => {
    setupHelp(document);
    openButton.click();
    const close = vi.spyOn(dialog, 'close');
    query<HTMLButtonElement>(dialog, '[data-help-close]').click();
    expect(close).toHaveBeenCalled();
    expect(dialog.open).toBe(false);
  });

  it('閉じたら「?」ボタンにフォーカスを戻す', () => {
    setupHelp(document);
    openButton.click();
    query<HTMLButtonElement>(dialog, '[data-help-close]').focus();
    expect(document.activeElement).not.toBe(openButton);
    dialog.close();
    expect(document.activeElement).toBe(openButton);
  });

  it('背景クリックで閉じたときもフォーカスを戻す', () => {
    setupHelp(document);
    openButton.click();
    query<HTMLButtonElement>(dialog, '[data-help-close]').focus();
    clickBackdrop();
    expect(document.activeElement).toBe(openButton);
  });

  it('閉じるボタンが複数あってもすべて効く', () => {
    const extra = document.createElement('button');
    extra.type = 'button';
    extra.setAttribute('data-help-close', '');
    query<HTMLElement>(dialog, '.help__body').prepend(extra);
    setupHelp(document);
    openButton.click();
    extra.click();
    expect(dialog.open).toBe(false);
  });

  it('何度でも開け閉めできる', () => {
    setupHelp(document);
    for (let i = 0; i < 3; i++) {
      openButton.click();
      expect(dialog.open).toBe(true);
      clickBackdrop();
      expect(dialog.open).toBe(false);
    }
  });
});

describe('setupHelp: 要素や機能が足りないとき', () => {
  it('ダイアログがなければ何もしない（例外にしない）', () => {
    dialog.remove();
    expect(() => setupHelp(document)).not.toThrow();
    expect(() => openButton.click()).not.toThrow();
  });

  it('「?」ボタンがなければ何もしない', () => {
    openButton.remove();
    const showModal = vi.spyOn(dialog, 'showModal');
    expect(() => setupHelp(document)).not.toThrow();
    query<HTMLButtonElement>(dialog, '[data-help-close]').click();
    expect(showModal).not.toHaveBeenCalled();
  });

  it('showModal() のない古いブラウザでは何もしない', () => {
    Object.defineProperty(dialog, 'showModal', { configurable: true, value: undefined });
    expect(() => setupHelp(document)).not.toThrow();
    expect(() => openButton.click()).not.toThrow();
    expect(dialog.open).toBe(false);
  });

  it('空の document でも例外にしない', () => {
    document.body.innerHTML = '';
    expect(() => setupHelp(document)).not.toThrow();
  });
});
