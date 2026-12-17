/**
 * オフライン動作: Service Worker のプリキャッシュだけでアプリと音源が読み込めること。
 */
import { expect, fretButtons, openApp, recordedStarts, test, unlockAudio } from './fixtures.ts';

test.describe('オフライン', () => {
  test('一度開いた後は、ネットワークがなくても演奏できる', async ({ page, context }) => {
    await openApp(page);

    // プリキャッシュの完了（= Service Worker が active になる）を待つ
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    // clientsClaim: false なので、初回のページは制御されない。再読み込みで制御下に入る
    if (!(await page.evaluate(() => navigator.serviceWorker.controller !== null))) {
      await page.reload();
    }
    await expect
      .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
      .toBe(true);

    await context.setOffline(true);
    try {
      await page.reload();
      await expect(page.locator('h1')).toHaveText('HTML5 三線');
      await expect(fretButtons(page)).toHaveCount(13);
      // 音源もプリキャッシュから読み込める
      await expect(page.locator('[data-app]')).toHaveAttribute('data-audio', 'ready');
      expect(await page.evaluate(() => navigator.onLine)).toBe(false);

      // 再読み込みで AudioContext も作り直されるので、もう一度再開させてから弾く
      await unlockAudio(page);
      await page.getByRole('button', { name: /^合（あい）/ }).click();
      await expect.poll(async () => (await recordedStarts(page)).length).toBe(1);

      // アプリ内の別パスへの移動も index.html で返す（navigateFallback）
      await page.goto('/some/deep/link');
      await expect(fretButtons(page)).toHaveCount(13);
    } finally {
      await context.setOffline(false);
    }
  });
});
