# 2-F 操作性改善とバックアップ

PR #6をマージした `main` の `f48f500` を基点にしています。PCとiPhoneの実機確認に向けた手順は [Cloudflare試験環境ガイド](phase-2f-cloudflare-trial.md) を参照してください。

## バックアップの保存

管理サイト右上の **データ管理** を開き、**バックアップをダウンロード（JSON）** を選びます。旅行一覧の絞り込みにかかわらず、下書き、非公開、論理削除済みを含む全旅行を取得します。写真はIDや保管先キーなどのメタデータを含みます。写真ファイル本体は別途保管が必要です。

管理WorkerはAccessのトークンを検証し、設定した所有者だけに `GET /api/admin/v1/export` を返します。応答は `Cache-Control: private, no-store` を付けた添付ファイルです。認証情報や環境変数は取得しません。個人情報を含むので、ファイルは安全な場所に保管してください。既定のファイル名 `travel-archive-backup-*.json` とルートの `backups/` はGitの対象外です。ファイル名を変更した場合もGitに追加しないでください。

## ローカル検証と復元

Node.js 22.19以降を使い、リポジトリのルートで実行します。Windowsで必要な場合は `npm.cmd` と `npx.cmd` を使用します。

```sh
npm ci
npm run backup:local -- check "backups/travel-archive-backup-日時.json"
npm run backup:local -- restore "backups/travel-archive-backup-日時.json"
```

- `check` は空のローカルD1に復元して全テーブルを照合し、終了後に検証先を削除します。
- `restore` は毎回新しい `.wrangler/backups/restore-…/` を作り、照合に成功したときだけ残します。既存のD1を宛先に指定するオプションはありません。
- 形式、バージョン、作成日時、件数、チェックサム、列の型、補助日時の構造を検証します。D1の制約で必須値・重複ID・参照整合性を確認して一括で確定し、復元後に全テーブルを読み直します。

復元した公開済みデータは、`npm run build` のあと、次のコマンドの `<復元先>` を復元時に表示されたパスに置き換えて確認できます。

```sh
npx wrangler dev --local --config wrangler.local-d1.jsonc --ip 127.0.0.1 --port 8790 --persist-to "<復元先>"
```

ブラウザで `http://127.0.0.1:8790/` を開きます。管理画面の利用には署名付きトークンが必要です。

## ファイル形式と他システムへの移行

- UTF-8のJSONです。`format` は `travel-archive`、`format_version` は `1`、`schema_version` は `3` です。`created_at` はUTCのISO 8601日時、`row_counts` はテーブル別件数です。`sha256` は、そのフィールドを除いたオブジェクトをキー順を維持して `JSON.stringify` したUTF-8バイトのSHA-256（小文字の16進数）で、ファイル破損の検出用です。
- `tables` はテーブル名と行の配列です。都道府県・交通手段の辞書、タグと中間テーブル、取り込み履歴を含みます。ID・親ID・位置・`NULL` と0・公開状態・リビジョン・削除日時を保持します。列定義は [マイグレーション](../db/migrations/) と [エクスポート対象の一覧](../worker/backup-format.ts) で確認できます。
- 旅行、日・時程、地点・移動の詳細、経由地・乗車区間、写真、カバー指定の順に取り込みます。時程と詳細は相互に参照するため、トランザクション確定時に外部キーを検証するか、ステージング上で検証してから切り替えます。生成列や公開用ビューは移行先で再作成します。
- 日付のある日時はUTC、日付のない時刻は `local_clocks` に記録します。`local_clocks` と交通手段別の詳細 `mode_details_json` は行の中のJSON文字列です。距離はメートル、費用は円です。他のシステムでも日付の精度と親子間の公開条件を引き継いでください。

## 時程入力と削除

新規作成の **保存して時程入力へ** から直接日別の入力に進めます。**追加して続ける** で、同じ日・同じ種類の空フォームが開きます。途中挿入の位置は保持します。1日30件を超える時程は管理画面をページ分けします。通信・保存に失敗しても入力を保持し、未保存で離れるとブラウザが確認します。

削除の確認欄には対象名と、削除される地点・移動・経由地・乗車区間・写真登録の件数を表示します。カバー写真の指定解除や、残る移動区間の地点参照の解除も表示します。解除した地点名は管理画面に保持し、公開側には出しません。

個別復元を追加する場合は、日と時程に削除日時および削除単位のIDを設け、配下の時程・関連項目をまとめて復元する案があります。復元時の非公開化、表示順の競合、公開APIからの除外、写真の保持期間、バックアップの版更新を合わせて設計します。今回の日別・時程削除は、確認後の物理削除です。

## 再現テスト

```sh
npm run build
npm run backup:local:test
npm run db:local:test
npm run api:local:test
npm run admin:local:test
npm run itinerary:local:test
npx playwright-core install chromium
npm run admin:browser:test
npm run itinerary:browser:test
```

`TRAVEL_CHROMIUM_PATH` でインストール済みのChromiumを、`TRAVEL_ITINERARY_SCREENSHOTS` で画像の出力先を指定できます。テストは架空の旅行とテスト専用の署名鍵を用います。

| 検証 | 結果 |
|---|---|
| 型チェック・ビルド | 成功 |
| バックアップ・復元 | 7件成功。架空の旅行10件を含む全テーブルが復元元と一致し、外部キー違反は0件。重複・破損・別ユーザーからの取得を拒否 |
| 回帰テスト | D1 10件、公開API 8件、管理Worker 10件、時程API 7件成功 |
| ブラウザ | ChromiumのPC幅1440px、スマートフォン相当幅390pxで、旅行の新規作成から時程入力・ダウンロードまでを確認。保存エラー、通信切断、未保存の離脱確認、34件の時程のページ切り替えを確認 |

実機iPhoneの日本語IME・Safariと、Cloudflare Accessの実ログインは、試験環境を構築した後の確認項目です。
