/**
 * 演奏画面の基本動作: 初回表示・SEO 用のタグ・発音・キーボード・調子の保存・遊び方ダイアログ。
 */
import { SPRITE_MAP } from '../../src/app/audio/sprite.ts';
import type { Page } from '@playwright/test';
import { expect, fretButtons, openApp, recordedStarts, test } from './fixtures.ts';

test.describe('初回表示', () => {
  test('エラーなく表示され、メタ情報と盤面がそろっている', async ({ page, errors }) => {
    await openApp(page);

    await expect(page).toHaveTitle('HTML5 三線 - ブラウザで弾ける三線');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
    await expect(page.locator('meta[name="description"]')).toHaveAttribute(
      'content',
      /三線（さんしん）/,
    );
    await expect(page.locator('meta[name="viewport"]')).toHaveAttribute(
      'content',
      /width=device-width/,
    );
    // og:image は絶対 URL が必要なので、SITE_URL を指定しないビルド（E2E のビルド）では出さない
    await expect(page.locator('meta[property="og:image"]')).toHaveCount(0);
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
      'content',
      'HTML5 三線',
    );
    await expect(page.locator('script[type="application/ld+json"]')).toHaveCount(1);
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
      'href',
      /manifest\.webmanifest$/,
    );
    await expect(page.locator('h1')).toHaveCount(1);
    await expect(page.locator('h1')).toHaveText('HTML5 三線');

    // 5 段 × 3 弦のうち、勘所は 13、空きマスは 2
    await expect(fretButtons(page)).toHaveCount(13);
    await expect(page.locator('.board button.fret:disabled')).toHaveCount(0);
    const empty = page.locator('.board .fret--empty');
    await expect(empty).toHaveCount(2);
    expect(
      await empty.evaluateAll((els) =>
        els.map((el) => `${el.tagName}:${el.getAttribute('aria-hidden')}`),
      ),
    ).toEqual(['SPAN:true', 'SPAN:true']);

    // 調子の初期値は本調子
    await expect(page.getByLabel('調子')).toHaveValue('hon');
    // 読み込み完了後は状態表示を出さない
    await expect(page.locator('[data-status]')).toBeHidden();

    expect(errors).toEqual([]);
  });

  test('マニフェストを取得でき、アプリとして必要な項目がある', async ({ page, request }) => {
    await page.goto('/');
    const href = await page.locator('link[rel="manifest"]').getAttribute('href');
    expect(href).toBeTruthy();
    const res = await request.get(new URL(href ?? '', page.url()).href);
    expect(res.ok()).toBe(true);
    const manifest = (await res.json()) as Record<string, unknown>;
    expect(manifest).toMatchObject({
      name: 'HTML5 三線',
      short_name: '三線',
      lang: 'ja',
      start_url: '/',
      scope: '/',
      display: 'standalone',
    });
    expect(Array.isArray(manifest.icons) && manifest.icons.length).toBeGreaterThanOrEqual(2);
  });

  test('CSP を meta タグで指定し、外部のリソースを読み込まない', async ({ page }) => {
    const res = await page.goto('/');
    // 静的ホスティングではヘッダーを付けられないことがあるので、CSP は HTML の meta タグで指定する
    expect(res?.headers()['content-security-policy']).toBeUndefined();
    const csp = page.locator('meta[http-equiv="Content-Security-Policy"]');
    await expect(csp).toHaveCount(1);
    const content = (await csp.getAttribute('content')) ?? '';
    expect(content).toContain("default-src 'self'");
    expect(content).toContain("script-src 'self'");
    expect(content).toContain("object-src 'none'");
    expect(content).not.toContain('unsafe-inline');
    expect(content).not.toContain('unsafe-eval');
    // meta の CSP は、それより前にある要素には効かないので head の先頭近く（charset・viewport の直後）に置く
    const position = await page.evaluate(() =>
      [...document.head.children].findIndex((el) => el.matches('meta[http-equiv]')),
    );
    expect(position).toBeLessThanOrEqual(2);

    await page.waitForLoadState('load');
    const origins = await page.evaluate(() =>
      [
        ...new Set(
          performance.getEntriesByType('resource').map((entry) => new URL(entry.name).origin),
        ),
      ].filter((origin) => origin !== location.origin),
    );
    expect(origins, '外部オリジンへのリクエスト').toEqual([]);
  });

  test('静的ホスティングの推奨どおりの Cache-Control で配信される', async ({ page, request }) => {
    await page.goto('/');
    const script = await page.locator('script[type="module"][src]').getAttribute('src');
    const style = await page.locator('link[rel="stylesheet"]').getAttribute('href');
    // 音源の URL はアプリが取得したリソースから引く（preload は使っていない）
    await expect(page.locator('[data-app]')).toHaveAttribute('data-audio', 'ready');
    const audio = await page.evaluate(() => {
      const entry = performance
        .getEntriesByType('resource')
        .find((e) => /\/sanshin-[\w-]+\.mp3$/.test(e.name));
      return entry ? new URL(entry.name).pathname : null;
    });
    // 音源・JS・CSS は Vite がハッシュ付きの名前で assets/ に出力する
    expect(script).toMatch(/^\/assets\/index-[\w-]+\.js$/);
    expect(style).toMatch(/^\/assets\/index-[\w-]+\.css$/);
    expect(audio).toMatch(/^\/assets\/sanshin-[\w-]+\.mp3$/);

    const IMMUTABLE = 'public, max-age=31536000, immutable';
    const REVALIDATE = 'no-cache';
    const SHORT = /^public, max-age=\d+/;
    const cases: [string, string | RegExp][] = [
      ['/', REVALIDATE],
      ['/index.html', REVALIDATE],
      ['/sw.js', REVALIDATE],
      ['/manifest.webmanifest', REVALIDATE],
      [script ?? '', IMMUTABLE],
      [style ?? '', IMMUTABLE],
      [audio ?? '', IMMUTABLE],
      ['/robots.txt', SHORT],
      ['/favicon.ico', SHORT],
    ];
    const responses = await Promise.all(cases.map(([path]) => request.get(path)));
    for (const [i, [path, expected]] of cases.entries()) {
      const res = responses[i];
      expect.soft(res?.status(), `${path} のステータス`).toBe(200);
      const cacheControl = res?.headers()['cache-control'];
      if (typeof expected === 'string') {
        expect.soft(cacheControl, `${path} の Cache-Control`).toBe(expected);
      } else {
        expect.soft(cacheControl, `${path} の Cache-Control`).toMatch(expected);
      }
    }

    // 304（再検証）にも答える
    const first = await request.get('/');
    const lastModified = first.headers()['last-modified'];
    expect(lastModified).toBeTruthy();
    const revalidated = await request.get('/', {
      headers: { 'If-Modified-Since': lastModified ?? '' },
    });
    expect(revalidated.status()).toBe(304);
  });

  test('robots.txt を配信し、SITE_URL のないビルドでは sitemap.xml を出さない', async ({
    request,
  }) => {
    const robots = await request.get('/robots.txt');
    expect(robots.ok()).toBe(true);
    const text = await robots.text();
    expect(text).toMatch(/^User-agent: \*/m);
    // 公開 URL がわからないので、サイトマップの場所は書かない
    expect(text).not.toMatch(/^Sitemap:/im);

    const sitemap = await request.get('/sitemap.xml');
    expect(sitemap.status()).toBe(404);
  });
});

