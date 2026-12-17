/**
 * 音源の読み込みの障害と再試行。モックサーバーの Cookie `mock-audio` で取得を失敗・遅延させる
 * （tests/mock-server/app.ts を参照）。
 *
 * - Service Worker を止めておく。Service Worker はプリキャッシュのために音源を別に取得するので、
 *   障害の回数（error-once など）を消費したり、プリキャッシュから返したりして結果が揺れるため。
 *   ブラウザのコンテキストごとに Cookie も独立するので、ほかのテストとは干渉しない。
 * - ページを開くときに「1 回だけ失敗」（error-once）は使わず、最初は「常に失敗」（error）で失敗させてから
 *   Cookie を切り替える。以前は音源を <link rel="preload"> で先に取得しており、WebKit では preload が失敗の
 *   1 回を消費してアプリの取得が成功してしまった（ブラウザで結果が変わった）。preload は WebKit で音源を
 *   二重に取得する原因でもあったので外したが、取得の回数に依存しない今の形のほうが堅いので残している。
 */
import type { BrowserContext, Page } from '@playwright/test';
import {
  expect,
  fretButtons,
  hitTest,
  pressWithPointer,
  recordedStarts,
  test,
  unlockAudio,
} from './fixtures.ts';

test.use({
  serviceWorkers: 'block',
  // 配列の値は [値, オプション] の形で渡す（そのままだと配列がオプションの指定と解釈される）
  allowedErrors: [
    [
      // 503 の応答（ブラウザが出す）
      /Failed to load resource.*503/,
      // main.ts が読み込みの失敗をコンソールに出す
      /AudioLoadError/,
    ],
    { scope: 'test' },
  ],
});

async function setAudioMode(context: BrowserContext, baseURL: string, mode: string): Promise<void> {
  await context.addCookies([{ name: 'mock-audio', value: mode, url: baseURL }]);
}

/** 音源の取得（preload を含む）の応答のステータスを記録する */
function recordAudioResponses(page: Page): number[] {
  const statuses: number[] = [];
  page.on('response', (res) => {
    if (/\/sanshin[^/]*\.mp3$/.test(new URL(res.url()).pathname)) statuses.push(res.status());
  });
  return statuses;
}

const app = (page: Page) => page.locator('[data-app]');
const statusBox = (page: Page) => page.locator('[data-status]');
const retryButton = (page: Page) => page.getByRole('button', { name: 'もう一度読み込む' });

test.describe('音源の読み込みに失敗したとき', () => {
  test('エラーを表示し、再試行のボタンを出す。勘所を押しても鳴らない', async ({
    page,
    context,
    baseURL,
  }) => {
    await setAudioMode(context, baseURL ?? '', 'error');
    const statuses = recordAudioResponses(page);
    await page.goto('/');

    await expect(app(page)).toHaveAttribute('data-audio', 'error');
    await expect(statusBox(page)).toBeVisible();
    await expect(statusBox(page)).toContainText('音を読み込めませんでした。');
    // 読み上げ用の領域にも同じ文言を入れる
    await expect(page.locator('[data-status-live]')).toHaveText('音を読み込めませんでした。');
    await expect(retryButton(page)).toBeVisible();
    expect(statuses).toContain(503);

    // 盤面は操作できるが、音源がないので鳴らない（例外も出ない）
    await fretButtons(page).first().click();
    await page.waitForTimeout(300);
    expect(await recordedStarts(page)).toHaveLength(0);
  });

  test('再試行しても失敗が続くときは、エラーの表示と再試行のボタンを保つ', async ({
    page,
    context,
    baseURL,
  }) => {
    await setAudioMode(context, baseURL ?? '', 'error');
    const statuses = recordAudioResponses(page);
    await page.goto('/');
    await expect(app(page)).toHaveAttribute('data-audio', 'error');
    const before = statuses.length;

    await retryButton(page).click();
    // もう一度取得して、また失敗する
    await expect.poll(() => statuses.length).toBeGreaterThan(before);
    await expect(app(page)).toHaveAttribute('data-audio', 'error');
    await expect(statusBox(page)).toContainText('音を読み込めませんでした。');
    await expect(retryButton(page)).toBeVisible();
  });

  test('「もう一度読み込む」で読み込み直し、成功すれば表示を消して演奏できる', async ({
    page,
    context,
    baseURL,
  }) => {
    await setAudioMode(context, baseURL ?? '', 'error');
    await page.goto('/');
    await expect(app(page)).toHaveAttribute('data-audio', 'error');
    await expect(retryButton(page)).toBeVisible();

    // 障害が直った
    await context.clearCookies({ name: 'mock-audio' });
    await retryButton(page).click();

    await expect(app(page)).toHaveAttribute('data-audio', 'ready');
    await expect(statusBox(page)).toBeHidden();
    await expect(retryButton(page)).toBeHidden();
    await expect(page.locator('[data-status-live]')).toHaveText('');

    await unlockAudio(page);
    await page.getByRole('button', { name: /^合（あい）/ }).click();
    await expect.poll(async () => (await recordedStarts(page)).length).toBe(1);
  });
});

