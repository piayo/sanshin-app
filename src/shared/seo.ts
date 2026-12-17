/**
 * robots.txt と sitemap.xml の中身。ビルド時に静的ファイルとして出力する（vite.config.ts）。
 */
import { escapeHtml } from './html.ts';

export function robotsTxt(siteUrl: URL | null): string {
  const lines = ['User-agent: *', 'Allow: /'];
  if (siteUrl) lines.push('', `Sitemap: ${new URL('sitemap.xml', siteUrl).href}`);
  return `${lines.join('\n')}\n`;
}

/** 公開 URL が分からないときは null（sitemap は絶対 URL が必須のため出さない） */
export function sitemapXml(siteUrl: URL | null, lastModified: Date): string | null {
  if (!siteUrl) return null;
  const lastmod = lastModified.toISOString().slice(0, 10);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    '  <url>',
    `    <loc>${escapeHtml(siteUrl.href)}</loc>`,
    `    <lastmod>${lastmod}</lastmod>`,
    '  </url>',
    '</urlset>',
    '',
  ].join('\n');
}
