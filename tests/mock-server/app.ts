/**
 * E2E テスト・手元確認用のモックサーバー（Hono）。本番では使わない（本番は dist/ を静的ホスティングする）。
 *
 * - dist/ を静的ホスティングと同じ形で配信する。Cache-Control は docs/PLAN.md の
 *   「ホスティングの推奨設定」と同じ値にして、その設定で更新・オフラインが正しく動くことを確かめられるようにする
 * - If-Modified-Since に 304 で答える
 * - サブディレクトリ（BASE_PATH）配下での配信を再現する
 * - 障害を再現する: Cookie `mock-audio` で音源の取得を失敗・遅延させる（ブラウザのコンテキストごとに独立）
 *     mock-audio=error        常に 503
 *     mock-audio=error-once:ID その ID で最初の 1 回だけ 503（再試行の確認用）
 *     mock-audio=slow:MS      MS ミリ秒遅らせて返す
 */
import { relative, sep } from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { getCookie } from 'hono/cookie';

export interface MockServerOptions {
  /** ビルド成果物のディレクトリ（カレントディレクトリからの相対パス） */
  readonly root: string;
  /** 配信するパス（`/` または `/sub/`） */
  readonly basePath: string;
}

export const IMMUTABLE = 'public, max-age=31536000, immutable';
export const REVALIDATE = 'no-cache';
export const SHORT = 'public, max-age=3600, stale-while-revalidate=86400';

/**
 * パスごとのキャッシュ方針（docs/PLAN.md の推奨設定と同じ）。パスは配信ディレクトリからの相対、`/` 区切り。
 * - Vite がハッシュ付きの名前で出力する assets/（JS・CSS・音源）は内容が変わらないので 1 年
 * - HTML・Service Worker・マニフェストは毎回確認（更新をすぐ届けるため）
 * - それ以外（画像・アイコン・robots.txt など）は短め
 */
export function cacheControlFor(relativePath: string): string {
  const path = relativePath.replace(/^\/+/, '').toLowerCase();
  if (path.startsWith('assets/')) return IMMUTABLE;
  if (
    path === '' ||
    path.endsWith('.html') ||
    path === 'sw.js' ||
    path.startsWith('workbox-') ||
    path.endsWith('.webmanifest')
  ) {
    return REVALIDATE;
  }
  return SHORT;
}

/** If-Modified-Since が Last-Modified 以降なら 304 にする */
function isNotModified(req: Request, res: Response): boolean {
  if (res.status !== 200 || (req.method !== 'GET' && req.method !== 'HEAD')) return false;
  const since = req.headers.get('If-Modified-Since');
  const modified = res.headers.get('Last-Modified');
  if (!since || !modified || req.headers.has('If-None-Match')) return false;
  const sinceTime = Date.parse(since);
  const modifiedTime = Date.parse(modified);
  if (Number.isNaN(sinceTime) || Number.isNaN(modifiedTime)) return false;
  // HTTP の日時は秒単位なので、秒に丸めて比べる
  return Math.floor(modifiedTime / 1000) <= Math.floor(sinceTime / 1000);
}

const AUDIO_PATH = /\/sanshin[^/]*\.mp3$/;

export function createMockServer(options: MockServerOptions): Hono {
  const base = options.basePath;
  const app = new Hono();
  /** error-once で、すでに 1 回失敗させた ID */
  const failedOnce = new Set<string>();

  const toRelative = (filePath: string): string =>
    relative(options.root, filePath).split(sep).join('/');

  app.use('*', async (c, next) => {
    await next();
    if (isNotModified(c.req.raw, c.res)) {
      const headers = new Headers(c.res.headers);
      for (const name of ['Content-Length', 'Content-Encoding', 'Content-Type']) {
        headers.delete(name);
      }
      // serveStatic が開いたファイルの読み込みを閉じる（捨てるとファイルディスクリプタが残る）
      await c.res.body?.cancel();
      // c.res への代入は前の応答のヘッダーを引き継ぐので、いったん消してから差し替える
      c.res = undefined;
      c.res = new Response(null, { status: 304, headers });
    }
  });

  // 障害の再現（音源）
  app.use('*', async (c, next) => {
    if (!AUDIO_PATH.test(c.req.path)) return next();
    const mode = getCookie(c, 'mock-audio') ?? '';
    if (mode === 'error') {
      return c.text('mock: audio unavailable', 503, { 'Cache-Control': 'no-store' });
    }
    if (mode.startsWith('error-once:')) {
      const id = mode.slice('error-once:'.length);
      if (!failedOnce.has(id)) {
        failedOnce.add(id);
        return c.text('mock: audio unavailable (once)', 503, { 'Cache-Control': 'no-store' });
      }
    }
    if (mode.startsWith('slow:')) {
      const ms = Math.min(Number(mode.slice('slow:'.length)) || 0, 30_000);
      await new Promise((resolve) => setTimeout(resolve, ms));
    }
    return next();
  });

  // `/sub` → `/sub/`（相対 URL の解決がずれないように）。クエリは保つ
  if (base !== '/') {
    app.get(base.slice(0, -1), (c) => c.redirect(`${base}${new URL(c.req.url).search}`, 301));
  }

  app.get(`${base}healthz`, (c) => c.text('ok', 200, { 'Cache-Control': 'no-store' }));

  app.use(
    `${base}*`,
    serveStatic({
      root: options.root,
      rewriteRequestPath: (path) => `/${path.slice(base.length)}`,
      onFound: (filePath, c) => {
        c.header('Cache-Control', cacheControlFor(toRelative(filePath)));
      },
    }),
  );

  app.notFound((c) =>
    c.html(
      '<!doctype html><html lang="ja"><meta charset="utf-8"><title>ページが見つかりません</title>' +
        '<p>ページが見つかりません。</p></html>',
      404,
      { 'Cache-Control': 'no-store' },
    ),
  );

  return app;
}
