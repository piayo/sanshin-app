/**
 * E2E 共通のフィクスチャ。
 *
 * - ヘッドレスブラウザでは音が聞こえないため、AudioBufferSourceNode.prototype.start を
 *   包んで呼び出し（再生位置・長さ）を window.__starts に記録する。本物の AudioContext は
 *   そのまま動かす（デコードや状態遷移も含めて確かめるため）。
 * - アプリが作った AudioContext を window.__audioContexts に、状態の変化（suspended → running など）を
 *   その時刻とともに window.__audioStateChanges に記録し、テストから確かめられるようにする。
 * - コンソールのエラーとページの未処理例外を集め、テストの最後に 0 件であることを確かめる。
 *   わざと障害を起こすテストでは、想定どおりのエラーを `test.use({ allowedErrors: [...] })` で除外する。
 */
// window.__starts などはテスト専用の目印として、あえて _ で始めている
/* oxlint-disable no-underscore-dangle */
import { test as base, expect, type Locator, type Page } from '@playwright/test';

export interface RecordedStart {
  readonly when: number | undefined;
  readonly offset: number | undefined;
  readonly duration: number | undefined;
  /** start() が呼ばれた時刻（performance.now()、ミリ秒） */
  readonly at: number;
}

declare global {
  interface Window {
    __starts: RecordedStart[];
    __audioContexts: AudioContext[];
    __audioStateChanges: { readonly state: AudioContextState; readonly at: number }[];
  }
}

/** ブラウザ内で実行される。外側の変数は参照できない */
function instrumentAudio(): void {
  window.__starts = [];
  window.__audioContexts = [];
  window.__audioStateChanges = [];

  const proto = globalThis.AudioBufferSourceNode?.prototype;
  if (proto) {
    const original = proto.start;
    proto.start = function start(
      this: AudioBufferSourceNode,
      when?: number,
      offset?: number,
      duration?: number,
    ): void {
      window.__starts.push({ when, offset, duration, at: performance.now() });
      original.call(this, when, offset, duration);
    };
  }

  // コンストラクタを Proxy で包む（prototype・instanceof・静的プロパティはそのまま保たれる）
  const Original = globalThis.AudioContext;
  if (Original) {
    globalThis.AudioContext = new Proxy(Original, {
      construct(target, args, newTarget) {
        const ctx = Reflect.construct(target, args, newTarget) as AudioContext;
        window.__audioContexts.push(ctx);
        ctx.addEventListener('statechange', () => {
          window.__audioStateChanges.push({ state: ctx.state, at: performance.now() });
        });
        return ctx;
      },
    });
  }
}

export const test = base.extend<{ errors: string[]; allowedErrors: readonly RegExp[] }>({
  /** このテストで想定しているコンソールエラー（わざと障害を起こすテスト用） */
  allowedErrors: [[], { option: true }],
  errors: [
    async ({ page, allowedErrors }, use, testInfo) => {
      const errors: string[] = [];
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(`console: ${message.text()}`);
      });
      page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
      await use(errors);
      const unexpected = errors.filter((e) => !allowedErrors.some((re) => re.test(e)));
      if (testInfo.status !== 'passed') {
        // すでに失敗しているテストでは、原因の手がかりとして添付するだけにする。
        // 失敗時のスクリーンショットのために Playwright が差し込むスタイルを、WebKit が CSP
        // （style-src 'self'）で拒否してコンソールエラーを出すので、それで本来の失敗が埋もれないように
        if (unexpected.length > 0) {
          await testInfo.attach('console-errors', { body: unexpected.join('\n') });
        }
        return;
      }
      // どのテストでも、想定外のコンソールエラー・未処理例外が出ていないこと
      expect(unexpected, 'コンソールエラー・未処理例外').toEqual([]);
    },
    { auto: true },
  ],
  page: async ({ page }, use) => {
    await page.addInitScript(instrumentAudio);
    await use(page);
  },
});

export { expect };

/** 盤面のボタン（勘所）。空きマスは <span> なので含まない */
export const fretButtons = (page: Page) => page.locator('.board button.fret');

/** アプリが作った AudioContext の状態（まだ作られていなければ null） */
export function audioContextState(page: Page): Promise<AudioContextState | null> {
  return page.evaluate(() => window.__audioContexts.at(-1)?.state ?? null);
}

