/**
 * E2E・手元確認用のモックサーバー（tests/mock-server/app.ts）のテスト。
 *
 * モックサーバーは本番では使わないが、E2E テストの前提（キャッシュ方針・サブディレクトリ配信・
 * 障害の再現）を担うので、ここで振る舞いを固定しておく。
 *
 * 一時ディレクトリに dist/ 相当のファイルを置き、app.request() で検証する。
 * serveStatic の root はカレントディレクトリからの相対パスで渡す必要がある（node.ts と同じ）。
 * パストラバーサルは、URL の正規化を経ない「生のリクエストパス」でも確かめるため、
 * 実際に @hono/node-server で待ち受けて node:http から送る。
 */
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { serve, type ServerType } from '@hono/node-server';
import type { Hono } from 'hono';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  cacheControlFor,
  createMockServer,
  IMMUTABLE,
  type MockServerOptions,
  REVALIDATE,
  SHORT,
} from '../mock-server/app.ts';

const SECRET = 'TOP-SECRET-OUTSIDE-ROOT';
const AUDIO_BYTES = [0xff, 0xfb, 0x90, 0x00];
/** Vite がハッシュ付きで出力する音源のパス */
const AUDIO = '/assets/sanshin-Ab12Cd.mp3';
/** 配信ファイルの更新日時（秒単位。HTTP の日時は秒までしか表せない） */
const MTIME = new Date('2026-03-04T05:06:07Z');

let workDir: string;
/** process.cwd() からの相対パス */
let root: string;

beforeAll(async () => {
  workDir = await mkdtemp(join(tmpdir(), 'sanshin-app-test-'));
  const dist = join(workDir, 'dist');
  await mkdir(join(dist, 'assets'), { recursive: true });
  await mkdir(join(dist, 'images'), { recursive: true });
  const files: [string, string | Buffer][] = [
    ['index.html', '<!doctype html><title>INDEX</title>'],
    ['sw.js', 'self.addEventListener("fetch", () => {});'],
    ['workbox-abc123.js', '/* workbox */'],
    ['manifest.webmanifest', '{"name":"test"}'],
    ['robots.txt', 'User-agent: *\nAllow: /\n'],
    ['assets/x-abc.js', 'console.log("x");'],
    [AUDIO.slice(1), Buffer.from(AUDIO_BYTES)],
    ['images/neck.webp', Buffer.from([0x52, 0x49, 0x46, 0x46])],
  ];
  await Promise.all(
    files.map(async ([path, body]) => {
      await writeFile(join(dist, path), body);
      await utimes(join(dist, path), MTIME, MTIME);
    }),
  );
  // root の外に置いた、配信されてはいけないファイル
  await writeFile(join(workDir, 'secret.txt'), SECRET);
  root = relative(process.cwd(), dist);
});

afterAll(async () => {
  await rm(workDir, { recursive: true, force: true });
});

afterEach(() => {
  vi.useRealTimers();
});

function makeApp(overrides: Partial<MockServerOptions> = {}): Hono {
  return createMockServer({ root, basePath: '/', ...overrides });
}

function sub(): Hono {
  return makeApp({ basePath: '/sub/' });
}

function withCookie(cookie: string, init: RequestInit = {}): RequestInit {
  return { ...init, headers: { ...init.headers, Cookie: cookie } };
}

describe('cacheControlFor', () => {
  it('3 種類の値（docs/PLAN.md の推奨設定と同じ）', () => {
    expect(IMMUTABLE).toBe('public, max-age=31536000, immutable');
    expect(REVALIDATE).toBe('no-cache');
    expect(SHORT).toBe('public, max-age=3600, stale-while-revalidate=86400');
  });

  it.each([
    ['assets/x-abc.js', IMMUTABLE],
    ['/assets/x-abc.js', IMMUTABLE],
    ['//assets/index-123.css', IMMUTABLE],
    ['assets/sanshin-Ab12Cd.mp3', IMMUTABLE],
    ['ASSETS/X-ABC.JS', IMMUTABLE],
    ['', REVALIDATE],
    ['/', REVALIDATE],
    ['index.html', REVALIDATE],
    ['/index.html', REVALIDATE],
    ['INDEX.HTML', REVALIDATE],
    ['sub/page.html', REVALIDATE],
    ['sw.js', REVALIDATE],
    ['/sw.js', REVALIDATE],
    ['workbox-abc123.js', REVALIDATE],
    ['manifest.webmanifest', REVALIDATE],
    ['images/neck.webp', SHORT],
    ['icons/icon-192.png', SHORT],
    ['robots.txt', SHORT],
    ['sitemap.xml', SHORT],
    // assets/ 以外にある js はハッシュ付きとは限らない
    ['other.js', SHORT],
    ['sub/sw.js', SHORT],
    ['my-assets/x.js', SHORT],
  ])('%j → %s', (path, expected) => {
    expect(cacheControlFor(path)).toBe(expected);
  });
});

