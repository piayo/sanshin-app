import { defineConfig, loadEnv, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { DEFAULT_TUNING } from './src/app/music/tunings.ts';
import { renderIntoTemplate } from './src/app/ui/markup.ts';
import { robotsTxt, sitemapXml } from './src/shared/seo.ts';
import { CONTENT_SECURITY_POLICY, renderHead } from './src/shared/head.ts';
import { normalizeBasePath, normalizeSiteUrl, SITE, siteUrlMismatch } from './src/shared/site.ts';

/**
 * index.html の目印（<!--app:...-->）に、盤面・メタ情報・版数を埋め込む。
 * 開発サーバーでもビルドでも同じ結果になる。
 */
function sanshinHtml(siteUrl: URL | null, base: string): Plugin {
  let isBuild = false;
  return {
    name: 'sanshin:html',
    configResolved(config) {
      isBuild = config.command === 'build';
    },
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        const csp = isBuild ? CONTENT_SECURITY_POLICY : null;
        const withHead = html
          .replace('<!--app:head-->', () => renderHead({ siteUrl, base, csp }))
          .replace('<!--app:version-->', () => SITE.version);
        return renderIntoTemplate(withHead, DEFAULT_TUNING);
      },
    },
  };
}

/** robots.txt と sitemap.xml を静的ファイルとして出力する（静的ホスティング向け） */
function seoFiles(siteUrl: URL | null): Plugin {
  return {
    name: 'sanshin:seo-files',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: robotsTxt(siteUrl) });
      // 再現可能なビルドのため、SOURCE_DATE_EPOCH があればその日時を使う
      const epoch = Number(process.env.SOURCE_DATE_EPOCH);
      const sitemap = sitemapXml(
        siteUrl,
        Number.isFinite(epoch) ? new Date(epoch * 1000) : new Date(),
      );
      if (sitemap) {
        this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: sitemap });
      } else {
        this.warn('SITE_URL が未設定のため sitemap.xml・canonical・og:url を出力しません');
      }
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const siteUrl = normalizeSiteUrl(env.SITE_URL);
  const base = normalizeBasePath(env.BASE_PATH);
  const mismatch = siteUrlMismatch(siteUrl, base);
  if (mismatch) throw new Error(mismatch);

  return {
    base,
    build: {
      target: 'es2022',
      // 音源は fetch で読むため、インライン化（data URL）させない
      assetsInlineLimit: 0,
    },
    plugins: [
      sanshinHtml(siteUrl, base),
      seoFiles(siteUrl),
      VitePWA({
        registerType: 'prompt',
        injectRegister: null,
        // マニフェストのアイコンを自動でプリキャッシュに足さない（globIgnores が効かなくなるため）
        includeManifestIcons: false,
        includeAssets: [],
        manifest: {
          id: base,
          name: SITE.name,
          short_name: SITE.shortName,
          description: SITE.description,
          lang: SITE.lang,
          dir: 'ltr',
          start_url: base,
          scope: base,
          display: 'standalone',
          orientation: 'portrait',
          theme_color: SITE.themeColor,
          background_color: SITE.backgroundColor,
          categories: ['music', 'entertainment', 'education'],
          icons: [
            { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
            { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
            {
              src: 'icons/maskable-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          // アプリ本体・音源・画像をすべてプリキャッシュする（初回表示後はオフラインで動く）。
          // 音源は Cache Storage にバイナリのまま入るので、base64 化して IndexedDB に入れる必要はない。
          globPatterns: ['**/*.{js,css,html,mp3,webp,png}'],
          // OGP 画像（SNS のクローラー向け）と 512px アイコン（インストール時にしか使わない）は除く
          globIgnores: ['images/og.png', 'icons/icon-512.png', 'icons/maskable-512.png'],
          navigateFallback: 'index.html',
          navigateFallbackDenylist: [/\/robots\.txt$/, /\/sitemap\.xml$/, /\/healthz$/],
          cleanupOutdatedCaches: true,
          clientsClaim: false,
          skipWaiting: false,
        },
      }),
    ],
  };
});