/**
 * AudioContext を先に再開させ、running になるまで待つ。
 *
 * ブラウザは利用者の操作があるまで AudioContext を suspended にしておく。その状態で勘所を押すと、
 * エンジンは resume() の完了を待ってから鳴らし、待ちが maxResumeDelay（250 ms）を超えた音は
 * 捨てる（遅れて鳴る音は演奏の邪魔になるため）。並列実行で負荷が高いと resume() がこれを超え、
 * 発音が記録されないことがある。発音の中身を確かめるテストでは、先にどの勘所にも割り当てのない
 * キー（Shift）を押して再開させ（controller は keydown で unlock() する）、running になってから操作する。
 * 「最初の操作で鳴る」こと自体は、別のテスト（最初のタップ）で確かめる。
 */
export async function unlockAudio(page: Page): Promise<void> {
  await expect.poll(() => audioContextState(page)).not.toBeNull();
  await page.keyboard.press('Shift');
  await expect.poll(() => audioContextState(page)).toBe('running');
}

/**
 * `since`（performance.now()、ミリ秒）以降に AudioContext が running になるまでの時間（ミリ秒）。
 * まだ running になっていなければ NaN
 */
export function resumeDelayMs(page: Page, since: number): Promise<number> {
  return page.evaluate(
    (from) =>
      (window.__audioStateChanges.find((c) => c.state === 'running' && c.at >= from)?.at ??
        Number.NaN) - from,
    since,
  );
}

export interface OpenAppOptions {
  /** AudioContext を先に再開させるか（既定 true）。最初の操作そのものを確かめるときは false */
  readonly unlock?: boolean;
}

/** ページを開き、音源の読み込み完了（data-audio="ready"）まで待つ */
export async function openApp(page: Page, path = '/', options: OpenAppOptions = {}): Promise<void> {
  await page.goto(path);
  await waitForAppReady(page);
  if (options.unlock ?? true) await unlockAudio(page);
}

/** 初期化と音源の読み込み完了（data-audio="ready"）まで待つ */
export async function waitForAppReady(page: Page): Promise<void> {
  await expect(page.locator('[data-app]')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('[data-app]')).toHaveAttribute('data-audio', 'ready');
}

export function recordedStarts(page: Page): Promise<RecordedStart[]> {
  return page.evaluate(() => window.__starts);
}

/** 要素の中心の座標（ビューポート基準） */
export async function centerOf(locator: Locator): Promise<{ x: number; y: number }> {
  const box = await locator.boundingBox();
  if (!box) throw new Error('要素が表示されていません');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** 本物のポインター入力で中心を押す（タッチ端末ならタップ、それ以外はマウスのクリック） */
export async function pressWithPointer(
  page: Page,
  locator: Locator,
  hasTouch: boolean,
): Promise<void> {
  // ダイアログの中など、スクロールしないと見えない位置にあることがある
  await locator.scrollIntoViewIfNeeded();
  const { x, y } = await centerOf(locator);
  if (hasTouch) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
}

export interface HitResult {
  readonly label: string;
  /** 要素の中心にある（いちばん手前の）要素 */
  readonly hit: string;
  /** 中心にあるのが要素自身かその子孫か */
  readonly ok: boolean;
}

/** selector に当てはまる各要素の中心で elementFromPoint を呼び、その要素自身（か子孫）が返るかを調べる */
export function hitTest(page: Page, selector: string): Promise<HitResult[]> {
  return page.evaluate((sel) => {
    // ブラウザ内で実行されるので、外側の関数は使えない
    // oxlint-disable-next-line unicorn/consistent-function-scoping
    const describe = (node: Element | null): string =>
      node
        ? `${node.tagName.toLowerCase()}${node.className ? `.${String(node.className).trim().replaceAll(/\s+/g, '.')}` : ''}`
        : 'null';
    return [...document.querySelectorAll<HTMLElement>(sel)].map((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return {
        label: el.getAttribute('aria-label') ?? el.getAttribute('title') ?? describe(el),
        hit: describe(hit),
        ok: hit !== null && (hit === el || el.contains(hit)),
      };
    });
  }, selector);
}
