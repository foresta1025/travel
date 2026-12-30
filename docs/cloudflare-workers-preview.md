# v0.1をCloudflare Workersで試験公開する

この手順は第1段階の静的版専用です。D1を使う2-Bでは [ローカル検証ガイド](phase-2b-public-api.md) を参照し、この手順で公開中のWorkerを更新しないでください。

現在のTravel Archiveは、Viteが生成する `dist/` を **Workers Static Assets** で配信できます。PCとスマートフォンから同じHTTPSアドレスを開けます。独自ドメインの購入、GitHubとCloudflareの自動連携、D1・R2の作成はこの試験公開には不要です。

**手順3の `deploy` を実行すると一般公開されます。** `workers.dev` のURLは、知っている人ならログインなしで閲覧できます。公開前に、サンプル用の旅程・画像と、公開してよいことを確認した記録の概要だけが含まれることを確認してください。画像やJSONの非公開フラグはアクセス制御ではありません。試験公開の確認が取れるまでは手順1と手順2で止めます。

[Workersの静的ファイル配信に関する公式ドキュメント](https://developers.cloudflare.com/workers/static-assets/)

## 1. ローカルで確認する

Windowsでは、Node.js **22.19以降** とGitを用意し、v0.1の変更が入ったリポジトリのルートをPowerShellで開きます。本書では検証した Wrangler `4.177.0` を指定しています。macOSやLinuxでは `npm.cmd` と `npx.cmd` を、それぞれ `npm` と `npx` に置き換えます。

```powershell
npm.cmd ci
npm.cmd run build
npx.cmd --yes wrangler@4.177.0 deploy --dry-run
npx.cmd --yes wrangler@4.177.0 dev --local --ip 127.0.0.1 --port 8787
```

`--dry-run` はデプロイの構成を確認するコマンドです。最後のコマンドは自分のPCだけでWorkers相当の環境を立ち上げます。ブラウザで `http://127.0.0.1:8787/`、`/trips`、`/trips/hokuriku` を確認します。旅行詳細のURLを直接開いて再読み込みし、地図リンクや時程表の開閉が使えることも確認します。終了するにはPowerShellで `Ctrl+C` を押します。

`wrangler.jsonc` の `assets.not_found_handling` が `single-page-application` なので、旅行詳細のURLを直接開いても画面を表示できます。

### 公開前に手元のスマートフォンで見る

PCとスマートフォンを、端末間の通信が許可されている同じ自宅Wi-Fiにつなぎます。ビルド後にPCで次を実行し、表示された **Network** のURLをスマートフォンのブラウザで開きます。Windowsのファイアウォールで確認が出た場合は、利用中の信頼できるプライベートネットワークに限って許可します。見終わったら `Ctrl+C` で停止します。

```powershell
npm.cmd run preview -- --host 0.0.0.0 --port 4173 --strictPort
```

[WorkersのSPAルーティングに関する公式ドキュメント](https://developers.cloudflare.com/workers/static-assets/routing/single-page-application/)

## 2. Cloudflareのアカウントを準備する

1. [Cloudflareダッシュボード](https://dash.cloudflare.com/) を開きます。アカウントがなければサインアップし、案内に沿ってメールアドレスを確認します。
2. ダッシュボードで使用するアカウントを選び、左側のメニューか検索欄から **Workers & Pages** を開きます。初回案内が出たらWorkersの利用を開始します。この試験は静的ファイルの配信なので、Workers Freeで始められます。有料プランへの切り替えや独自ドメインの追加は不要です。
3. **Workers & Pages** に `workers.dev` のアカウント用サブドメインを設定する案内がある場合は、希望する名前を入力します。設定済みならその値を確認します。これは公開先URLの後半に使われます。既存のWorkerを利用中の場合は、共有されるサブドメインの変更を避け、今の値を使います。
4. Workerの一覧を確認し、`travel-archive-demo` という名前がすでに使われていないか確かめます。同名のWorkerがある場合は、別の名前を決めて `wrangler.jsonc` の `name` を変更し、手順1で再検証します。

[workers.devの設定方法](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/) · [Workersの料金](https://developers.cloudflare.com/workers/platform/pricing/)

## 3. 公開を確認してからデプロイする

1. リポジトリのルートで次を実行します。ブラウザが開いたら、手順2のアカウントでCloudflareにサインインし、Wranglerのアクセスを許可します。アカウントが複数ある場合は、`whoami` で使用予定のアカウントが表示されるか確認し、デプロイ時の選択が出たら同じアカウントを選びます。

   ```powershell
   npx.cmd --yes wrangler@4.177.0 login
   npx.cmd --yes wrangler@4.177.0 whoami
   ```

2. サンプルデータと公開先を最終確認します。公開に同意した時点のコードをビルドしてから、次を実行します。

   ```powershell
   npm.cmd run build
   npx.cmd --yes wrangler@4.177.0 deploy
   ```

3. 成功時にターミナルに表示された `https://travel-archive-demo.<アカウントのサブドメイン>.workers.dev` 形式のURLを、PCとスマートフォンで開きます。ダッシュボードでは **Workers & Pages → travel-archive-demo → Settings → Domains & Routes** でも公開先を確認できます。名前を変更した場合は、実際のWorker名を選びます。
4. トップ・旅行一覧・旅行詳細が表示され、`/trips/hokuriku` を直接開いても時程表が表示されることを確認します。スマートフォンでもキーワード検索、年別絞り込み、行の開閉を試します。

公開を止める場合は、ダッシュボードの **Settings → Domains & Routes** で `workers.dev` の **Disable** を選び、確認します。その後に再デプロイする予定がある場合は、`wrangler.jsonc` の `workers_dev` も `false` にします。現在の設定では個別バージョンのプレビューURLも無効です。

## 4. 将来D1とR2を追加する場合

将来は、Workerに `/api/*` の処理を追加し、旅行・日程・地点や移動区間のデータをD1に、写真などのファイルをR2に置きます。画面側は既存のデータ取得契約 `TravelRepository` を維持し、サンプルJSONを読む実装をWorkerのAPIを呼ぶ実装に差し替えます。非公開の旅行記録を入れる段階では、APIとファイル取得の両方に認証と認可を設け、試験公開用のサンプル環境と分けます。
