/**
 * マウス・タッチでの操作性: 操作部品の上に別の要素（盤面など）が重なっておらず、
 * 本物のポインター入力（page.mouse / page.touchscreen）で押せること。
 * 遊び方ダイアログの開き方と、最初のタップで音が鳴ること（AudioContext の再開）も確かめる。
 */
import type { Page } from '@playwright/test';
import {
  audioContextState,
  centerOf,
  expect,
  fretButtons,
  hitTest,
  openApp,
  pressWithPointer,
  recordedStarts,
  resumeDelayMs,
  test,
  waitForAppReady,
} from './fixtures.ts';

const VIEWPORTS = [
  { name: 'スマホ縦', width: 390, height: 844 },
  { name: 'スマホ横', width: 844, height: 390 },
  { name: 'PC', width: 1440, height: 900 },
] as const;

/** 背の低い横長の画面（小さいノート PC・タブレット横向き） */
const SHORT_LANDSCAPE = { name: '背の低い横長', width: 1024, height: 600 } as const;

async function openAt(page: Page, viewport: { width: number; height: number }): Promise<void> {
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await page.goto('/');
  await waitForAppReady(page);
  // 背景画像などの読み込みでレイアウトが動かないよう、読み込み完了まで待つ
  await page.waitForLoadState('load');
}

const CONTROLS = '[data-tuning-select], [data-help-open], .board button.fret';

for (const viewport of VIEWPORTS) {
  test.describe(`${viewport.name}（${viewport.width}×${viewport.height}）`, () => {
    // Service Worker を止める。プリキャッシュが終わると「オフラインでも演奏できる」お知らせが
    // 画面下部に出て、その間は盤面の一部に重なるため（お知らせの重なりは下の別のテストで扱う）
    test.use({ serviceWorkers: 'block' });

    test('調子メニュー・遊び方ボタン・すべての勘所の中心に、ほかの要素が重なっていない', async ({
      page,
    }) => {
      await openAt(page, viewport);
      await expect(fretButtons(page)).toHaveCount(13);

      const results = await hitTest(page, CONTROLS);

      // 調子メニュー 1 + 遊び方 1 + 勘所 13
      expect(results).toHaveLength(15);
      for (const result of results) {
        expect.soft(result.ok, `${result.label} の中心にある要素: ${result.hit}`).toBe(true);
      }
    });

    test('遊び方ボタンをポインターで押すとダイアログが開く', async ({ page }, testInfo) => {
      await openAt(page, viewport);
      const dialog = page.getByRole('dialog', { name: '遊び方' });
      await expect(dialog).toBeHidden();

      await pressWithPointer(
        page,
        page.getByRole('button', { name: '遊び方' }),
        testInfo.project.use.hasTouch ?? false,
      );
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole('heading', { name: '遊び方', level: 2 })).toBeFocused();

      // 「閉じる」もポインターで押せる
      await pressWithPointer(
        page,
        dialog.getByRole('button', { name: '閉じる' }),
        testInfo.project.use.hasTouch ?? false,
      );
      await expect(dialog).toBeHidden();
      await expect(page.getByRole('button', { name: '遊び方' })).toBeFocused();
    });

    test('調子メニューをポインターで押すと、メニュー自体が操作を受け取る', async ({
      page,
    }, testInfo) => {
      await openAt(page, viewport);
      const select = page.getByLabel('調子');
      // 押した位置で実際にイベントを受け取った要素を記録する
      await page.evaluate(() => {
        const received: string[] = [];
        (window as unknown as { received: string[] }).received = received;
        for (const type of ['pointerdown', 'pointerup', 'click']) {
          document.addEventListener(
            type,
            (event) => {
              const target = event.target as Element | null;
              received.push(`${type}:${target?.id || target?.tagName.toLowerCase() || ''}`);
            },
            { capture: true },
          );
        }
      });

      await pressWithPointer(page, select, testInfo.project.use.hasTouch ?? false);

      await expect
        .poll(() => page.evaluate(() => (window as unknown as { received: string[] }).received))
        .toContain('click:tuning');
      const received = await page.evaluate(
        () => (window as unknown as { received: string[] }).received,
      );
      expect(received).toContain('pointerdown:tuning');
      await expect(select).toBeFocused();
    });
  });
}

