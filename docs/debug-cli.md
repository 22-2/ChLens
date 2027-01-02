# Tauri版デバッグCLI

起動中のTauri版ChLensへWebView2のリモートデバッグ（CDP）で接続し、画面内の状態と直近ログをJSONで取り出します。利用者の環境でしか再現しない不具合を、DevToolsを手で開かずにシェルやエージェントから調べるための経路です。

## 起動

開発版は次のコマンドで、CDPのポート `9222` を開けて起動します。

```text
pnpm dev:tauri:debug
```

インストール版やリリースビルドでは、環境変数を設定したシェルから実行ファイルを起動します。

```powershell
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=9222"
& "<ChLensの実行ファイル>"
```

通常起動ではポートを開けません。CDPのポートを開けている間は、同じPCの他のプロセスからも画面内でコードを実行できるため、調査が終わったら通常起動へ戻してください。

## コマンド

```text
pnpm debug:tauri targets                 # 接続できる画面の一覧
pnpm debug:tauri state                   # タブ・スレッド・実況の状態
pnpm debug:tauri state --key tabs        # 1項目だけ
pnpm debug:tauri logs --since 10m        # 直近10分のログ
pnpm debug:tauri logs --category auto-refresh
pnpm debug:tauri logs --level error --limit 50
pnpm debug:tauri logs --persisted --since 2h --until 1h --grep 自動更新
pnpm debug:tauri clear-logs
pnpm debug:tauri eval "document.title"
pnpm debug:tauri state --target overlay  # コメントOverlayの画面側の状態
```

共通オプションは `--port <number>`（既定は環境変数 `CHLENS_CDP_PORT` か `9222`）と `--target main|overlay|replay`（既定は `main`）です。デバッグAPIはメイン画面とコメントOverlay（`overlay`）に組み込んでいます。`replay` で使えるのは `eval` だけです。

## 取得できる内容

`state` は `window.__chlensDebug.state()` の結果です。各機能が `registerDebugStateProvider` で登録した値を返します。

- `tabs`: ペイン・タブ構成と、各タブの `autoRefreshEnabled`・`autoRefreshPageKey`・`autoRefreshStoppedPageKey`
- `thread:<tabId>`: 表示中スレッドの停止判定の入力値（`expired`、`missingFromSubject`、レス数、停止記録、実況の対象かどうか、ライブチャット風表示の未表示件数など）
- `commentOverlay`: コメント実況の対象スレッドと表示状態

コメントOverlayの画面（`--target overlay`）では、次の値を返します。メイン側の `commentOverlay` が `running` なのにコメントが流れないとき、どこで止まっているかを見分けられます。

- `overlayQueue`: 受け取っている実況のスレッド、表示を待つコメントの件数、直近に届いた件数と時刻
- `overlayStage`: 保持しているコメントの件数、表示領域の大きさと直近の変化、設定。`isStageMounted` が `false` なら、描画が例外で止まっています

`logs` は直近1000件のリングバッファです。画面を読み込み直すと消えます。`--persisted` を付けると、IndexedDBに保存した直近約5000件を読みます。再起動前の記録と、同じ画面を使う別窓の記録も含みます。

- どちらも新しいものから `--limit` 件（既定は200件）を返します
- `--since` と `--until` は、今からどれだけ前かを `30s` / `10m` / `2h` / `3d` の形で指定します
- `--grep` は本文と付随データから、大文字と小文字を区別せずに探します

記録する内容は次のとおりです。

- `console.error` / `warn` / `info` / `log` の出力（`category: "console"`）
- `recordDebugEvent` で記録した出来事（`level: "event"`）。呼び出し元のスタックトレースが付きます
  - `auto-refresh`: タブの自動更新状態の変化と原因のaction、画面に示した停止理由、停止記録による開始拒否、停止記録を付けた根拠
  - `comment-overlay`: コメント実況の開始・停止・一時停止・引き継ぎと、Overlayが開始を受け取ったこと
  - `list-loading`: 閲覧履歴・書き込み履歴・ログの一覧の読み込みにかかった時間（`durationMs`）と読んだ行数

Cookie・トークン・パスワードなどのキー名を持つ値は `[redacted]` に置き換えます。

## 接続せずに読めるログファイル

デバッグ接続を有効にせずに起動していても、次のファイルは後から読めます。場所はWindowsでは `%LOCALAPPDATA%\com.chlens.app\logs` です。

- `debug-events.jsonl`: 画面側（メイン、コメントOverlay、過去実況の再生窓。`page` で見分けます）の警告・エラーと、`auto-refresh`（自動更新）・`comment-overlay`（コメント実況）の出来事。1行1件のJSONです。2MBを超えると `debug-events.old.jsonl` へ移し、1世代だけ残します
- `chlens.log`: Rust側の警告・エラー。429を受けたホストと待ち時間もここに残ります

```powershell
Get-Content "$env:LOCALAPPDATA\com.chlens.app\logs\debug-events.jsonl" -Tail 200 | jq -c 'select(.category == "auto-refresh" or .category == "comment-overlay") | {at, message, data}'
```

閲覧先が分からないよう、`debug-events.jsonl` のURLはホスト名だけを残します。ただし、エラーの文言などにURL以外の閲覧内容が含まれることはあります。設定画面の「ログを削除」では、この2つの `debug-events` ファイルも消えます。

## 調べたい状態を追加する

```ts
import { registerDebugStateProvider } from "src/app/debug/debug-api";
import { recordDebugEvent } from "src/app/debug/debug-log";

// 解除関数を返すので、Reactではeffectのcleanupで解除する。
useEffect(() => registerDebugStateProvider("feature:key", () => stateRef.current), []);

recordDebugEvent("feature", "何が起きたか", { 判断に使った値 });
```
