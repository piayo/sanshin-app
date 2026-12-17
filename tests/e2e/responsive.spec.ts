/**
 * 画面サイズごとのレイアウト: 勘所のボタンがすべて画面内に収まり、重ならず、
 * 押しやすい大きさ（WCAG 2.2 の 2.5.8 にならい 24×24 CSS px 以上）であること。
 */
import { expect, fretButtons, test } from './fixtures.ts';

const VIEWPORTS = [
  { name: 'スマホ縦', width: 390, height: 844 },
  { name: 'スマホ横', width: 844, height: 390 },
  { name: 'タブレット縦', width: 820, height: 1180 },
  { name: 'PC', width: 1440, height: 900 },
] as const;

const MIN_TARGET = 24;
/** 小数の丸めによる誤差 */
const EPSILON = 0.5;

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

function overlaps(a: Box, b: Box): boolean {
  return (
    a.x + a.width - EPSILON > b.x &&
    b.x + b.width - EPSILON > a.x &&
    a.y + a.height - EPSILON > b.y &&
    b.y + b.height - EPSILON > a.y
  );
}

for (const viewport of VIEWPORTS) {
  test(`${viewport.name}（${viewport.width}×${viewport.height}）で勘所が画面内に収まる`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto('/');
    await expect(page.locator('[data-app]')).toHaveAttribute('data-ready', 'true');
    // 背景画像などの読み込みでレイアウトが動かないよう、読み込み完了まで待つ
    await page.waitForLoadState('load');

    const buttons = await fretButtons(page).all();
    expect(buttons).toHaveLength(13);

    // スクロール位置がずれていないこと（getBoundingClientRect はビューポート基準）
    await page.evaluate(() => window.scrollTo(0, 0));
    const boxes = await fretButtons(page).evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return {
          label: el.getAttribute('aria-label') ?? '',
          x: r.x,
          y: r.y,
          width: r.width,
          height: r.height,
        };
      }),
    );

    for (const box of boxes) {
      expect.soft(box.width, `${box.label} の幅`).toBeGreaterThanOrEqual(MIN_TARGET);
      expect.soft(box.height, `${box.label} の高さ`).toBeGreaterThanOrEqual(MIN_TARGET);
      expect.soft(box.x, `${box.label} の左端`).toBeGreaterThanOrEqual(-EPSILON);
      expect.soft(box.y, `${box.label} の上端`).toBeGreaterThanOrEqual(-EPSILON);
      expect
        .soft(box.x + box.width, `${box.label} の右端`)
        .toBeLessThanOrEqual(viewport.width + EPSILON);
      expect
        .soft(box.y + box.height, `${box.label} の下端`)
        .toBeLessThanOrEqual(viewport.height + EPSILON);
    }

    for (const [i, a] of boxes.entries()) {
      for (const b of boxes.slice(i + 1)) {
        expect.soft(overlaps(a, b), `${a.label} と ${b.label} が重なっている`).toBe(false);
      }
    }

    // 横スクロールが出ていない
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect.soft(overflow, '横方向のはみ出し').toBeLessThanOrEqual(0);

    // 盤面の外側にある操作部品も画面内にある
    await Promise.all(
      [page.getByLabel('調子'), page.getByRole('button', { name: '遊び方' })].map((locator) =>
        expect.soft(locator).toBeInViewport({ ratio: 1 }),
      ),
    );
  });
}