test.describe('お知らせ（トースト）', () => {
  for (const viewport of [...VIEWPORTS, SHORT_LANDSCAPE]) {
    test(`${viewport.name}（${viewport.width}×${viewport.height}）で、表示中のお知らせが操作部品に重ならない`, async ({
      page,
    }) => {
      // お知らせ（.toasts、z-index: 10）は表示中（既定 6 秒、「更新」のお知らせは閉じるまで）手前に出る。
      // 横長の画面では盤面の下端に重なっていたため、右上の隅へ逃がすようにした（src/app/styles/app.css）
      await openAt(page, viewport);
      // プリキャッシュが終わると「オフラインでも演奏できる」お知らせが出る
      await expect(page.locator('.toast')).toBeVisible({ timeout: 20_000 });
      const results = await hitTest(page, CONTROLS);
      expect(results).toHaveLength(15);
      for (const result of results) {
        expect.soft(result.ok, `${result.label} の中心にある要素: ${result.hit}`).toBe(true);
      }
    });
  }
});

test.describe('遊び方ダイアログ（小さい画面）', () => {
  test.use({ viewport: { width: 360, height: 640 } });

  test('先頭までスクロールした状態で開き、見出しにフォーカスがある。Esc で閉じるとボタンに戻る', async ({
    page,
  }) => {
    await openApp(page, '/', { unlock: false });
    const open = page.getByRole('button', { name: '遊び方' });
    const dialog = page.getByRole('dialog', { name: '遊び方' });
    const heading = dialog.getByRole('heading', { name: '遊び方', level: 2 });
    const scrollTop = () => dialog.evaluate((el) => el.scrollTop);

    await open.click();
    await expect(dialog).toBeVisible();
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport({ ratio: 1 });
    // この画面の大きさでは中身がダイアログに収まらず、ダイアログの中でスクロールする
    expect(await dialog.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    expect(await scrollTop()).toBe(0);
    // ダイアログは画面内に収まる
    await expect(dialog).toBeInViewport({ ratio: 1 });

    // 下までスクロールしてから閉じ、開き直しても先頭から表示する
    await dialog.evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await expect.poll(scrollTop).toBeGreaterThan(0);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(open).toBeFocused();

    await open.click();
    await expect(dialog).toBeVisible();
    await expect(heading).toBeFocused();
    await expect.poll(scrollTop).toBe(0);

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(open).toBeFocused();
  });
});

test.describe('最初のタップ', () => {
  // AudioContext の再開（resume()）に maxResumeDelay（250 ms）より長くかかると、エンジンはその音を
  // 捨てる仕様（src/app/audio/engine.ts の play()）。ふだんの並列数では 10〜70 ms ほどで再開するが、
  // CPU に対して並列数を大きくしすぎる（例: 10 コアで --workers=16）と WebKit で 300 ms を超え、
  // 最初のタップが鳴らないことがある。ほかの発音のテストは事前に再開させて（unlockAudio）この揺れを
  // 避けているが、このテストは「最初の操作で鳴る」こと自体を確かめるので避けられない。
  // このテストに限って再試行を許す（失敗時のメッセージに再開までの時間を出す）。
  test.describe.configure({ retries: 2 });

  test('最初の操作として勘所をタップすると、AudioContext を再開して 1 秒以内に鳴る', async ({
    page,
  }, testInfo) => {
    test.skip(!testInfo.project.use.hasTouch, 'タッチ端末のプロジェクトだけで確かめる');

    await openApp(page, '/', { unlock: false });
    // まだ利用者の操作がないので、AudioContext は止まっている。WebKit は環境によって suspended ではなく
    // interrupted を返す（CI の Linux で確認。iOS でも着信などの後にこの状態になる）。どちらからも再開できること
    expect(['suspended', 'interrupted']).toContain(await audioContextState(page));
    expect(await recordedStarts(page)).toHaveLength(0);

    const fret = page.getByRole('button', { name: /^工（こう） 女弦/ });
    const { x, y } = await centerOf(fret);
    const tappedAt = await page.evaluate(() => performance.now());
    await page.touchscreen.tap(x, y);

    await expect.poll(() => audioContextState(page)).toBe('running');
    const resumeMs = await resumeDelayMs(page, tappedAt);
    testInfo.annotations.push({
      type: '再開までの時間',
      description: `${Math.round(resumeMs)} ms`,
    });

    await expect
      .poll(async () => (await recordedStarts(page)).length, {
        timeout: 1000,
        message: `タップから AudioContext の再開まで ${Math.round(resumeMs)} ms`,
      })
      .toBe(1);
    const [start] = await recordedStarts(page);
    expect((start?.at ?? Infinity) - tappedAt).toBeLessThan(1000);
  });
});
