# 2-F Cloudflare試験環境の準備

PC・iPhoneの実機確認に向けた手順です。承認後に実行します。WindowsではNode.js 22.19以降を用意し、リポジトリのルートをPowerShellで開きます。

| リソース | 試験用の名前 |
|---|---|
| 架空の旅行専用D1 | `travel-archive-trial-db` |
| 閲覧用Worker | `travel-archive-trial-view` |
| 管理用Worker | `travel-archive-trial-admin` |

現在のデモは `travel-archive-demo` です。以下では試験用の設定ファイルとリソース名だけを使います。

## 1. 試験用D1とWorker設定を用意する

1. ダッシュボードで対象のCloudflareアカウントを選択し、**Storage & databases → D1 SQL Database → Create database** で `travel-archive-trial-db` を作ります。詳細画面の **Database ID** を控えます。
2. PowerShellで次を実行します。`whoami` でダッシュボードと同じアカウントを利用していることを確認します。作成済みの設定ファイルがある場合は、先にその内容を確認してください。

```powershell
npm.cmd ci
npx.cmd wrangler login
npx.cmd wrangler whoami
Copy-Item wrangler.local-d1.jsonc wrangler.trial-view.jsonc
Copy-Item wrangler.local-admin.jsonc wrangler.trial-admin.jsonc
```

3. エディターで2つのコピーを開き、以下を変更します。コピーはGitの対象外です。複数のアカウントを利用する場合は、両方のファイルのトップレベルにD1を作成したアカウントの `account_id` を設定します。

| キー | 閲覧用 | 管理用 |
|---|---|---|
| `name` | `travel-archive-trial-view` | `travel-archive-trial-admin` |
| `workers_dev` | `true` | `true` |
| `preview_urls` | `false` | `false` |
| `d1_databases[0].binding` | `DB` | `DB` |
| `d1_databases[0].database_name` | `travel-archive-trial-db` | `travel-archive-trial-db` |
| `d1_databases[0].database_id` | 控えた試験用D1のID | 同じ試験用D1のID |

## 2. マイグレーションの適用とデプロイ

試験用アカウント・リソース名・D1のIDを確認してから実行します。D1を共有するため、マイグレーションを適用するのは1回です。`--remote` は指定したCloudflareの試験用D1に適用します。

```powershell
npx.cmd wrangler d1 migrations list DB --remote --config wrangler.trial-view.jsonc
npx.cmd wrangler d1 migrations apply DB --remote --config wrangler.trial-view.jsonc
npm.cmd run build
npx.cmd wrangler deploy --config wrangler.trial-view.jsonc
npx.cmd wrangler deploy --config wrangler.trial-admin.jsonc
```

表示された2つの `workers.dev` のHTTPS URLを控えます。管理Workerは認証設定が揃うまでリクエストを拒否します。各Workerの **Bindings** で `DB` が同じ試験用D1を指していることを確認します。

## 3. 管理WorkerだけをAccessで保護する

1. **Zero Trust → Integrations → Identity providers** でログイン方法 **Cloudflare** を確認します。必要なら追加して **Restrict to account members** を有効にします。
2. **Workers & Pages → travel-archive-trial-admin → Access → Protect this Worker behind Access** で **All traffic** を選びます。既存デモへの影響を避けるため、アカウント全体を保護する設定は使いません。
3. **Zero Trust → Access → Applications** で試験用の管理アプリを開きます。ポリシーは **Allow → Include → Emails** で所有者のメール1件に絞ります。全員やアカウントメンバー全員を許可する初期ルールがあれば取り除きます。**Application Audience (AUD) Tag** とZero Trustのチームドメインを控えます。
4. **Workers & Pages → travel-archive-trial-admin → Settings → Variables and Secrets** で次の値を登録し、変更を保存します。値はダッシュボードに入力します。

| 変数 | 入力する値 |
|---|---|
| `ADMIN_ORIGIN` | 管理用WorkerのHTTPS URLのオリジン。末尾の `/` やパスを除きます。 |
| `ACCESS_ISSUER` | `https://<チーム名>.cloudflareaccess.com`。末尾の `/` は不要です。 |
| `ACCESS_AUD` | この試験用管理AccessアプリのAUDタグ。 |
| `ADMIN_EMAIL` | 所有者のメール1件。Secretとして登録できます。 |

[WorkerのAccess保護](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)・[Cloudflareアカウントでの認証](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/cloudflare/)

## 4. PCとiPhoneで確認する

1. PC・iPhoneから管理用HTTPS URLを開き、所有者アカウントでログインします。管理トップと **データ管理** が開くことを確認します。
2. 管理画面から架空の旅行を作成し、日別記録、地点、移動区間を入力します。公開対象を指定してプレビューし、その架空の旅行だけを公開します。閲覧用URLで表示を確認します。
3. 別のブラウザプロファイルやiPhoneのSafariのプライベートブラウズで、ログインせず管理トップと `/api/admin/v1/export` を開き、ログイン画面に誘導されるか拒否されることを確認します。許可していないアカウントでログインしても拒否されることを確認します。
4. 閲覧用URLはログインなしで開き、`/api/admin/v1/export` は404になります。バージョンプレビューURLが無効であることと、第1段階のデモが従来どおり閲覧できることを確認します。

## 無料枠で試す際の注意

Workers Freeは1日10万リクエスト、HTTPリクエストあたりCPU時間10msです。D1 Freeは1日500万行の読み取り・10万行の書き込み、アカウント合計5GB・1DBあたり500MBです。同じアカウントの他のWorkerやD1と枠を共有します。AccessはZero Trustダッシュボードで選択中のプランと利用人数を確認してください。

少数の架空データから始め、Workerの **Metrics** とD1の使用量を確認します。JSONバックアップは一度に全行を取得するため、大量データではCPU時間・メモリ・D1の応答サイズが上限になります。繰り返しの自動出力を避け、データ量を増やす前に試験環境で確認してください。上限は変更されるため、開始時に公式ページを確認します。 [Workersの上限](https://developers.cloudflare.com/workers/platform/limits/)・[D1の料金と無料枠](https://developers.cloudflare.com/d1/platform/pricing/)・[D1の上限](https://developers.cloudflare.com/d1/platform/limits/)
