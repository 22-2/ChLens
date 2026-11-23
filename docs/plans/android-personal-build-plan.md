# ChLens Android個人利用版の実装計画

2026-11-18時点の計画。Windowsの開発環境からAndroidの手元の1台に入れられるAPKを作る。`develop` 起点の `codex/android-personal` ブランチで、`V:/repos/worktrees/read.crx-2-android` を作業場所とする。

## 1. 初版の範囲

- ホームから板一覧、お気に入り、閲覧履歴に入り、板 → スレ一覧 → レスの順に1画面ずつ表示する。
- 画面上部に複数のタブを並べる。少ないときは各タブにタイトルを表示し、増えるとタイトル欄を縮め、収まらないタブへ横スクロールで移動できる。
- 普段使う板で、スレの取得・更新、スレ内の絞り込み、アンカーの参照、既読位置の復元、お気に入りの追加・削除、返信ができる。
- Androidの戻るボタンとジェスチャーが使え、日本語キーボードを開いたまま入力欄と送信操作が使える。
- 本文やメニューの外部リンクは端末の既定ブラウザで開き、アプリの画面は外部ページに置き換わらない。
- 同じアプリIDと署名の次のAPKを上書きして、既読・履歴・お気に入り・設定を引き継げる。

公開・ストア対応、iOS、PCとの同期、画像の端末保存、スレ立て、設定画面の全面対応、別窓・画面分割・実況オーバーレイは初版の範囲外とする。投稿Cookieの再起動後の永続化も初版の範囲外とする。現行の暗号化実装はWindows専用で、Windows以外では暗号化を返さずメモリ上だけでCookieを扱うため、Androidではこの動作で同一セッション内の投稿を通す。再起動するたびに必要になる掲示板側の確認が普段使いを妨げる場合は、端末固有の鍵を使う永続化を追加で見積もる。[投稿Cookieの暗号化実装](../../src-tauri/src/cookie_cipher.rs)

## 2. 構成と流用箇所