describe('createMockServer: 静的ファイルとキャッシュ', () => {
  it('/ で index.html を no-cache で返す', async () => {
    const res = await makeApp().request('/');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toMatch(/^text\/html/);
    expect(res.headers.get('Cache-Control')).toBe(REVALIDATE);
    expect(await res.text()).toContain('INDEX');
  });

  it('/index.html も no-cache', async () => {
    const res = await makeApp().request('/index.html');
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe(REVALIDATE);
  });

  it('ハッシュ付きの assets/ は 1 年 immutable', async () => {
    const res = await makeApp().request('/assets/x-abc.js');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toMatch(/javascript/);
    expect(res.headers.get('Cache-Control')).toBe(IMMUTABLE);
    expect(await res.text()).toBe('console.log("x");');
  });

  it.each(['/sw.js', '/workbox-abc123.js', '/manifest.webmanifest'])(
    '%s は no-cache（更新をすぐ届ける）',
    async (path) => {
      const res = await makeApp().request(path);
      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toBe(REVALIDATE);
    },
  );

  it.each(['/robots.txt', '/images/neck.webp'])('%s は短めのキャッシュ', async (path) => {
    const res = await makeApp().request(path);
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe(SHORT);
  });

  it('robots.txt はビルドが出力した静的ファイルをそのまま返す', async () => {
    const res = await makeApp().request('/robots.txt');
    expect(res.headers.get('Content-Type')).toMatch(/^text\/plain/);
    expect(await res.text()).toBe('User-agent: *\nAllow: /\n');
  });

  it('ビルドが出力していない sitemap.xml は 404（動的には作らない）', async () => {
    const res = await makeApp().request('/sitemap.xml');
    expect(res.status).toBe(404);
  });

  it('音源は 1 年 immutable で audio/mpeg として返す', async () => {
    const res = await makeApp().request(AUDIO);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('audio/mpeg');
    expect(res.headers.get('Cache-Control')).toBe(IMMUTABLE);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array(AUDIO_BYTES));
  });

  it('Range 指定で音源の一部を返す（Safari のメディア取得向け）', async () => {
    const res = await makeApp().request(AUDIO, { headers: { Range: 'bytes=0-1' } });
    expect(res.status).toBe(206);
    expect(res.headers.get('Content-Range')).toBe('bytes 0-1/4');
  });

  it('HEAD でもヘッダーを返す', async () => {
    const res = await makeApp().request('/assets/x-abc.js', { method: 'HEAD' });
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe(IMMUTABLE);
  });

  it('Last-Modified を付ける', async () => {
    const res = await makeApp().request('/index.html');
    expect(res.headers.get('Last-Modified')).toBe(MTIME.toUTCString());
  });

  it('/healthz は ok を no-store で返す', async () => {
    const res = await makeApp().request('/healthz');
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(await res.text()).toBe('ok');
  });
});

function conditional(since: string, init: RequestInit = {}): RequestInit {
  return { ...init, headers: { ...init.headers, 'If-Modified-Since': since } };
}

