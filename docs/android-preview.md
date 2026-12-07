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

## APK のビルドとインストール

USB デバッグを許可した Android 端末を接続し、Windows の PowerShell で次を実行します。

```powershell
pnpm run install:android
```

端末の ABI に合わせたデバッグ APK をビルドし、`adb install -r` で上書きインストールします。APK は `src-tauri/gen/android/app/build/outputs/apk/<ABI>/debug/` に出力されます。SDK、NDK、JDK、端末に対応する Rust ターゲットが必要です。`NDK_HOME` が未設定なら SDK 内の最新の NDK を使います。

端末が複数ある場合は `adb devices` でシリアルを確認して指定します。

```powershell
pnpm run install:android -Serial <シリアル>
```

デバッグ署名を使うため、異なる署名のアプリには上書きできません。その場合、スクリプトは既存アプリを削除せずエラーで終了します。
