# Android 版のプレビュー

Android エミュレーターを起動し、リポジトリのルートで実行します。

```powershell
pnpm dev:android
```

初回は Rust や Android のビルドに時間がかかります。終了するときはターミナルで `Ctrl+C` を押します。Android の WebView は PC の Chrome で `chrome://inspect` を開くと検査できます。

Android SDK、NDK、JDK、Rust の Android ターゲットが必要です。必要な SDK の設定は [Tauri の前提条件](https://v2.tauri.app/start/prerequisites/)を参照してください。`NDK_HOME` が未設定の場合は、使う NDK のディレクトリを指定します。

```powershell
$env:NDK_HOME = Join-Path $env:ANDROID_HOME 'ndk/<インストール済みのバージョン>'
```

このプレビューは Android 対応の作業用です。デスクトップの複数ウィンドウやコメント Overlay を再現するものではありません。