describe('createMockServer: If-Modified-Since（304）', () => {
  it('更新日時と同じなら 304 を本文なしで返す', async () => {
    const res = await makeApp().request('/index.html', conditional(MTIME.toUTCString()));
    expect(res.status).toBe(304);
    expect(await res.text()).toBe('');
  });

  it('更新日時より後なら 304', async () => {
    const later = new Date(MTIME.getTime() + 60_000).toUTCString();
    const res = await makeApp().request('/assets/x-abc.js', conditional(later));
    expect(res.status).toBe(304);
  });

  it('304 でも Cache-Control と Last-Modified は残し、本文のヘッダーは外す', async () => {
    const res = await makeApp().request('/assets/x-abc.js', conditional(MTIME.toUTCString()));
    expect(res.headers.get('Cache-Control')).toBe(IMMUTABLE);
    expect(res.headers.get('Last-Modified')).toBe(MTIME.toUTCString());
    // Content-Length はミドルウェアで消しているが、Hono が元の応答のヘッダーを引き継ぐため残る。
    // 304 の Content-Length は 200 のときと同じ値なら許される（RFC 9110 8.6）ので、値だけ確かめる
    expect([null, String('console.log("x");'.length)]).toContain(res.headers.get('Content-Length'));
    expect(res.headers.get('Content-Type')).toBeNull();
    expect(res.headers.get('Content-Encoding')).toBeNull();
  });

  it('更新日時より前なら 200 で本文を返す', async () => {
    const earlier = new Date(MTIME.getTime() - 1000).toUTCString();
    const res = await makeApp().request('/index.html', conditional(earlier));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('INDEX');
  });

  it('秒未満の差は無視する（HTTP の日時は秒単位）', async () => {
    // If-Modified-Since は秒単位なので、ミリ秒を含む更新日時でも同じ秒なら 304
    const res = await makeApp().request(
      '/index.html',
      conditional(new Date(MTIME.getTime() + 999).toUTCString()),
    );
    expect(res.status).toBe(304);
  });

  it('If-None-Match があれば If-Modified-Since は使わない（RFC 9110）', async () => {
    const res = await makeApp().request(
      '/index.html',
      conditional(MTIME.toUTCString(), { headers: { 'If-None-Match': '"x"' } }),
    );
    expect(res.status).toBe(200);
  });

  it.each(['not a date', ''])('不正な日時（%j）なら 200', async (since) => {
    const res = await makeApp().request('/index.html', conditional(since));
    expect(res.status).toBe(200);
  });

  it('HEAD でも 304', async () => {
    const res = await makeApp().request(
      '/index.html',
      conditional(MTIME.toUTCString(), { method: 'HEAD' }),
    );
    expect(res.status).toBe(304);
  });

  it('200 以外（404・Range の 206）は 304 にしない', async () => {
    const app = makeApp();
    expect((await app.request('/no-such-file', conditional(MTIME.toUTCString()))).status).toBe(404);
    const ranged = await app.request(
      AUDIO,
      conditional(MTIME.toUTCString(), { headers: { Range: 'bytes=0-1' } }),
    );
    expect(ranged.status).toBe(206);
  });

  it('Last-Modified のない応答（/healthz）は 304 にしない', async () => {
    const res = await makeApp().request('/healthz', conditional(MTIME.toUTCString()));
    expect(res.status).toBe(200);
  });
});

describe('createMockServer: 404', () => {
  it('存在しないパスは日本語の 404 ページを no-store で返す', async () => {
    const res = await makeApp().request('/no-such-page');
    expect(res.status).toBe(404);
    expect(res.headers.get('Content-Type')).toMatch(/^text\/html/);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    const body = await res.text();
    expect(body).toContain('lang="ja"');
    expect(body).toContain('ページが見つかりません');
  });

  it('POST は静的ファイルとして扱わない', async () => {
    const res = await makeApp().request('/index.html', { method: 'POST' });
    expect(res.status).toBe(404);
  });
});

describe('createMockServer: BASE_PATH 配下での配信', () => {
  it('/sub/ で index.html を返す', async () => {
    const res = await sub().request('/sub/');
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe(REVALIDATE);
    expect(await res.text()).toContain('INDEX');
  });

  it('/sub は /sub/ へ 301 でリダイレクトする', async () => {
    const res = await sub().request('/sub');
    expect(res.status).toBe(301);
    expect(res.headers.get('Location')).toBe('/sub/');
  });

  it('リダイレクトでもクエリを保つ', async () => {
    const res = await sub().request('/sub?source=pwa&x=1');
    expect(res.status).toBe(301);
    expect(res.headers.get('Location')).toBe('/sub/?source=pwa&x=1');
  });

  it('/sub/ 配下のファイルに正しいキャッシュ方針を付ける（base を除いた相対パスで判定する）', async () => {
    const app = sub();
    expect((await app.request('/sub/assets/x-abc.js')).headers.get('Cache-Control')).toBe(
      IMMUTABLE,
    );
    expect((await app.request(`/sub${AUDIO}`)).headers.get('Cache-Control')).toBe(IMMUTABLE);
    expect((await app.request('/sub/sw.js')).headers.get('Cache-Control')).toBe(REVALIDATE);
    expect((await app.request('/sub/robots.txt')).headers.get('Cache-Control')).toBe(SHORT);
  });

  it('healthz も /sub/ 配下で返す', async () => {
    expect(await (await sub().request('/sub/healthz')).text()).toBe('ok');
  });

  it('階層の深い base でも配信できる', async () => {
    const app = makeApp({ basePath: '/lab/sanshin/' });
    expect((await app.request('/lab/sanshin/')).status).toBe(200);
    expect((await app.request('/lab/sanshin/assets/x-abc.js')).status).toBe(200);
    const redirect = await app.request('/lab/sanshin');
    expect(redirect.status).toBe(301);
    expect(redirect.headers.get('Location')).toBe('/lab/sanshin/');
  });

  it.each(['/', '/index.html', '/assets/x-abc.js', '/sw.js', '/healthz', '/subx/index.html'])(
    'base の外（%s）は配信しない',
    async (path) => {
      const res = await sub().request(path);
      expect(res.status).toBe(404);
    },
  );

  it('base が / のときは /sub へのリダイレクトを作らない', async () => {
    const res = await makeApp().request('/sub');
    expect(res.status).toBe(404);
  });
});

