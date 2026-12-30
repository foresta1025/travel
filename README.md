# Travel Archive

国内旅行の旅程や立ち寄った場所を、日別の時程表で振り返る日本語のサイトです。第2段階の2-Bでは、閲覧画面と公開用D1 APIをローカルで接続しています。

## 閲覧機能

- トップページで最近の旅行を写真付きのカードで表示し、公開済みの記録から集計した要約を確認できます。
- 旅行一覧は新しい順で、写真がある旅行だけ行の右側に小さく表示します。旅行名・地名などの検索と年別の絞り込みに対応します。
- 旅行詳細では日別の時程、訪問地点、移動区間を表示します。各行を開くと予定・実績や乗車区間を確認できます。複数行を同時に開くことや、日単位で一括開閉することもできます。
- PCとスマートフォンの画面幅に対応します。日付・時刻・写真の未登録も扱います。

## ローカルでの起動

Node.js **22.19以降** と npm が必要です。リポジトリのルートで次を実行します。WindowsのPowerShellでは、必要に応じて `npm` を `npm.cmd` に置き換えてください。

```sh
npm ci
npm run build
npm run db:local:fixtures
npm run dev:fixtures
```

同じマシンのブラウザで `http://127.0.0.1:8787/` を開きます。旅行一覧は `/trips`、架空の検証旅行の時程表は `/trips/demo-night` です。画面ファイルを編集したら `npm run build` で `dist/` を作り直します。APIと静的ファイルは、TypeScript・Vite・Wranglerを使ってローカルWorkerから配信します。

既存4件の下書きは独立した `.wrangler/phase-2a/` に保持します。下書きしかない状態を確認するには `npm run db:local:migrate`、`npm run db:local:seed`、`npm run dev` を使用します。どちらの開発サーバーも同じポートを使うので、切り替えるときは先に起動中のサーバーを停止してください。

## 設計とテスト

- [2-A ローカルD1ガイド](docs/phase-2a-local-d1.md) — スキーマ、下書きの取り込み、集計と復元形式
- [2-B 公開API・閲覧画面ガイド](docs/phase-2b-public-api.md) — API、公開条件、動作確認とテスト結果
- [第1段階の試験公開ガイド](docs/cloudflare-workers-preview.md) — v0.1専用の記録

2-Cの認証テストとCloudflare側の設定手順は [2-C 管理用WorkerとAccessのガイド](docs/phase-2c-admin-access.md) を参照してください。第2段階のブランチはローカル検証用です。既存の公開サイト向けの `wrangler.jsonc` と公開先は第1段階のままです。

旅行の新規作成・編集、公開確認、削除と復元については [2-D 旅行管理画面ガイド](docs/phase-2d-trip-admin.md) を参照してください。

日別記録・時程表の編集、公開範囲とローカル検証については [2-E 日別記録・時程表ガイド](docs/phase-2e-itinerary.md) を参照してください。

JSONバックアップの保存・ローカル復元と入力の改善は [2-F バックアップガイド](docs/phase-2f-backup.md) を参照してください。既存のデモと分離したPC・iPhone向けの検証手順は [Cloudflare試験環境ガイド](docs/phase-2f-cloudflare-trial.md) にあります。
