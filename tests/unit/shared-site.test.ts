import { describe, expect, it } from 'vitest';
import {
  normalizeBasePath,
  normalizeSiteUrl,
  SITE,
  siteUrlMismatch,
} from '../../src/shared/site.ts';

describe('normalizeSiteUrl', () => {
  it.each([
    ['https://example.com', 'https://example.com/'],
    ['https://example.com/', 'https://example.com/'],
    ['https://example.com/sanshin', 'https://example.com/sanshin/'],
    ['https://example.com/sanshin/', 'https://example.com/sanshin/'],
    ['http://localhost:4321', 'http://localhost:4321/'],
    ['  https://example.com/a  ', 'https://example.com/a/'],
    ['HTTPS://EXAMPLE.COM/A', 'https://example.com/A/'],
  ])('%j → %s', (raw, expected) => {
    expect(normalizeSiteUrl(raw)?.href).toBe(expected);
  });

  it('クエリとハッシュを取り除く', () => {
    expect(normalizeSiteUrl('https://example.com/app?utm=1#top')?.href).toBe(
      'https://example.com/app/',
    );
    expect(normalizeSiteUrl('https://example.com/?a=b')?.href).toBe('https://example.com/');
    expect(normalizeSiteUrl('https://example.com/#x')?.href).toBe('https://example.com/');
  });

  it('URL オブジェクトを返す', () => {
    expect(normalizeSiteUrl('https://example.com')).toBeInstanceOf(URL);
  });

  it.each([undefined, null, ''])('未設定（%j）なら null', (raw) => {
    expect(normalizeSiteUrl(raw)).toBeNull();
  });

  it.each([
    'ftp://example.com/',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'data:text/html,hi',
    'mailto:a@example.com',
  ])('http(s) 以外（%s）は null', (raw) => {
    expect(normalizeSiteUrl(raw)).toBeNull();
  });

  it.each(['example.com', '/sanshin/', 'not a url', 'https://', '   '])(
    '不正な値（%j）は null',
    (raw) => {
      expect(normalizeSiteUrl(raw)).toBeNull();
    },
  );
});

describe('normalizeBasePath', () => {
  it.each([
    [undefined, '/'],
    [null, '/'],
    ['', '/'],
    ['   ', '/'],
    ['/', '/'],
    ['sub', '/sub/'],
    ['/sub', '/sub/'],
    ['sub/', '/sub/'],
    ['/sub/', '/sub/'],
    ['  /sub/  ', '/sub/'],
    ['//sub//dir//', '/sub/dir/'],
    ['a/b/c', '/a/b/c/'],
    ['/lab/sanshin', '/lab/sanshin/'],
    // 英数字と - _ . ~ は使える。'..' も区切りの一部でなければ普通の名前
    ['/my-app_v2.0~beta/', '/my-app_v2.0~beta/'],
    ['/a..b/', '/a..b/'],
    ['/.well/', '/.well/'],
    ['/v1./', '/v1./'],
  ])('%j → %s', (raw, expected) => {
    expect(normalizeBasePath(raw)).toBe(expected);
  });

  it.each(['..', '/../', '/sub/../etc', '.', '/./', '/sub/./x', '/.../'])(
    "'.' だけからなる区切り（%j）は例外",
    (raw) => {
      expect(() => normalizeBasePath(raw)).toThrow(/BASE_PATH/);
    },
  );

  it.each([
    ['/:param/', ':'],
    ['/sub/*', '*'],
    ['/a%2e%2e/', '%'],
    ['/my app/', '空白'],
    ['/"sub"/', '"'],
    ["/it's/", "'"],
    ['/<script>/', '<'],
    ['/a>b/', '>'],
    ['/a?b/', '?'],
    ['/a#b/', '#'],
    ['/a&b/', '&'],
    ['/三線/', '英数字以外'],
  ])('%j は例外（%s を含む）', (raw) => {
    expect(() => normalizeBasePath(raw)).toThrow(/BASE_PATH/);
  });

  it('例外のメッセージに使える文字と元の値を含める', () => {
    expect(() => normalizeBasePath(' /a b/ ')).toThrow(
      'BASE_PATH には英数字と - _ . ~ からなるパスだけを指定できます: /a b/',
    );
  });

  it.each(['\\sub', '/sub\\dir/'])('バックスラッシュを含む値（%j）は例外', (raw) => {
    expect(() => normalizeBasePath(raw)).toThrow(/BASE_PATH/);
  });

  it.each(['https://example.com/sub/', 'http://x/', 'javascript:alert(1)', 'C:/sub'])(
    '絶対 URL・スキーム付きの値（%j）は例外',
    (raw) => {
      expect(() => normalizeBasePath(raw)).toThrow(/BASE_PATH/);
    },
  );

  it('必ず / で始まり / で終わる', () => {
    for (const raw of ['x', '/x', 'x/', 'x/y', '/x/y/']) {
      const base = normalizeBasePath(raw);
      expect(base.startsWith('/')).toBe(true);
      expect(base.endsWith('/')).toBe(true);
      expect(base).not.toContain('//');
    }
  });
});

describe('siteUrlMismatch', () => {
  it('SITE_URL が未設定なら null（確かめようがない）', () => {
    expect(siteUrlMismatch(null, '/')).toBeNull();
    expect(siteUrlMismatch(null, '/sub/')).toBeNull();
  });

  it.each([
    ['https://example.com/', '/'],
    ['https://example.com/lab/sanshin/', '/lab/sanshin/'],
  ])('%s と %s は一致するので null', (siteUrl, base) => {
    expect(siteUrlMismatch(new URL(siteUrl), base)).toBeNull();
  });

  it('normalizeSiteUrl・normalizeBasePath を通した値どうしなら、書き方の揺れは問題にしない', () => {
    const siteUrl = normalizeSiteUrl('https://example.com/lab/sanshin');
    expect(siteUrlMismatch(siteUrl, normalizeBasePath('lab/sanshin'))).toBeNull();
  });

  it.each([
    ['https://example.com/', '/sub/'],
    ['https://example.com/sub/', '/'],
    ['https://example.com/a/', '/b/'],
    ['https://example.com/lab/sanshin/', '/sanshin/'],
  ])('%s と %s は食い違うのでメッセージを返す', (siteUrl, base) => {
    const message = siteUrlMismatch(new URL(siteUrl), base);
    expect(message).toBe(
      `SITE_URL のパス（${new URL(siteUrl).pathname}）が BASE_PATH（${base}）と一致しません`,
    );
  });
});

describe('SITE', () => {
  it('manifest・head が使う基本情報がそろっている', () => {
    expect(SITE.lang).toBe('ja');
    expect(SITE.name).toBe('HTML5 三線');
    expect(SITE.description.length).toBeGreaterThan(50);
    expect(SITE.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(SITE.themeColor).toMatch(/^#[0-9a-f]{6}$/i);
    expect(SITE.ogImage).not.toMatch(/^\//);
    expect(SITE.ogImageWidth).toBe(1200);
    expect(SITE.ogImageHeight).toBe(630);
  });

  it('keywords は持たない（meta keywords は検索エンジンに使われないため廃止）', () => {
    expect(Object.hasOwn(SITE, 'keywords')).toBe(false);
  });
});
