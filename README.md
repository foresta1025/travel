# Travel Archive

国内旅行の旅程や立ち寄った場所を、日別の時程表で振り返る日本語のサイトです。**v0.1** は第1段階の初期完成版です。

## v0.1の機能

- トップページで最近の旅行と登録データの要約を表示します。
- 旅行一覧ではサンプル4件を新しい順に表示し、旅行名・地名などのキーワード検索と年別の絞り込みができます。
- 旅行詳細では日ごとに時程を切り替え、訪問地点と移動区間を個別に開閉できます。複数行を同時に開くことや、日単位で一括開閉することもできます。
- PCとスマートフォンの画面幅に対応します。時刻や写真が未登録の記録も閲覧できます。

## 使用技術

- **TypeScript・Vite** で画面を実装し、静的なHTML・JavaScript・CSSを生成します。
- **HTML・CSS** でレスポンシブ表示と時程表の開閉を実装しています。
- **JSON** でサンプルデータを管理し、データ取得層を表示から分離しています。
- **Lucide・Manrope** のアイコンとフォントをビルド成果物に含めています。

## ローカルでの起動

Node.js 20.19 以降の 20 系、または 22.12 以降と npm が必要です。リポジトリのルートで実行します。

```sh
npm ci
npm run dev
```

同じマシンのブラウザで、Vite が出力するローカルURL（通常は `http://localhost:5173/`）を開きます。旅行一覧は `/trips`、北陸旅行の時程表は `/trips/hokuriku` です。

WindowsのPowerShellで `npm` の実行が制限されている場合は、同じ引数で `npm.cmd` を使えます。

本番ビルドを確認するには次を実行し、Vite が出力するURL（通常は `http://localhost:4173/`）を開きます。

```sh
npm run build
npm run preview
```

`npm run build` は型チェックも実行し、成果物を `dist/` に生成します。

同じWi-Fi上のスマートフォンでの確認、Workersのローカル検証、試験公開の手順は [Cloudflare Workers 試験公開ガイド](docs/cloudflare-workers-preview.md) を参照してください。

## サンプルデータの編集

データは [src/data/sample.json](src/data/sample.json) にあります。既存のレコードを参考に、次の順に追加できます。

1. `trips` に旅行を追加します。URLに使う `id` には一意の英数字とハイフンを使います。月まで分かる場合は `start_date` を `YYYY-MM`、`date_precision` を `month` にします。
2. 日付ごとに `trip_days` を追加し、`trip_id` と `day_number` を指定します。
3. `itinerary_items` に `day_id`、`position`、`type`（`place` または `leg`）を指定します。同じ地点への再訪にも新しい項目IDを使います。
4. `places` または `legs` の `item_id` に項目IDを指定します。移動区間は `origin_item_id` と `destination_item_id` で発着地点を参照できます。
5. 写真を載せる場合は `public/images/` にファイルを置き、`photos` にメタデータと `storage_key`（例 `images/photo.webp`）を追加します。旅行カードからは `cover_photo_id` で参照し、時程の地点に載せる場合は写真の `item_id` を設定します。

時刻には日本時間のオフセットを含めます（例 `2027-01-16T10:00:00+09:00`）。時刻、距離、費用が不明の場合は `null` または省略を使い、費用が無料の場合は `0` を使います。

北陸旅行と南紀旅行の日付・時程はデモ用です。確認済みの記録では、仕様書で確認できた範囲の情報を使用しています。デモ用に生成した風景画像には「デモ画像」と表示しています。トップの登録件数にはサンプルを含み、訪問都道府県と走行距離は確認済みの記録から集計します。

## データ取得と表示

[types.ts](src/data/types.ts) にデータ型と `TravelRepository` の契約を、[repository.ts](src/data/repository.ts) に JSON を使う実装を置いています。画面は `listTrips()` と `getTrip(id)` を呼び出します。将来は同じ契約を使って API 経由のデータ取得へ切り替えられます。旅行・日・時程項目・地点詳細・移動詳細・写真をIDで関連づけています。

この試作はクライアント側でサンプルを読み込みます。データの `visibility` は将来のための属性です。サンプルJSONはブラウザに配信されるので、実装中も非公開情報や秘密情報は入れないでください。
