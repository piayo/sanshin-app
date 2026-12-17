// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import {
  CONTENT_SECURITY_POLICY,
  renderHead,
  serializeJsonLd,
  structuredData,
} from '../../src/shared/head.ts';
import { SITE } from '../../src/shared/site.ts';

/** 出力を実際に DOM として解釈し、タグ単位で確かめる */
function parseHead(html: string): Document {
  const doc = document.implementation.createHTMLDocument('');
  doc.head.innerHTML = html;
  return doc;
}

function meta(doc: Document, selector: string): string | null {
  return doc.head.querySelector(selector)?.getAttribute('content') ?? null;
}

describe('renderHead（公開 URL あり）', () => {
  const siteUrl = new URL('https://example.com/sanshin/');
  const html = renderHead({ siteUrl, base: '/sanshin/' });
  const doc = parseHead(html);

  it('title と description', () => {
    expect(doc.head.querySelector('title')?.textContent).toBe(
      `${SITE.name} - ブラウザで弾ける三線`,
    );
    expect(meta(doc, 'meta[name="description"]')).toBe(SITE.description);
  });

  it('canonical と og:url に公開 URL を出す', () => {
    expect(doc.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
      'https://example.com/sanshin/',
    );
    expect(meta(doc, 'meta[property="og:url"]')).toBe('https://example.com/sanshin/');
  });

  it('og:image は絶対 URL', () => {
    expect(meta(doc, 'meta[property="og:image"]')).toBe(
      'https://example.com/sanshin/images/og.png',
    );
    expect(meta(doc, 'meta[property="og:image:width"]')).toBe(String(SITE.ogImageWidth));
    expect(meta(doc, 'meta[property="og:image:height"]')).toBe(String(SITE.ogImageHeight));
    expect(meta(doc, 'meta[property="og:image:alt"]')).toBe(`${SITE.name} のタイトルと三線の棹`);
  });

  it('OGP・Twitter カードの基本タグ', () => {
    expect(meta(doc, 'meta[property="og:type"]')).toBe('website');
    expect(meta(doc, 'meta[property="og:title"]')).toBe(SITE.name);
    expect(meta(doc, 'meta[property="og:site_name"]')).toBe(SITE.name);
    expect(meta(doc, 'meta[property="og:description"]')).toBe(SITE.description);
    expect(meta(doc, 'meta[property="og:locale"]')).toBe('ja_JP');
    expect(meta(doc, 'meta[name="twitter:card"]')).toBe('summary_large_image');
    expect(meta(doc, 'meta[name="theme-color"]')).toBe(SITE.themeColor);
  });

  it('アイコンは base からのパス', () => {
    expect(doc.head.querySelector('link[rel="icon"]')?.getAttribute('href')).toBe(
      '/sanshin/icons/favicon-48.png',
    );
    expect(doc.head.querySelector('link[rel="apple-touch-icon"]')?.getAttribute('href')).toBe(
      '/sanshin/icons/apple-touch-icon.png',
    );
  });

  it('JSON-LD に URL と画像を含める', () => {
    const script = doc.head.querySelector('script[type="application/ld+json"]');
    const data = JSON.parse(script?.textContent ?? '') as Record<string, unknown>;
    expect(data['@type']).toBe('WebApplication');
    expect(data.url).toBe('https://example.com/sanshin/');
    expect(data.image).toBe('https://example.com/sanshin/images/og.png');
  });

  it('空のタグ（空行）を出さない', () => {
    expect(html).not.toMatch(/\n\s*\n/);
  });
});

describe('renderHead（公開 URL なし）', () => {
  const html = renderHead({ siteUrl: null, base: '/' });
  const doc = parseHead(html);

  it('canonical と og:url を出さない', () => {
    expect(doc.head.querySelector('link[rel="canonical"]')).toBeNull();
    expect(doc.head.querySelector('meta[property="og:url"]')).toBeNull();
  });

  // 相対パスの og:image はクローラーに無視されるため、出さない
  it('og:image とその幅・高さ・代替テキストを出さない', () => {
    for (const property of ['og:image', 'og:image:width', 'og:image:height', 'og:image:alt']) {
      expect(doc.head.querySelector(`meta[property="${property}"]`)).toBeNull();
    }
    const sub = parseHead(renderHead({ siteUrl: null, base: '/sub/' }));
    expect(sub.head.querySelector('meta[property^="og:image"]')).toBeNull();
  });

  it('画像がないので twitter:card は summary', () => {
    expect(meta(doc, 'meta[name="twitter:card"]')).toBe('summary');
  });

  it('og:image 以外の OGP は出す', () => {
    expect(meta(doc, 'meta[property="og:type"]')).toBe('website');
    expect(meta(doc, 'meta[property="og:title"]')).toBe(SITE.name);
    expect(meta(doc, 'meta[property="og:description"]')).toBe(SITE.description);
  });

  it('JSON-LD に URL と画像を含めない', () => {
    const script = doc.head.querySelector('script[type="application/ld+json"]');
    const data = JSON.parse(script?.textContent ?? '') as Record<string, unknown>;
    expect(data).not.toHaveProperty('url');
    expect(data).not.toHaveProperty('image');
  });

  it('空のタグ（空行）を出さない', () => {
    expect(html).not.toMatch(/\n\s*\n/);
  });
});

