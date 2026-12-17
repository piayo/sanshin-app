import { describe, expect, it } from 'vitest';
import { robotsTxt, sitemapXml } from '../../src/shared/seo.ts';

describe('robotsTxt', () => {
  it('公開 URL がなければ全許可だけを出す', () => {
    expect(robotsTxt(null)).toBe('User-agent: *\nAllow: /\n');
  });

  it('公開 URL があれば Sitemap 行を絶対 URL で出す', () => {
    expect(robotsTxt(new URL('https://example.com/'))).toBe(
      'User-agent: *\nAllow: /\n\nSitemap: https://example.com/sitemap.xml\n',
    );
  });

  it('サブディレクトリの公開 URL では、その配下の sitemap.xml を指す', () => {
    expect(robotsTxt(new URL('https://example.com/lab/sanshin/'))).toContain(
      'Sitemap: https://example.com/lab/sanshin/sitemap.xml',
    );
  });

  it('末尾は改行で終わる', () => {
    expect(robotsTxt(null).endsWith('\n')).toBe(true);
    expect(robotsTxt(new URL('https://example.com/')).endsWith('\n')).toBe(true);
  });
});

describe('sitemapXml', () => {
  it('公開 URL がなければ null（sitemap は絶対 URL が必須）', () => {
    expect(sitemapXml(null, new Date())).toBeNull();
  });

  it('URL と最終更新日（YYYY-MM-DD）を出す', () => {
    const xml = sitemapXml(new URL('https://example.com/'), new Date('2026-12-16T12:34:56Z'));
    expect(xml).toBe(
      [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        '  <url>',
        '    <loc>https://example.com/</loc>',
        '    <lastmod>2026-12-16</lastmod>',
        '  </url>',
        '</urlset>',
        '',
      ].join('\n'),
    );
  });

  it('lastmod は UTC の日付（W3C Datetime の日付形式）', () => {
    // 日本時間では 1 月 1 日だが、UTC では前年の 12 月 31 日
    const xml = sitemapXml(new URL('https://example.com/'), new Date('2027-01-01T08:00:00+09:00'));
    expect(xml).toContain('<lastmod>2026-12-31</lastmod>');
    expect(xml).toMatch(/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/);
  });

  it('URL 中の & などを XML エスケープする', () => {
    const url = new URL('https://example.com/a&b/');
    const xml = sitemapXml(url, new Date('2026-01-01T00:00:00Z')) ?? '';
    expect(xml).toContain('<loc>https://example.com/a&amp;b/</loc>');
    expect(xml).not.toMatch(/&(?!amp;|lt;|gt;|quot;|#39;)/);
  });

  it("URL 中の ' もエスケープする", () => {
    const xml = sitemapXml(new URL("https://example.com/it's/"), new Date(0)) ?? '';
    expect(xml).toContain('<loc>https://example.com/it&#39;s/</loc>');
  });

  it('不正な日時では例外になる（ビルド・起動時に気づけるように）', () => {
    expect(() => sitemapXml(new URL('https://example.com/'), new Date(Number.NaN))).toThrow(
      RangeError,
    );
  });
});