describe('createMockServer: 音源の障害の再現（Cookie mock-audio）', () => {
  it('Cookie がなければ普通に返す', async () => {
    const res = await makeApp().request(AUDIO);
    expect(res.status).toBe(200);
  });

  it('error なら音源を常に 503（no-store）にする', async () => {
    const app = makeApp();
    const responses = await Promise.all(
      [1, 2, 3].map(() => app.request(AUDIO, withCookie('mock-audio=error'))),
    );
    const bodies = await Promise.all(responses.map((res) => res.text()));
    for (const res of responses) {
      expect(res.status).toBe(503);
      expect(res.headers.get('Cache-Control')).toBe('no-store');
    }
    for (const body of bodies) expect(body).toContain('mock');
  });

  it('ほかの Cookie と並んでいても効く', async () => {
    const res = await makeApp().request(AUDIO, withCookie('theme=dark; mock-audio=error; a=1'));
    expect(res.status).toBe(503);
  });

  it.each(['/sanshin.mp3', '/audio/sanshin.mp3', '/assets/sanshin-XyZ.mp3'])(
    'sanshin*.mp3 にあたるパス（%s）はファイルの有無によらず対象',
    async (path) => {
      const res = await makeApp().request(path, withCookie('mock-audio=error'));
      expect(res.status).toBe(503);
    },
  );

  it('BASE_PATH 配下の音源も対象', async () => {
    const res = await sub().request(`/sub${AUDIO}`, withCookie('mock-audio=error'));
    expect(res.status).toBe(503);
  });

  it.each(['/index.html', '/assets/x-abc.js', '/healthz', '/images/neck.webp'])(
    '音源以外（%s）には影響しない',
    async (path) => {
      const res = await makeApp().request(path, withCookie('mock-audio=error'));
      expect(res.status).toBe(200);
    },
  );

  it.each(['/assets/other.mp3', '/assets/sanshin.mp3.map', '/sanshin/x.mp3'])(
    '名前が sanshin*.mp3 でないもの（%s）は対象外',
    async (path) => {
      const res = await makeApp().request(path, withCookie('mock-audio=error'));
      expect(res.status).not.toBe(503);
    },
  );

  it('error-once:ID は、その ID で最初の 1 回だけ 503 にする（再試行の確認用）', async () => {
    const app = makeApp();
    const cookie = withCookie('mock-audio=error-once:a1');
    const first = await app.request(AUDIO, cookie);
    expect(first.status).toBe(503);
    expect(first.headers.get('Cache-Control')).toBe('no-store');
    expect((await app.request(AUDIO, cookie)).status).toBe(200);
    expect((await app.request(AUDIO, cookie)).status).toBe(200);
  });

  it('error-once は ID ごとに独立している', async () => {
    const app = makeApp();
    expect((await app.request(AUDIO, withCookie('mock-audio=error-once:a'))).status).toBe(503);
    expect((await app.request(AUDIO, withCookie('mock-audio=error-once:b'))).status).toBe(503);
    expect((await app.request(AUDIO, withCookie('mock-audio=error-once:a'))).status).toBe(200);
    expect((await app.request(AUDIO, withCookie('mock-audio=error-once:b'))).status).toBe(200);
  });

  it('error-once の記録はサーバー（createMockServer）ごとに独立している', async () => {
    const cookie = withCookie('mock-audio=error-once:same');
    expect((await makeApp().request(AUDIO, cookie)).status).toBe(503);
    expect((await makeApp().request(AUDIO, cookie)).status).toBe(503);
  });

  it('error-once で失敗させても、音源以外へのリクエストでは ID を消費しない', async () => {
    const app = makeApp();
    const cookie = withCookie('mock-audio=error-once:c');
    expect((await app.request('/index.html', cookie)).status).toBe(200);
    expect((await app.request(AUDIO, cookie)).status).toBe(503);
  });

  it('slow:MS は MS ミリ秒遅らせてから普通に返す', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const app = makeApp();
    let settled = false;
    const pending = Promise.resolve(app.request(AUDIO, withCookie('mock-audio=slow:500'))).then(
      (res) => {
        settled = true;
        return res;
      },
    );
    await vi.advanceTimersByTimeAsync(499);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const res = await pending;
    expect(settled).toBe(true);
    expect(res.status).toBe(200);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array(AUDIO_BYTES));
  });

  it('slow の遅延は 30 秒で頭打ちにする（テストが止まらないように）', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const app = makeApp();
    let settled = false;
    const pending = Promise.resolve(app.request(AUDIO, withCookie('mock-audio=slow:999999'))).then(
      (res) => {
        settled = true;
        return res;
      },
    );
    await vi.advanceTimersByTimeAsync(29_999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect((await pending).status).toBe(200);
    expect(settled).toBe(true);
  });

  it.each(['slow:abc', 'slow:', 'slow:-100'])(
    '%s のような不正・負の値は遅らせずに返す',
    async (mode) => {
      vi.useFakeTimers({ toFake: ['setTimeout'] });
      const app = makeApp();
      const pending = Promise.resolve(app.request(AUDIO, withCookie(`mock-audio=${mode}`)));
      await vi.advanceTimersByTimeAsync(0);
      expect((await pending).status).toBe(200);
    },
  );

  it.each(['unknown', 'ERROR', 'error-twice:x'])('知らない値（%s）は何もしない', async (mode) => {
    const res = await makeApp().request(AUDIO, withCookie(`mock-audio=${mode}`));
    expect(res.status).toBe(200);
  });

  it('503 は If-Modified-Since があっても 304 にしない', async () => {
    const res = await makeApp().request(AUDIO, {
      headers: { Cookie: 'mock-audio=error', 'If-Modified-Since': MTIME.toUTCString() },
    });
    expect(res.status).toBe(503);
  });

  it('slow で遅らせた後も If-Modified-Since に 304 で答える', async () => {
    const res = await makeApp().request(AUDIO, {
      headers: { Cookie: 'mock-audio=slow:1', 'If-Modified-Since': MTIME.toUTCString() },
    });
    expect(res.status).toBe(304);
  });
});