function cspMeta(doc: Document): Element[] {
  return [...doc.head.querySelectorAll('meta[http-equiv="Content-Security-Policy"]')];
}

describe('renderHead（Content-Security-Policy）', () => {
  it('csp を渡さなければ CSP の meta タグを出さない（開発サーバー向け）', () => {
    expect(cspMeta(parseHead(renderHead({ siteUrl: null, base: '/' })))).toHaveLength(0);
    expect(cspMeta(parseHead(renderHead({ siteUrl: null, base: '/', csp: null })))).toHaveLength(0);
    expect(cspMeta(parseHead(renderHead({ siteUrl: null, base: '/', csp: '' })))).toHaveLength(0);
  });

  it('csp を渡すと meta タグで出す', () => {
    const doc = parseHead(renderHead({ siteUrl: null, base: '/', csp: CONTENT_SECURITY_POLICY }));
    const tags = cspMeta(doc);
    expect(tags).toHaveLength(1);
    expect(tags[0]?.getAttribute('content')).toBe(CONTENT_SECURITY_POLICY);
  });

  it('CSP の meta タグは head の先頭に置く（後に続くタグすべてに効かせるため）', () => {
    const html = renderHead({ siteUrl: null, base: '/', csp: CONTENT_SECURITY_POLICY });
    expect(html.startsWith('<meta http-equiv="Content-Security-Policy"')).toBe(true);
  });

  it('csp の値は属性値としてエスケープする', () => {
    const html = renderHead({ siteUrl: null, base: '/', csp: `default-src 'self'"><script>` });
    expect(html).toContain(`content="default-src &#39;self&#39;&quot;&gt;&lt;script&gt;"`);
    const doc = parseHead(html);
    expect(doc.head.querySelectorAll('script')).toHaveLength(1);
    expect(cspMeta(doc)[0]?.getAttribute('content')).toBe(`default-src 'self'"><script>`);
  });
});

describe('CONTENT_SECURITY_POLICY', () => {
  const directives = new Map(
    CONTENT_SECURITY_POLICY.split(';').map((d) => {
      const [name = '', ...values] = d.trim().split(/\s+/);
      return [name, values] as const;
    }),
  );

  it('既定は同一オリジンだけ', () => {
    expect(directives.get('default-src')).toEqual(["'self'"]);
  });

  it("インラインのスクリプトとスタイルを許さない（'unsafe-inline' や 'unsafe-eval' を含まない）", () => {
    expect(CONTENT_SECURITY_POLICY).not.toContain('unsafe-');
    expect(directives.get('script-src')).toEqual(["'self'"]);
    expect(directives.get('style-src')).toEqual(["'self'"]);
  });

  it('Service Worker・マニフェスト・音源の取得を自オリジンで許す', () => {
    expect(directives.get('worker-src')).toEqual(["'self'"]);
    expect(directives.get('manifest-src')).toEqual(["'self'"]);
    expect(directives.get('connect-src')).toEqual(["'self'"]);
    expect(directives.get('media-src')).toEqual(["'self'"]);
  });

  it('object と base を締める', () => {
    expect(directives.get('object-src')).toEqual(["'none'"]);
    expect(directives.get('base-uri')).toEqual(["'self'"]);
    expect(directives.get('form-action')).toEqual(["'self'"]);
  });

  it('meta タグでは無効な frame-ancestors などを含まない', () => {
    for (const name of ['frame-ancestors', 'report-uri', 'sandbox']) {
      expect(directives.has(name)).toBe(false);
    }
  });

  it('同じディレクティブを重ねて書かない', () => {
    expect(directives.size).toBe(CONTENT_SECURITY_POLICY.split(';').length);
  });
});