test.describe('発音', () => {
  test('勘所を押すと、その音の区間から再生する', async ({ page }, testInfo) => {
    await openApp(page);
    const press = async (name: RegExp) => {
      const button = page.getByRole('button', { name });
      if (testInfo.project.use.hasTouch) await button.tap();
      else await button.click();
    };

    // 本調子の「工」（女弦の開放）は c2
    await press(/^工（こう） 女弦/);
    await expect.poll(async () => (await recordedStarts(page)).length).toBe(1);
    const [first] = await recordedStarts(page);
    const [nominalMs, lengthMs] = SPRITE_MAP.c2;
    expect(first?.offset).toBeGreaterThan(0);
    // 波形から発音位置を探すので、目安位置の少し前後にずれる
    expect(first?.offset).toBeGreaterThan(nominalMs / 1000 - 0.05);
    expect(first?.offset).toBeLessThan(nominalMs / 1000 + 0.2);
    expect(first?.duration).toBeGreaterThan(0);
    expect(first?.duration).toBeLessThanOrEqual(lengthMs / 1000 + 0.05);
  });

  test('別の弦の音を続けて鳴らせる', async ({ page }) => {
    await openApp(page);
    await page.getByRole('button', { name: /^合（あい）/ }).click();
    await page.getByRole('button', { name: /^四（し）/ }).click();
    await page.getByRole('button', { name: /^工（こう）/ }).click();
    await expect.poll(async () => (await recordedStarts(page)).length).toBe(3);
    const offsets = (await recordedStarts(page)).map((s) => s.offset ?? -1);
    // 合 = c1、四 = f1、工 = c2 の順に後ろの区間になる
    expect(offsets[0]).toBeGreaterThanOrEqual(0);
    expect(offsets[1]).toBeGreaterThan(offsets[0] ?? 0);
    expect(offsets[2]).toBeGreaterThan(offsets[1] ?? 0);
  });

  test('キーボードの Q で「乙」が鳴る', async ({ page }) => {
    await openApp(page);
    const otsu = page.getByRole('button', { name: /^乙（おつ）/ });
    // 強調表示は 140 ms で消えるので、負荷が高いと後から class を調べても間に合わない。
    // class が付いた瞬間を MutationObserver で記録しておく
    await otsu.evaluate((el) => {
      el.dataset.testFlashed = 'false';
      new MutationObserver(() => {
        if (el.classList.contains('is-active')) el.dataset.testFlashed = 'true';
      }).observe(el, { attributes: true, attributeFilter: ['class'] });
    });
    await page.keyboard.press('q');
    await expect.poll(async () => (await recordedStarts(page)).length).toBe(1);
    const [start] = await recordedStarts(page);
    // 乙（男弦の 1 段目）は本調子で d1
    const nominal = SPRITE_MAP.d1[0] / 1000;
    expect(start?.offset).toBeGreaterThan(nominal - 0.05);
    expect(start?.offset).toBeLessThan(nominal + 0.2);
    // キーボード操作でも押した勘所を一瞬強調する
    await expect(otsu).toHaveAttribute('data-test-flashed', 'true');
  });

  test('割り当てのないキーや修飾キー付きでは鳴らない', async ({ page }) => {
    await openApp(page);
    await page.keyboard.press('p');
    await page.keyboard.press('Control+q');
    // 割り当てのあるキーで、イベントが処理されていることを確かめる
    await page.keyboard.press('1');
    await expect.poll(async () => (await recordedStarts(page)).length).toBe(1);
  });
});

