# 閲覧専用ビルド（ログ同梱版）

Sikiのログを同梱し、書き込みや掲示板への通信を使わずに読める Tauri 版です。板一覧には同梱ログのある板だけが並び、
板を開くとその板のログがスレ一覧になります。横断検索は、通常版と同じ閲覧履歴ページの検索欄で行います
（本文は `content:` を付けて検索します）。

## 作り方

1. Sikiの `log` フォルダから、ログ入りのSQLite DBを作ります。複数のフォルダを1回で渡すと、
   フォルダをまたいだ重複と既読もまとめて解決します。

   ```powershell
   pnpm run build:viewer:db "E:\AppData\Siki\SikiMain\profile\log" "E:\AppData\Siki\SikiMain\profile\-log"
   ```

   出力は `viewer-data/chlens-viewer.db`（`.gitignore` 済み）です。SikiのログがSikiMain・Sub・Sub2の約25,000ファイル（2.8GB）のとき、
   作成に約17分かかり、DBは約1.8GBになります（本文検索用の全文を含みます）。

2. 実行ファイルを作ります。

   ```powershell
   pnpm run build:viewer:exe   # 実行ファイルだけ（インストーラーなし）
   pnpm run build:viewer       # インストーラーも作る
   ```

   `build:viewer:exe` は、通常版と別の名前で `viewer-dist/chlens-viewer.exe` と `viewer-dist/viewer-data/chlens-viewer.db` を出力します
   （`scripts/package-viewer.mjs`）。`viewer-dist/` ごと配布します。cargoの出力（`chlens.exe`）は通常版と同じ名前のままです。DBが約1.8GBあるため、インストーラー（NSIS・MSI）は上限に近づきます。
   `build:viewer:exe` の形を勧めます。

## 取り込みの内容

- スレのログ（`<ホスト>/<板>/<スレID>.json`）。同じスレの版違いは、レスが一番多い版を残し、同数なら新しい版を残します。
- 板の日本語名（`subject.json` の `title`）。無ければ板のフォルダ名を使います。
- 既読位置（`read.db`）。ログを取り込んだスレだけ引き継ぎます。
- アプリが対応していない掲示板（あにまん掲示板、ふたばなど）も、`location` をそのままスレのURLにして取り込みます。
- 取得失敗の記録だけのファイル（404など）は、本文がないので取り込みません。件数だけ表示します。

取り込まないもの: 板のスレ一覧のキャッシュ（`subject.json` のスレ一覧部分と `past.json`）、お気に入り、書き込み履歴、NG設定など。

## 閲覧専用ビルドの動き

- 初回起動で、同梱のDBをアプリの設定フォルダー（`chlens-viewer.db`）へコピーします。約1.8GBあるため、初回は起動に時間がかかります。
  2回目以降は上書きしないので、既読や開いたタブは残ります。作り直したDBへ差し替えるときは、設定フォルダーの `chlens-viewer.db` を消してください。
- 通常版のデータ（`chlens.db`）とは別のDBを使うので、混ざりません。
- スレ画面の更新・自動更新・書き込み・過去実況の操作は出ません（`src/features/archive-replay/browser/position-store.ts` の `isViewerBuild`）。

## 速さ

全件（23,375ログ・約1.8GB）のDBでの実測です（Tauri版のデバッグビルド）。

| 操作 | 時間 |
| --- | --- |
| 板一覧の表示 | 約0.1秒 |
| 7,600スレの板を開く | 約0.5秒 |
| スレを開く | 約0.1秒 |
| 閲覧履歴のタイトル検索 | 約2秒 |
| 本文検索（`content:`）、一致なし | 約4.5秒 |
| 本文検索、約1,400ログが一致 | 約10秒 |

速さのための仕組み:

- **スレ一覧の仮想スクロール**: `SimpleDataTable` は300行を超えると、見えている範囲の行だけを描画します。
- **被覆インデックス**: `cache` テーブルは本文（`parsed_json`）の後ろに `title` や `board_url` などの列が並ぶため、
  それらを読むだけで本文の置き場（オーバーフローページ）まで辿ります。ログ一覧と板のスレ一覧が使う列を
  すべて含むインデックス（`VIEWER_INDEX_DDL`）を作り、本文に触れずに引けるようにしています。
- **本文検索の絞り込み**: `viewer_log_text` に、検索と同じ正規化（全角半角・大小文字・かな）を済ませた全文を持ちます。
  語を含むログをSQLiteで先に絞り、そのログだけ本文を読んで判定します。語を含まないログは一致なしとして扱うので、
  結果は全件を読んだ場合と同じです。通常のDB（`viewer_log_text` なし）では、従来どおり全ログを読みます。

## 検証

```powershell
pnpm run test:e2e:viewer
```

`tests/fixtures/siki-viewer` の小さなログからDBを作り、閲覧専用ビルドの実行ファイルで板一覧・スレ一覧・スレ表示・横断検索と、
掲示板へ通信しないことを確かめます。このコマンドは E2E 用の実行ファイル（`target/debug/chlens.exe`）を閲覧専用ビルドで上書きします。
通常版の Tauri E2E（`pnpm run test:e2e:tauri`）は、先に自動で通常ビルドへ作り直されます。
