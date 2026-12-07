param(
  [string] $Serial
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$adbCommand = Get-Command adb -ErrorAction SilentlyContinue
if ($adbCommand) {
  $adb = $adbCommand.Source
} elseif ($env:ANDROID_HOME -and (Test-Path (Join-Path $env:ANDROID_HOME 'platform-tools/adb.exe'))) {
  $adb = Join-Path $env:ANDROID_HOME 'platform-tools/adb.exe'
} elseif ($env:ANDROID_SDK_ROOT -and (Test-Path (Join-Path $env:ANDROID_SDK_ROOT 'platform-tools/adb.exe'))) {
  $adb = Join-Path $env:ANDROID_SDK_ROOT 'platform-tools/adb.exe'
} else {
  throw 'adb が見つかりません。Android SDK の platform-tools をインストールしてください。'
}

if (-not $env:NDK_HOME) {
  $sdkRoot = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { $env:ANDROID_SDK_ROOT }
  $ndkDir = if ($sdkRoot) { Join-Path $sdkRoot 'ndk' } else { $null }
  $ndk = if ($ndkDir -and (Test-Path $ndkDir)) {
    Get-ChildItem -LiteralPath $ndkDir -Directory | Where-Object { $_.Name -match '^\d+(\.\d+)*$' } |
      Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1
  }
  if (-not $ndk) { throw 'NDK が見つかりません。NDK_HOME を設定するか Android SDK に NDK をインストールしてください。' }
  $env:NDK_HOME = $ndk.FullName
}

$deviceLines = & $adb devices
if ($LASTEXITCODE -ne 0) { throw 'adb devices に失敗しました。' }
$devices = @($deviceLines | Where-Object { $_ -match '^\S+\s+device\s*$' } | ForEach-Object { ($_ -split '\s+')[0] })
if ($Serial) {
  if ($Serial -notin $devices) { throw '指定した端末を利用できません。USB デバッグの許可と adb devices を確認してください。' }
} else {
  if ($devices.Count -ne 1) { throw '利用可能な端末を1台接続するか、-Serial で端末を指定してください。adb devices で接続状態を確認できます。' }
  $Serial = $devices[0]
}

$abiList = & $adb -s $Serial shell getprop ro.product.cpu.abilist
if ($LASTEXITCODE -ne 0) { throw '端末の ABI を取得できませんでした。' }
$target = $null
foreach ($abi in ("$abiList".Trim() -split ',')) {
  $target = switch ($abi.Trim()) {
    'arm64-v8a' { 'aarch64' }
    'armeabi-v7a' { 'armv7' }
    'x86_64' { 'x86_64' }
    'x86' { 'i686' }
    default { $null }
  }
  if ($target) { break }
}
if (-not $target) { throw "対応する ABI が見つかりません: $abiList" }
$flavor = switch ($target) {
  'aarch64' { 'arm64' }
  'armv7' { 'arm' }
  'x86_64' { 'x86_64' }
  'i686' { 'x86' }
}

Write-Host "Android APK をビルドします (端末: $Serial、ターゲット: $target)"
Push-Location $repoRoot
try {
  & pnpm exec tauri android build --debug --apk --split-per-abi --target $target --ci
  if ($LASTEXITCODE -ne 0) { throw 'Android APK のビルドに失敗しました。' }
  # 端末の ABI 専用 APK を選び、別 ABI の古い成果物を混ぜない。
  $apk = Join-Path $repoRoot "src-tauri/gen/android/app/build/outputs/apk/$flavor/debug/app-$flavor-debug.apk"
  if (-not (Test-Path -LiteralPath $apk -PathType Leaf)) { throw "ビルドした APK が見つかりません: $apk" }

  # 署名が異なる既存アプリは削除せず、adb のエラーを表示して処理を中断する。
  Write-Host 'APK を上書きインストールします...'
  & $adb -s $Serial install -r $apk
  if ($LASTEXITCODE -ne 0) { throw 'APK のインストールに失敗しました。端末の状態と既存アプリの署名を確認してください。' }
  Write-Host "インストールしました: $apk"
} finally {
  Pop-Location
}