test.describe('調子', () => {
  test('切り替えると読み上げ名が変わり、再読み込み後も保たれる', async ({ page }) => {
    await openApp(page);
    // 中弦 3 段目の「尺」: 本調子はシ♭、二揚調子は高いド
    const shaku = page.locator('button.fret[data-row="3"][data-string="1"]');
    await expect(shaku).toHaveAttribute('aria-label', '尺（しゃく） 中弦 シ♭');

    await page.getByLabel('調子').selectOption('niage');
    await expect(shaku).toHaveAttribute('aria-label', '尺（しゃく） 中弦 高いド');
    await expect(page.locator('[data-app]')).toHaveAttribute('data-tuning', 'niage');
    expect(await page.evaluate(() => localStorage.getItem('sanshin:tuning'))).toBe('niage');

    await page.reload();
    await expect(page.locator('[data-app]')).toHaveAttribute('data-ready', 'true');
    await expect(page.getByLabel('調子')).toHaveValue('niage');
    await expect(shaku).toHaveAttribute('aria-label', '尺（しゃく） 中弦 高いド');
  });

  test('二揚調子では同じ勘所で別の音を鳴らす', async ({ page }) => {
    await openApp(page);
    await page.getByLabel('調子').selectOption('niage');
    await page.locator('button.fret[data-row="3"][data-string="1"]').click();
    await expect.poll(async () => (await recordedStarts(page)).length).toBe(1);
    const [start] = await recordedStarts(page);
    // 二揚調子の尺は c2（本調子なら bf）
    expect(start?.offset).toBeGreaterThan(SPRITE_MAP.c2[0] / 1000 - 0.05);
    expect(start?.offset).toBeLessThan(SPRITE_MAP.c2[0] / 1000 + 0.2);
  });
});

