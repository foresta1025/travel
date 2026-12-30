# 第2段階 2-C — 管理用WorkerとCloudflare Access

2-Cは [PR #3](https://github.com/foresta1025/travel/pull/3) の2-Bを基点に、`feature/phase-2c-admin-access` でローカル検証します。この段階では認証・認可と、確認用の読み取り専用管理APIを追加します。旅行の編集、公開変更、削除、バックアップなどの操作は後続段階です。

## Workerとアクセス制御

| Worker | 責務 |
|---|---|
| 閲覧用 | 既存の閲覧画面と公開用API。管理用のルートとデータ取得機能は含めません。 |
| 管理用 `travel-admin` | 別URLをCloudflare Accessで全体保護します。追加でWorker自身が認証・認可を行い、所有者だけに管理トップ、`GET /api/admin/v1/session`、`GET /api/admin/v1/trips` を返します。管理トップは認証確認用で、管理一覧はJSONです。 |

同じ開発環境のWorkerは同じD1を共有します。ローカルでは設定上のD1 IDと状態保存先 `.wrangler/phase-2a/` が共通です。本番では、承認後に両Workerのバインディング `DB` を同じ本番D1へ設定します。開発・本番のD1は分離します。

管理用Workerは設定済みの管理URL以外を拒否し、受信した `Cf-Access-Jwt-Assertion` を `jose` で検証します。発行元・対象アプリ・署名・有効期限を照合し、署名済みのメールが所有者1名と一致する場合にだけD1を読みます。設定不足は503、認証情報の欠落・無効は401、認証済みの別ユーザーは403です。別ホストには404を返します。ヘッダー上のメールアドレス等を本人確認には使いません。管理ページと管理APIの成功・失敗応答には `Cache-Control: private, no-store` を付けます。

管理用Workerには静的アセットの直配信や書き込みAPIを設定していません。ローカル設定で `workers_dev` と `preview_urls` は無効です。将来 `workers.dev` を管理URLにする場合、許可する管理URLだけを設定し、バージョンのプレビューURLは無効のままにします。

## 公開状態の扱い

- 下書き、非公開、論理削除された旅行に一般閲覧者がアクセスすると404になります。旅行を非公開にすると、その旅行の公開済みの子項目も表示されなくなります。
- 旅行・日・時程の祖先すべてが公開されている場合に限り、公開指定された子項目を返します。非公開の地点については、別の公開移動区間から参照されていても発着地名を返しません。写真・経由地・乗車区間にも同様の条件を適用します。
- 同行者・管理者メモ・旅行全体・日別・地点別・移動別の費用は公開APIの対象外です。検索対象と統計は公開用のデータから得ます。旅行の公開切り替えでは子の公開指定を書き換えません。
- 将来の一括公開画面では、公開する項目を事前に示し、個別に非公開にした項目を維持する方式を予定します。2-Cには公開切り替えの操作はありません。

## ローカル検証

Node.js 22.19以降を使い、リポジトリのルートで実行します。Windowsで必要な場合は `npm.cmd` を使用します。

```sh
npm ci
npm run build
npm run admin:local:test
npm run api:local:test
npm run db:local:test
```

管理APIテストには一時D1とテスト専用の鍵を使用します。公開鍵を含むテスト用Workerは無視対象の `.wrangler/tests/` にだけ生成し、テスト終了時に削除します。実アカウントの認証情報も、認証を省略する設定も不要です。通常の `npm run admin:local` で設定を入れずに起動した場合は、`http://127.0.0.1:8789/` で503になります。実際のログイン画面やAccessのポリシーはCloudflare側の機能なので、実環境の確認は承認後に行います。

## 検証結果

- 型チェックとビルドが成功しました。
- 管理アクセスのテスト7件、公開APIの回帰テスト8件、D1の回帰テスト10件が成功しました。管理アクセスでは、未認証、署名・発行元・対象アプリ・有効期限が不正なトークン、別ユーザー、設定不足、別ホスト、読み取り専用とキャッシュ禁止を確認しました。
- 同じローカルD1で、公開APIが管理ルートや下書きにアクセスできず、旅行全体・日・地点・移動・乗車区間の費用を返さないことを確認しました。
- ChromiumのPC・スマートフォン相当の画面で、未認証の管理トップは拒否され、閲覧用の時程表は開けることを確認しました。Cloudflareの実ログインは未検証です。

## Cloudflare側の操作（承認後）

**今は次の設定を行う必要はありません。** 公開を承認した段階で、既存サイトと同じCloudflareアカウントを選びます。既存の閲覧用Workerには管理用のAccessポリシーを付けません。

1. Cloudflareダッシュボードの **Zero Trust → Integrations → Identity providers** で **Cloudflare** を確認します。新規のZero Trustでは通常有効になっています。既存アカウントで見当たらなければ、**Add new identity provider → Cloudflare** から追加し、**Restrict to account members** を有効にします。
2. **Workers & Pages → travel-admin → Access → Protect this Worker behind Access** で **All traffic** を選びます。管理用Workerは認証設定が未完成の間も自分でアクセスを拒否する構成にします。既存のアカウント全体を保護する設定は使いません。
3. **Zero Trust → Access → Applications** で管理用アプリを開きます。ポリシーに **Allow → Include → Emails** を選び、自分のメール1件だけを追加します。セットアップ時にアカウントメンバー全体を許可するルールが作られていたら、残さずに所有者限定へ絞ります。ログイン方式はCloudflareを優先し、セッション期間は最初は1時間を目安にします。
4. アプリ設定の **Application Audience (AUD) Tag** と、Zero Trustのチームドメインを確認します。**Workers & Pages → travel-admin → Settings** の変数設定で、以下を入力します。メール、トークン、実データをGitHubやチャットに貼り付ける必要はありません。

| 変数 | 用途 |
|---|---|
| `ADMIN_ORIGIN` | 使う管理画面のHTTPS URLのオリジン。末尾のスラッシュやパスは付けません。 |
| `ACCESS_ISSUER` | `https://<チーム名>.cloudflareaccess.com`。末尾のスラッシュは付けません。 |
| `ACCESS_AUD` | 管理用AccessアプリのAUDタグ。閲覧用や別アプリの値は使いません。 |
| `ADMIN_EMAIL` | 許可する所有者のメール1件。Workerのシークレットとして設定できます。 |

5. 承認後に管理用Workerの `DB` バインディングを設定します。所有者のブラウザでは管理トップと管理APIが開けることを確認します。未ログインのブラウザ・別アカウントでは管理画面とAPIが拒否され、公開サイトはログインなしで開けることを確認します。管理用のプレビューURLは無効化したままにし、利用しない別経路がないことも確認します。

### ログイン方式の選択

| 方式 | 評価 |
|---|---|
| **Cloudflareアカウント（推奨）** | 既存の所有者アカウントを使えます。アカウントのメンバー制限とAccessのメール1件ルールを併用します。既存アカウントの多要素認証も引き続き利用できます。 |
| **メールのワンタイムPIN** | メンバー以外にも許可できますが、今回の1人運用では追加のメリットが小さく、メール受信が必要です。利用する場合は **Zero Trust → Integrations → Identity providers → Add new identity provider → One-time PIN** で追加し、所有者メール1件の許可を維持します。 |

[Cloudflareアカウントでの認証](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/cloudflare/)・[メールのワンタイムPIN](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/)・[WorkerのAccess保護](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)・[Accessの署名付きトークン検証](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/)
