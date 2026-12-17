/**
 * サイト全体のメタ情報。HTML の head、Web App Manifest、robots.txt / sitemap.xml がここを参照する。
 * ブラウザとサーバー（Node）の両方から読み込むため、DOM にも Node API にも依存しないこと。
 */
export const SITE = {
  name: 'HTML5 三線',
  shortName: '三線',
  version: '2.0.0',
  lang: 'ja',
  locale: 'ja_JP',
  description:
    'ブラウザで弾ける三線（さんしん）。工工四（くんくんしー）の勘所をタップするだけで、本調子・二揚調子・三下調子の音が鳴ります。インストールすればオフラインでも演奏できます。',
  author: 'piayo.wau',
  authorUrl: 'https://twitter.com/ruriwo',
  themeColor: '#000000',
  backgroundColor: '#000000',
  ogImage: 'images/og.png',
  ogImageWidth: 1200,
  ogImageHeight: 630,
} as const;

/**
 * 公開 URL を正規化する。末尾は必ず `/` にする（サブディレクトリ配信のため）。
 * 空文字や不正な値なら null。canonical や OGP の絶対 URL はこれが null のとき出力しない。
 */
export function normalizeSiteUrl(raw: string | undefined | null): URL | null {
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  url.hash = '';
  url.search = '';
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  return url;
}

/**
 * Vite の `base` に渡すパスを正規化する。必ず `/` で始まり `/` で終わる。
 */
export function normalizeBasePath(raw: string | undefined | null): string {
  const trimmed = (raw ?? '').trim();
  if (trimmed === '' || trimmed === '/') return '/';
  const segments = trimmed.split('/').filter(Boolean);
  // ルーティングのパターン（:param や *）や URL として特別な文字を含めない
  if (segments.some((s) => !/^[\w.~-]+$/.test(s) || /^\.+$/.test(s))) {
    throw new Error(`BASE_PATH には英数字と - _ . ~ からなるパスだけを指定できます: ${trimmed}`);
  }
  return `/${segments.join('/')}/`;
}

/**
 * SITE_URL のパスと BASE_PATH が食い違っていないか確かめる。食い違うと canonical・og:image・sitemap が
 * 別のページを指してしまうので、ビルドとサーバー起動を止める。問題なければ null。
 */
export function siteUrlMismatch(siteUrl: URL | null, base: string): string | null {
  if (!siteUrl || siteUrl.pathname === base) return null;
  return `SITE_URL のパス（${siteUrl.pathname}）が BASE_PATH（${base}）と一致しません`;
}
