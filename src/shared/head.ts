/**
 * index.html の <head> に入れる SEO 関連のタグを組み立てる（ビルド時に使う純粋関数）。
 *
 * canonical・og:url・og:image は絶対 URL が必要なため、公開 URL（SITE_URL）が
 * 分からないときは canonical と og:url を出さず、og:image は相対パスにする。
 */
import { escapeHtml } from './html.ts';
import { SITE } from './site.ts';

export interface HeadOptions {
  /** 公開 URL（末尾 `/`）。null なら絶対 URL を使うタグを省く */
  readonly siteUrl: URL | null;
  /** Vite の base（`/` または `/sub/`） */
  readonly base: string;
  /** Content-Security-Policy を meta タグで入れる（本番ビルドのみ。開発サーバーはインラインのスタイルを使う） */
  readonly csp?: string | null;
}

/**
 * 本番の Content-Security-Policy。静的ホスティングでもヘッダーを設定せずに効くよう meta タグで入れる
 * （meta では frame-ancestors が使えないので、必要ならホスティング側のヘッダーで足す）。
 * JSON-LD の <script type="application/ld+json"> は実行されないデータなので script-src の対象外。
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "media-src 'self'",
  "font-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

const attr = escapeHtml;

export function structuredData(siteUrl: URL | null): Record<string, unknown> {
  const data: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name: SITE.name,
    alternateName: ['三線', 'さんしん', 'Sanshin'],
    description: SITE.description,
    applicationCategory: 'MultimediaApplication',
    operatingSystem: 'Any',
    browserRequirements: 'Requires JavaScript and the Web Audio API.',
    inLanguage: SITE.lang,
    isAccessibleForFree: true,
    softwareVersion: SITE.version,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'JPY' },
    author: { '@type': 'Person', name: SITE.author, url: SITE.authorUrl },
  };
  if (siteUrl) {
    data.url = siteUrl.href;
    data.image = new URL(SITE.ogImage, siteUrl).href;
  }
  return data;
}

/** `</script>` などで JSON-LD のブロックを抜けられないようにする */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}

export function renderHead({ siteUrl, base, csp = null }: HeadOptions): string {
  // OGP の画像は絶対 URL でないとクローラーが無視するため、公開 URL が分からなければ出さない
  const ogImage = siteUrl ? new URL(SITE.ogImage, siteUrl).href : null;
  const tags = [
    csp ? `<meta http-equiv="Content-Security-Policy" content="${attr(csp)}">` : '',
    `<title>${escapeHtml(SITE.name)} - ブラウザで弾ける三線</title>`,
    `<meta name="description" content="${attr(SITE.description)}">`,
    `<meta name="author" content="${attr(SITE.author)}">`,
    `<meta name="theme-color" content="${attr(SITE.themeColor)}">`,
    `<meta name="color-scheme" content="dark">`,
    `<meta name="format-detection" content="telephone=no,address=no,email=no">`,
    `<meta name="mobile-web-app-capable" content="yes">`,
    `<meta name="apple-mobile-web-app-capable" content="yes">`,
    `<meta name="apple-mobile-web-app-title" content="${attr(SITE.shortName)}">`,
    // black だと、ホーム画面から起動したときに描画が画面の最上部から始まるのに、
    // safe-area-inset-top が 0・100dvh がステータスバー分短いままになり、全体が上にずれる。
    // black-translucent で画面全体を描画領域にし、上端の余白は CSS（.app の padding-top）で取る
    `<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">`,
    `<link rel="icon" href="${base}icons/favicon-48.png" sizes="48x48" type="image/png">`,
    `<link rel="apple-touch-icon" href="${base}icons/apple-touch-icon.png">`,
    siteUrl ? `<link rel="canonical" href="${attr(siteUrl.href)}">` : '',
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="${attr(SITE.name)}">`,
    `<meta property="og:title" content="${attr(SITE.name)}">`,
    `<meta property="og:description" content="${attr(SITE.description)}">`,
    `<meta property="og:locale" content="${attr(SITE.locale)}">`,
    siteUrl ? `<meta property="og:url" content="${attr(siteUrl.href)}">` : '',
    ...(ogImage
      ? [
          `<meta property="og:image" content="${attr(ogImage)}">`,
          `<meta property="og:image:width" content="${SITE.ogImageWidth}">`,
          `<meta property="og:image:height" content="${SITE.ogImageHeight}">`,
          `<meta property="og:image:alt" content="${attr(`${SITE.name} のタイトルと三線の棹`)}">`,
        ]
      : []),
    `<meta name="twitter:card" content="${ogImage ? 'summary_large_image' : 'summary'}">`,
    `<script type="application/ld+json">${serializeJsonLd(structuredData(siteUrl))}</script>`,
  ];
  return tags.filter(Boolean).join('\n    ');
}