describe('renderHead（エスケープ）', () => {
  it('公開 URL 中の & や " を属性値としてエスケープする', () => {
    const siteUrl = new URL('https://example.com/a&b/');
    const html = renderHead({ siteUrl, base: '/' });
    expect(html).toContain('<link rel="canonical" href="https://example.com/a&amp;b/">');
    expect(html).toContain('<meta property="og:url" content="https://example.com/a&amp;b/">');
    expect(html).toContain(
      '<meta property="og:image" content="https://example.com/a&amp;b/images/og.png">',
    );
    // DOM として解釈すると元の値に戻る
    const doc = parseHead(html);
    expect(doc.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
      'https://example.com/a&b/',
    );
  });

  it('公開 URL 中の文字で属性から抜け出せない', () => {
    // URL パーサーは " < > をパーセントエンコードするが、' はそのまま残る
    const siteUrl = new URL(`https://example.com/x'y/`);
    const html = renderHead({ siteUrl, base: '/' });
    const doc = parseHead(html);
    expect(doc.head.querySelectorAll('link[rel="canonical"]')).toHaveLength(1);
    expect(doc.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
      siteUrl.href,
    );
    expect(doc.head.querySelectorAll('script')).toHaveLength(1);
  });

  it('JSON-LD の中に生の < > & を含めない', () => {
    const html = renderHead({ siteUrl: new URL('https://example.com/a&b/'), base: '/' });
    const json = /<script type="application\/ld\+json">(.*)<\/script>/.exec(html)?.[1] ?? '';
    expect(json).not.toMatch(/[<>&]/);
    expect((JSON.parse(json) as { url: string }).url).toBe('https://example.com/a&b/');
  });
});

describe('serializeJsonLd', () => {
  it('</script> で script 要素を抜けられない', () => {
    const out = serializeJsonLd({ name: '</script><script>alert(1)</script>' });
    expect(out).not.toContain('</script>');
    expect(out).not.toMatch(/[<>]/);
    expect(out).toContain('\\u003c/script\\u003e');
  });

  it('<!-- や & もエスケープする', () => {
    const out = serializeJsonLd({ a: '<!-- x -->', b: 'A&B' });
    expect(out).not.toMatch(/[<>&]/);
  });

  it('エスケープしても JSON として元の値に戻る', () => {
    const data = { name: '</script>&<!--', nested: { list: ['<', '>', '&'] }, n: 1 };
    expect(JSON.parse(serializeJsonLd(data))).toEqual(data);
  });

  it('HTML として埋め込んでも script の中身が壊れない', () => {
    const data = { name: '</script><img src=x onerror=alert(1)>' };
    const doc = parseHead(`<script type="application/ld+json">${serializeJsonLd(data)}</script>`);
    const scripts = doc.head.querySelectorAll('script');
    expect(scripts).toHaveLength(1);
    expect(doc.head.querySelector('img')).toBeNull();
    expect(JSON.parse(scripts[0]?.textContent ?? '')).toEqual(data);
  });
});

describe('structuredData', () => {
  it('WebApplication として必要な項目を持つ', () => {
    const data = structuredData(null);
    expect(data).toMatchObject({
      '@context': 'https://schema.org',
      '@type': 'WebApplication',
      name: SITE.name,
      description: SITE.description,
      applicationCategory: 'MultimediaApplication',
      operatingSystem: 'Any',
      inLanguage: 'ja',
      isAccessibleForFree: true,
      softwareVersion: SITE.version,
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'JPY' },
      author: { '@type': 'Person', name: SITE.author, url: SITE.authorUrl },
    });
  });

  it('公開 URL がなければ url と image を含めない', () => {
    const data = structuredData(null);
    expect(data).not.toHaveProperty('url');
    expect(data).not.toHaveProperty('image');
  });

  it('公開 URL があれば url と image を絶対 URL で含める', () => {
    const data = structuredData(new URL('https://example.com/sub/'));
    expect(data.url).toBe('https://example.com/sub/');
    expect(data.image).toBe('https://example.com/sub/images/og.png');
  });

  it('呼ぶたびに新しいオブジェクトを返す（共有状態を持たない）', () => {
    const a = structuredData(null);
    a.name = 'changed';
    expect(structuredData(null).name).toBe(SITE.name);
  });
});
