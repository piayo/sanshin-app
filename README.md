# sanshin-app

ブラウザで弾ける三線（さんしん）。沖縄の三本弦の楽器・三線を、工工四（くんくんしー）の勘所をタップして演奏できる PWA です。
一度開けばオフラインでも動き、ホーム画面に追加するとアプリのように使えます。

- 調子: 本調子・二揚調子・三下調子
- 操作: タッチ（マルチタッチ可）・マウス・キーボード（`1 2 3 / Q W E / A S D / Z X C / V`）
- 対応: スマホ・タブレット・PC の主要ブラウザ

## 開発

Node.js 24 以上と pnpm が必要です。

```sh
pnpm install
pnpm dev          # 開発サーバー
pnpm check        # 型チェック・lint・フォーマット・単体テスト・ビルド・E2E
pnpm build        # 本番ビルド（dist/ を静的ホスティングに置く）
pnpm mock         # ビルド結果をモックサーバー（Hono）で配信（http://127.0.0.1:4321）
```

E2E テストの初回は `pnpm exec playwright install chromium webkit` でブラウザを入れてください。

公開するときは `SITE_URL`（と、サブディレクトリなら `BASE_PATH`）を指定してビルドし、`dist/` を静的ホスティングに置きます（`.env.example` 参照）。ホスティング側のキャッシュ設定は [docs/PLAN.md](docs/PLAN.md) の「デプロイ」を参照してください。

設計判断・構成・残タスクは [docs/PLAN.md](docs/PLAN.md) にまとめています。

## ライセンス

MIT