Tauri v2のAndroidターゲットを追加し、既存のReact UIとサービスコンテナを共用する。`bbs-browser` は単画面の遷移、重なった画面の閉じ方、キーボードと返信欄の配置の参考にする。同リポジトリのTauri版でスクロールと絞り込みの遅さが報告されているため、ChLensでも読み取り試作の段階で計測する。[比較対象がネイティブ版を作った経緯](https://github.com/contentsview08/bbs-browser/commit/116592f6dce4e220ad132ab48ff8e9fbccba3543)

| 領域 | 既存の入口 | Androidで行うこと |
|---|---|---|
| 起動 | [Tauriの起動処理](../../src-tauri/src/lib.rs)、[Tauri設定](../../src-tauri/tauri.conf.json)、[既定の権限](../../src-tauri/capabilities/default.json) | Android設定に `main` だけを置く。別窓の生成（`window_features`・`on_new_window`）、再読み込み時の別窓の片付け、Overlayのクリック透過（`set_ignore_cursor_events`）はTauriのデスクトップ専用APIなので `#[cfg(desktop)]` に限定する。権限は `platforms` でデスクトップ用とAndroid用に分け、Android用はメイン画面に必要なIPC・SQLite・戻る操作・外部リンクから始める。 |
| 通信とデータ | [共通プラットフォーム](../../src/app/platform/index.ts)、[Tauri HTTP](../../src/app/platform/tauri/HttpClient.ts)、[SQLite初期化](../../src/app/platform/tauri/drizzle/db.ts)、[設定の保存](../../src/app/platform/tauri/StorageManager.ts)、`packages/chlib` | 既存の通信・解析・保存を使う。端末でのバイナリ応答、差分取得、DB初期化を確認する。設定はWebViewの `localStorage` に入り、保存先はオリジンごとに分かれるため、WebViewのスキーム（`useHttpsScheme`）とアプリID（`com.chlens.app`）は初回インストール前に決め、以後は変えない。 |
| 画面と遷移 | [アプリの組み立て](../../src/view/browser/App.tsx)、[ページ描画](../../src/view/browser/shell/page-renderers.tsx)、[タブ履歴](../../src/view/browser/state/tabs/tab-store-actions.ts)、[ブラウザ履歴の変換](../../src/features/tabs/ui/WindowNavigationBridge.tsx) | Tauri CLIがビルド前のコマンドに渡す `TAURI_ENV_PLATFORM` を `vite.config.ts` でビルド時の定数にし、Android向けのビルドでのみ1ペインの画面枠を選ぶ。デスクトップ版のバンドルにモバイル用の画面枠を含めないためである。ページ描画と `NAVIGATE`／`GO_BACK` を共用し、戻る操作は `@tauri-apps/api/app` の `onBackButtonPress` に一本化する。 |
| 外部リンク | [Tauriの窓操作](../../src/app/platform/tauri/WindowManager.ts)、[Tauriの起動処理](../../src-tauri/src/lib.rs) | Windowsでは `window.open` をRustの `on_new_window` が受けて既定ブラウザへ渡しているが、AndroidではこのハンドラがTauriで未対応になる。Androidの `openUrlInTab` はオープナーのプラグインで外部ブラウザへ渡し、Rustの `on_navigation` でアプリ外への遷移を拒否する。 |
| レス表示 | [スレ画面](../../src/view/browser/pages/ThreadPage.tsx)、[仮想リスト](../../src/features/thread/ui/VirtualResList.tsx) | 既存の仮想スクロールと既読計測を利用する。レス操作はタップで開き、画面下端やシステムバーに隠れないようにする。 |
| 返信 | [投稿画面](../../src/features/write/ui/WritePanelContent.tsx)、[投稿用通信](../../src/app/platform/tauri/WriteTransport.ts) | 書き込みセッションと送信処理を共用する。下部の返信欄を、入力時も本文・送信ボタンが見える高さに収める。 |

画面の組み立ては `src/view/browser/shell/`、Android固有の処理はプラットフォーム層またはAndroid側に置く。試作では既存のページに必要なプロバイダーを確認し、PC用のペイン操作や別窓をAndroidから呼び出す入口は配置しない。余白・色・重なり順は既存のデザイントークンを使う。

## 3. 実装順と完了条件

### 1. Androidで起動と通信を通す（1.5〜2.5人日）

1. WindowsのAndroid Studio、SDK、ADBを使う。調査時点では標準SDKディレクトリ内にNDKが見当たらず、stableツールチェーンにAndroidターゲットが入っていなかった。作業場所で `pnpm install` を済ませ、JDK、NDK、`JAVA_HOME`・`ANDROID_HOME`・`NDK_HOME` を用意し、実機のABIに合わせて `rustup target add aarch64-linux-android` などでターゲットを追加する。`adb devices` でUSB接続を確認する。
2. `lib.rs` のデスクトップ専用APIを `#[cfg(desktop)]` に分け、デスクトップ向けのビルドとRustのテストが従来どおり通ることを先に確認する。
3. `pnpm exec tauri android init` でAndroidプロジェクトを生成する。`tauri.android.conf.json` で `main` だけの窓構成とWebViewのスキームを決め、既存のTauri起動処理からAndroidで使える通信・ログ・SQLiteを初期化する。権限はAndroid用を分け、デスクトップの設定と権限は従来の動作を維持する。生成された `src-tauri/gen/android` をコミットするかを決める。コミットする場合も、署名設定のファイルは `.gitignore` で除外する。
4. `pnpm exec tauri android dev` で初回起動し、板一覧・スレ一覧・スレ本文の取得とSQLiteの読み書きを確認する。現在の設定には `devUrl` がなく、`beforeDevCommand` が監視付きのビルドなので、フロントエンドの変更が実機に届くまでの手順もここで確かめる。Rustのログは端末ログ（logcat）に出るため、JavaScriptのエラーもWebViewのリモートデバッグか端末ログで追える状態にする。

**完了条件**　Windowsでビルドでき、実機で起動する。デスクトップ向けのビルドとRustのテストも通る。普段使う板の本文が文字化けせず表示され、アプリを再起動してもDBを開ける。通信に失敗した場合は、画面から再試行でき、ログで原因を追える。[Tauriの開発手順](https://v2.tauri.app/develop/) · [対象OSごとの権限設定](https://v2.tauri.app/security/capabilities/#target-platform)

### 2. 読み取り試作と実機計測（2.5〜4人日）

1. 板一覧 → スレ一覧 → レスを1画面ずつ表示する。既存の選択・追加・閉じる操作とタブごとの履歴を使い、上部にAndroid用のタブバーを置く。タブ数と画面幅に応じて各タイトル欄の幅を縮め、長いタイトルは末尾を省略する。タップできる最小幅に達したらタブ列を横スクロールさせ、タブを追加・選択した際は選択中のタブが見える位置へ寄せる。タブバーの下に戻る・画面名・更新を置き、レスのアンカーと絞り込みをタップで開けるようにする。メイン画面のHTML（`vite.config.ts` で生成）には `viewport` の指定がないため、Android向けに `width=device-width`、`viewport-fit=cover`、`interactive-widget=resizes-content` を指定する。
2. Androidの戻る操作を既存の画面履歴につなぐ。Tauriは `onBackButtonPress` のリスナーがあると常にJavaScriptへ渡し、ないと `canGoBack` のときWebViewの履歴を戻す。既存の `WindowNavigationBridge` は `popstate` のたびに `pushState` するため、そのままでは一度戻った後にアプリを戻る操作で抜けられなくなる。Androidではこの変換を無効にし、リスナー登録に必要な権限を確認する。キーボードが開いていればOSに閉じさせ、その後は最前面のポップアップや絞り込み → 直前の画面の順で、一操作につき一段だけ戻る。ホームにいる間はリスナーを外し、Androidの標準動作に戻す。
3. 外部リンクを既定ブラウザで開く経路を通し、本文のリンク、レスメニュー、メディアビューアー、アドレス欄の候補から開いても、アプリの画面が外部ページに置き換わらないことを確認する。
4. システムバー・カットアウト・画面下端の余白と、キーボード表示時の入力欄の位置を実機で確認する。Android 15以降は画面の端まで描画する表示が必須になり、`adjustResize` で画面が縮まない例があるため、返信の実装を待たずに仮の入力欄で確かめる。WebViewの `env(safe-area-inset-*)` やキーボードの高さが取れない場合は、Android側で余白を渡す処理を見積もりに加える。
5. 1,000レス規模の固定データで、表示開始、連続スクロール、アンカージャンプ、絞り込みを同じ実機・同じビルドで各3回確認する。初回取得を含めた計測と、取得済みの本文での描画・入力の計測を分ける。文字中心と画像リンクが多いケースを用意する。リポジトリで使うデータには架空のURLを使う。

**完了条件**　タブが少ないときは選択中・未選択の両方でタイトルが見える。端末幅に収まらない数を開くとタイトル欄が縮み、横スクロールで端のタブまで選べる。戻ったときに元の一覧の位置を見失わず、ホームで戻るとアプリを抜けられる。外部リンクでアプリの画面が置き換わらない。キーボードを開いても仮の入力欄が隠れない。スクロール中の白抜けや絞り込み時の入力遅延が普段使いを妨げる頻度で出ない。端末とWebViewのバージョン、最初のレスが見えるまでの時間、絞り込み操作から結果描画までの時間、白抜けが出た操作を記録する。開発時の挙動に疑いがあればAPKでも計測する。[Androidの戻る操作](https://developer.android.com/guide/navigation/custom-back) · [既存の仮想スクロール計画](thread-virtual-scroll-plan.md)

ここまでで **累計4〜6.5人日**。表示が重い場合は、固定データで絞り込みの計算・レスの再描画・画像読み込みを切り分け、影響が大きい箇所を直して同じ条件で再測定する。共通の描画処理に大きな変更が必要な場合や、余白・キーボード対応にAndroid側の処理が必要な場合は、返信の実装に進む前に工数を見直す。

### 3. 既読・お気に入り・返信を通す（1〜2人日）

1. 既存の既読保存、お気に入り、閲覧履歴をAndroidの画面から使えるようにする。更新で新着が来ても途中の読書位置が飛ばず、再起動して同じスレを開くと最後に読んだ位置に戻ることを確認する。
2. スレから返信欄を開き、アンカーの挿入、日本語IMEでの入力、投稿確認、エラー時の再試行をつなぐ。連打で二重送信されず、失敗時に入力を保持する。送信結果が不明な場合は自動再送せず、入力を保持してスレを確認できるようにする。
3. 投稿の文字コード、確認画面、Cookieの引き継ぎはテスト用の応答で確認する。実際の投稿は本人が普段使う板で必要に応じて確認する。

**完了条件**　既読・履歴・お気に入りを再起動後に参照できる。IMEを開いても返信欄を操作でき、確認を挟む投稿と失敗時の復帰をテスト環境で確認できる。

### 4. 自分用APKで一通り確認する（1〜3人日）

1. 実機のABIだけを指定してビルドする。arm64の端末なら `pnpm exec tauri android build --apk --target aarch64` を使う。署名設定がないとリリース版のAPKは署名されないため、`gen/android/app/build.gradle.kts` に署名設定を加え、鍵の場所とパスワードはリポジトリ外の `keystore.properties` などから読む。開発用と普段使い用の署名が違う場合は、普段使い用の初回インストールと次回更新を同じ署名で揃える。
2. バージョンコードは `tauri.conf.json` の `version` から決まるため、上書きの検証では前の版より下げない。毎回上げるか、`bundle.android.versionCode` で指定する。
3. 初回インストール → 読み書きの確認 → アプリ終了・再起動 → 次のAPKで上書きの順に試す。オフラインからの復帰、バックグラウンドからの再開、絞り込み中と返信中の戻る操作も確認する。
4. リリース版では平文HTTPの通信が既定で禁じられている可能性があるため、生成された `AndroidManifest.xml` と `build.gradle.kts` の `usesCleartextTraffic` を確認し、`http://` の画像サムネイルがAPKでも表示されるかを見る。掲示板の取得と投稿はRustの通信を使うため、この設定の影響を受けない。
5. `pnpm exec vp check` と `pnpm exec vp test` を実行する。共有の起動・画面・通信を変更した場合は、Windows Tauriの起動と既存の別窓・外部リンク・読み書き、Chrome拡張の板・スレ表示も確認する。

**完了条件**　手元の端末でAPKを単体起動でき、開発サーバーを立てずに普段使う板を読み書きできる。次版を上書きしても既読・履歴・お気に入り・設定が残る。実装時にAPKの場所、導入コマンド、署名の扱いを記録する。[Tauri Android CLI](https://v2.tauri.app/reference/cli/#android-build)

## 4. 見積もり

| 到達点 | 累計工数 |
|---|---:|
| Androidでの起動・通信・SQLite | 1.5〜2.5人日 |
| 読み取り・戻る操作・外部リンク・長いスレの実機評価 | 4〜6.5人日 |
| 既読・お気に入り・返信 | 5〜8.5人日 |
| 自分用APKでの更新・回帰確認まで | **6〜12人日** |

1人・実機1台・普段使う板に絞った概算。Androidビルドと実機計測は未実施のため、ビルドと実機性能を確認できた段階で工数を更新する。余白・キーボード対応にAndroid側の処理が必要になった場合は、手順2の終わりで工数を見直す。
