// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { showToast } from '../../src/app/ui/toast.ts';
import { query } from './helpers/dom.ts';

let region: HTMLElement;

beforeEach(() => {
  document.body.innerHTML = '<div class="toasts" data-toasts aria-live="polite"></div>';
  region = query<HTMLElement>(document, '[data-toasts]');
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function toasts(): HTMLElement[] {
  return [...region.querySelectorAll<HTMLElement>('.toast')];
}

describe('showToast', () => {
  it('メッセージと閉じるボタンを持つトーストを領域に追加する', () => {
    showToast(region, 'オフラインで使えるようになりました');
    const [toast] = toasts();
    expect(toasts()).toHaveLength(1);
    expect(toast?.querySelector('.toast__text')?.textContent).toBe(
      'オフラインで使えるようになりました',
    );
    const close = toast?.querySelector<HTMLButtonElement>('.toast__close');
    expect(close?.type).toBe('button');
    expect(close?.getAttribute('aria-label')).toBe('閉じる');
    expect(close?.textContent).toBe('×');
    // action を渡さなければ操作ボタンは出さない
    expect(toast?.querySelector('.toast__action')).toBeNull();
  });

  it('メッセージは HTML として解釈せずテキストとして入れる', () => {
    showToast(region, '<img src=x onerror=alert(1)>');
    expect(region.querySelector('img')).toBeNull();
    expect(region.querySelector('.toast__text')?.textContent).toBe('<img src=x onerror=alert(1)>');
  });

  it('閉じるボタンでトーストを消す', () => {
    showToast(region, 'msg');
    query<HTMLButtonElement>(region, '.toast__close').click();
    expect(toasts()).toHaveLength(0);
  });

  it('action のボタンを押すとトーストを消してから run を呼ぶ', () => {
    const order: string[] = [];
    const run = vi.fn<() => void>(() => {
      order.push(`run:${toasts().length}`);
    });
    showToast(region, '新しい版があります', { action: { label: '更新する', run } });
    const action = query<HTMLButtonElement>(region, '.toast__action');
    expect(action.type).toBe('button');
    expect(action.textContent).toBe('更新する');
    // 操作ボタンは閉じるボタンより前に並ぶ
    expect([...(toasts()[0]?.children ?? [])].map((el) => el.className)).toEqual([
      'toast__text',
      'toast__action',
      'toast__close',
    ]);

    action.click();
    expect(run).toHaveBeenCalledTimes(1);
    expect(order).toEqual(['run:0']);
    expect(toasts()).toHaveLength(0);
  });

  it('既定では 6 秒後に自動で消える', () => {
    showToast(region, 'msg');
    vi.advanceTimersByTime(5999);
    expect(toasts()).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(toasts()).toHaveLength(0);
  });

  it('timeout を指定するとその時間で消える', () => {
    showToast(region, 'msg', { timeout: 1000 });
    vi.advanceTimersByTime(999);
    expect(toasts()).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(toasts()).toHaveLength(0);
  });

  it('timeout: 0 なら自動では消えない', () => {
    showToast(region, 'msg', { timeout: 0 });
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(60_000);
    expect(toasts()).toHaveLength(1);
  });

  it('負の timeout も自動では消さない', () => {
    showToast(region, 'msg', { timeout: -1 });
    expect(vi.getTimerCount()).toBe(0);
    expect(toasts()).toHaveLength(1);
  });

  it('返り値の関数で消せて、そのときタイマーも解除する', () => {
    const dismiss = showToast(region, 'msg', { timeout: 1000 });
    expect(vi.getTimerCount()).toBe(1);
    dismiss();
    expect(toasts()).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
    // 二度呼んでも例外にならない
    expect(() => dismiss()).not.toThrow();
  });

  it('手動で閉じた後にタイマーが残らない', () => {
    showToast(region, 'msg', { timeout: 1000 });
    query<HTMLButtonElement>(region, '.toast__close').click();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('複数のトーストは独立して消える', () => {
    const first = showToast(region, 'one', { timeout: 0 });
    showToast(region, 'two', { timeout: 500 });
    expect(toasts().map((t) => t.textContent)).toEqual(['one×', 'two×']);
    vi.advanceTimersByTime(500);
    expect(toasts().map((t) => t.querySelector('.toast__text')?.textContent)).toEqual(['one']);
    first();
    expect(toasts()).toHaveLength(0);
  });
});
