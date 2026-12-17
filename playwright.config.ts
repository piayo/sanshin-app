import { defineConfig, devices } from '@playwright/test';

const PORT = 4321;
const baseURL = `http://localhost:${PORT}`;

/**
 * E2E テスト。本番と同じく `vite build` した成果物を、静的ホスティングを再現するモックサーバー
 * （Hono、tests/mock-server/）で配信して確かめる。モックサーバーは Cookie で音源の障害を再現できる。
 *
 * 未対応: サブディレクトリ（BASE_PATH=/sub/）でのビルド・配信は E2E で確かめていない。
 * 別の出力先へのビルドと、別のポートでのモックサーバーの起動が要るため。
 */
export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  ...(process.env.CI ? { workers: 2 } : {}),
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  timeout: 30_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL,
    locale: 'ja-JP',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'mobile-chromium',
      use: { ...devices['Pixel 7'] },
    },
    {
      // 以前は「並列実行の負荷が高いと発音が記録されないことがある」ため再試行を設けていた。
      // 原因は、止まっている AudioContext の再開に maxResumeDelay（250 ms）より長くかかると
      // エンジンが音を捨てる仕様だったこと。発音のテストは先に再開させて（fixtures.ts の unlockAudio）
      // から操作するようにしたので、プロジェクト全体の再試行はやめた
      name: 'mobile-webkit',
      use: { ...devices['iPhone 15'] },
    },
  ],
  webServer: {
    command: `pnpm build && PORT=${PORT} node tests/mock-server/node.ts`,
    url: `${baseURL}/healthz`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
