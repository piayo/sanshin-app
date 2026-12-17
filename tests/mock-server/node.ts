/**
 * モックサーバーの起動スクリプト（E2E テスト・手元確認用）。`pnpm build && pnpm mock`
 *
 * 環境変数:
 *   PORT       待ち受けるポート（既定 4321）
 *   HOST       待ち受けるアドレス（既定 127.0.0.1）
 *   BASE_PATH  サブディレクトリで配信する場合のパス（ビルド時と同じ値にする）
 *   DIST_DIR   ビルド成果物のディレクトリ（既定 dist）
 */
import { readFile } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { normalizeBasePath } from '../../src/shared/site.ts';
import { createMockServer } from './app.ts';

const port = Number(process.env.PORT ?? 4321);
if (!Number.isInteger(port) || port < 0 || port > 65_535) {
  console.error(`PORT が不正です: ${process.env.PORT}`);
  process.exit(1);
}
const hostname = process.env.HOST ?? '127.0.0.1';
const distDir = resolve(process.env.DIST_DIR ?? 'dist');
const basePath = normalizeBasePath(process.env.BASE_PATH);

if (distDir === process.cwd()) {
  console.error('DIST_DIR にカレントディレクトリは指定できません（.env などまで配信されるため）');
  process.exit(1);
}

// ビルド時の BASE_PATH と食い違っていると、すべてのファイルが 404 になるので先に確かめる
const manifest = await readFile(resolve(distDir, 'manifest.webmanifest'), 'utf8').catch(() => null);
if (manifest === null) {
  console.error(`${distDir} にビルド成果物がありません。先に pnpm build を実行してください。`);
  process.exit(1);
}
const scope = (JSON.parse(manifest) as { scope?: string }).scope;
if (scope !== basePath) {
  console.error(`BASE_PATH（${basePath}）がビルド時の値（${scope}）と一致しません。`);
  process.exit(1);
}

const app = createMockServer({ root: relative(process.cwd(), distDir), basePath });

const server = serve({ fetch: app.fetch, port, hostname }, (info) => {
  console.info(`モックサーバー: http://${hostname}:${info.port}${basePath}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}