/**
 * 遊び方ボタンをキーボード（フォーカスして Enter）で開く。
 * マウス・タッチでの操作は operability.spec.ts で確かめる。
 */
async function openHelpByKeyboard(page: Page): Promise<void> {
  const open = page.getByRole('button', { name: '遊び方' });
  await open.focus();
  await page.keyboard.press('Enter');
}

test.describe('遊び方ダイアログ', () => {
  test('開いて Esc で閉じ、フォーカスが開いたボタンに戻る', async ({ page }) => {
    await openApp(page);
    const open = page.getByRole('button', { name: '遊び方' });
    const dialog = page.getByRole('dialog', { name: '遊び方' });

    await expect(dialog).toBeHidden();
    await openHelpByKeyboard(page);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('heading', { name: '調子（ちょうし）' })).toBeVisible();
    // 調子の説明がビルド時に埋め込まれている
    await expect(dialog.locator('dt')).toHaveCount(3);

    // ダイアログを開いている間はキーボードで音を鳴らさない
    await page.keyboard.press('q');

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(open).toBeFocused();
    expect(await recordedStarts(page)).toHaveLength(0);
  });

  test('「閉じる」ボタンでも閉じる', async ({ page }) => {
    await openApp(page);
    const open = page.getByRole('button', { name: '遊び方' });
    await openHelpByKeyboard(page);
    const dialog = page.getByRole('dialog', { name: '遊び方' });
    await dialog.getByRole('button', { name: '閉じる' }).click();
    await expect(dialog).toBeHidden();
    await expect(open).toBeFocused();
  });
});

test.describe('アクセシビリティの基本', () => {
  test('すべてのボタンと操作部品に読み上げ名がある', async ({ page }) => {
    await openApp(page);
    const buttons = await page.getByRole('button').all();
    // 勘所 13 + 遊び方
    expect(buttons.length).toBeGreaterThanOrEqual(14);
    await Promise.all(buttons.map((button) => expect(button).toHaveAccessibleName(/\S/)));
    await expect(page.getByRole('combobox')).toHaveAccessibleName('調子');
    await expect(page.getByRole('group', { name: /勘所/ })).toBeVisible();

    // ダイアログ内のボタンも
    await openHelpByKeyboard(page);
    const dialogButtons = await page.getByRole('dialog').getByRole('button').all();
    expect(dialogButtons.length).toBeGreaterThanOrEqual(1);
    await Promise.all(dialogButtons.map((button) => expect(button).toHaveAccessibleName(/\S/)));
  });

  test('勘所はキーボードショートカットを aria-keyshortcuts で伝える', async ({ page }) => {
    await openApp(page);
    await expect(page.locator('button.fret[aria-keyshortcuts]')).toHaveCount(13);
  });
});
