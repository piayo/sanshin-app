import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.ts'],
    // DOM を使うテストはファイル先頭の `// @vitest-environment happy-dom` で切り替える
    environment: 'node',
    restoreMocks: true,
    unstubGlobals: true,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // エントリーポイントと Service Worker 登録はブラウザでしか動かないため E2E で確認する
      exclude: ['src/app/main.ts', 'src/app/pwa.ts', 'tests/**'],
      thresholds: { lines: 90, functions: 90, branches: 85, statements: 90 },
    },
  },
});