describe('createMockServer: パストラバーサル（app.request）', () => {
  const paths = [
    '/../secret.txt',
    '/%2e%2e/secret.txt',
    '/%2E%2E/secret.txt',
    '/..%2fsecret.txt',
    '/%2e%2e%2fsecret.txt',
    '/assets/..%2f..%2fsecret.txt',
    '/assets/%2e%2e/%2e%2e/secret.txt',
    '/..%5csecret.txt',
    '/%252e%252e/secret.txt',
  ];
  const cases = paths.flatMap((path) => [
    { base: '/', url: path },
    { base: '/sub/', url: `/sub${path}` },
  ]);

  it.each(cases)('base=$base: $url で root の外を読めない', async ({ base, url }) => {
    const res = await makeApp({ basePath: base }).request(url);
    expect(res.status).not.toBe(200);
    expect(await res.text()).not.toContain(SECRET);
  });
});

describe('createMockServer: パストラバーサル（実サーバーへの生のリクエストパス）', () => {
  let server: ServerType;
  let port: number;

  beforeAll(async () => {
    const app = makeApp();
    await new Promise<void>((resolve) => {
      server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' }, () => resolve());
    });
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  /** URL を正規化せず、パスをそのまま送る */
  function rawGet(path: string): Promise<{ status: number; body: string }> {
    return new Promise((resolve, reject) => {
      const req = httpRequest({ host: '127.0.0.1', port, path, method: 'GET' }, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          body += chunk;
        });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
      });
      req.on('error', reject);
      req.end();
    });
  }

  it('正常なパスは配信できる（前提の確認）', async () => {
    const res = await rawGet('/assets/x-abc.js');
    expect(res.status).toBe(200);
    expect(res.body).toBe('console.log("x");');
  });

  it.each([
    '/../secret.txt',
    '/assets/../../secret.txt',
    '/%2e%2e/secret.txt',
    '/..%2fsecret.txt',
    '/%2e%2e%2fsecret.txt',
    '/assets/..%2f..%2fsecret.txt',
    '/..%5csecret.txt',
    '/..\\secret.txt',
    '//../secret.txt',
  ])('%s で root の外を読めない', async (path) => {
    const res = await rawGet(path);
    expect(res.status).not.toBe(200);
    expect(res.body).not.toContain(SECRET);
  });
});