test.describe('音源の読み込みが遅いとき', () => {
  test('読み込み中の表示を出し、読み込めたら消す', async ({ page, context, baseURL }) => {
    await setAudioMode(context, baseURL ?? '', 'slow:1500');
    // 音源の取得を遅らせているので、load イベントを待たず DOM の構築までで止める
    await page.goto('/', { waitUntil: 'domcontentloaded' });

    await expect(app(page)).toHaveAttribute('data-audio', 'loading');
    await expect(statusBox(page)).toBeVisible();
    await expect(statusBox(page)).toContainText('音を準備しています…');
    await expect(retryButton(page)).toBeHidden();

    await expect(app(page)).toHaveAttribute('data-audio', 'ready');
    await expect(statusBox(page)).toBeHidden();
  });
});

test.describe('背の低い画面での再試行のボタン', () => {
  const viewports = [
    { name: 'スマホ横', width: 844, height: 390 },
    { name: '背の低い横長', width: 1024, height: 600 },
  ] as const;

  for (const viewport of viewports) {
    test(`${viewport.name}（${viewport.width}×${viewport.height}）でも再試行のボタンが隠れず、ポインターで押して読み込み直せる`, async ({
      page,
      context,
      baseURL,
    }, testInfo) => {
      const hasTouch = testInfo.project.use.hasTouch ?? false;
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await setAudioMode(context, baseURL ?? '', 'error');
      const statuses = recordAudioResponses(page);
      await page.goto('/');
      await expect(app(page)).toHaveAttribute('data-audio', 'error');
      await page.waitForLoadState('load');

      // 画面内にあり、中心にほかの要素（盤面など）が重なっていない
      await expect(retryButton(page)).toBeInViewport({ ratio: 1 });
      await expect(statusBox(page)).toBeInViewport({ ratio: 1 });
      const [hit] = await hitTest(page, '[data-retry]');
      expect(hit?.ok, `再試行のボタンの中心にある要素: ${hit?.hit}`).toBe(true);

      // 次の 1 回だけ失敗する状態にする: 1 回目の再試行は失敗し、2 回目で読み込める
      await setAudioMode(
        context,
        baseURL ?? '',
        `error-once:${testInfo.testId}-${testInfo.repeatEachIndex}-${testInfo.retry}`,
      );
      const before = statuses.length;
      await pressWithPointer(page, retryButton(page), hasTouch);
      // 表示はもともと error なので、取得が終わる（503 が返る）まで待ってから確かめる
      await expect.poll(() => statuses.slice(before)).toEqual([503]);
      await expect(app(page)).toHaveAttribute('data-audio', 'error');
      await expect(retryButton(page)).toBeVisible();

      await pressWithPointer(page, retryButton(page), hasTouch);
      await expect(app(page)).toHaveAttribute('data-audio', 'ready');
      await expect(statusBox(page)).toBeHidden();
      await expect(retryButton(page)).toBeHidden();
    });
  }
});
