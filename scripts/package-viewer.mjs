/**
 * 閲覧専用ビルドの実行ファイルを、通常版と別の名前（chlens-viewer.exe）で `viewer-dist/` へまとめる。
 *
 * 変更理由: cargoのパッケージ名が実行ファイル名になるため、閲覧専用ビルドも通常版と同じ chlens.exe で
 * 出力され、同じ出力先の通常版を上書きし、配布物としても見分けが付かなかった。
 * ビルドの後で名前を付けて並べ直し、同梱のログDBと一緒に持ち出せる1つのフォルダにする。
 *
 * 同梱DBは実行ファイルの隣の `viewer-data/` から探される（src-tauri/src/viewer_seed.rs）ため、
 * 実行ファイル名を変えても動作は変わらない。
 */
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUTPUT_DIR = path.join(repoRoot, "viewer-dist");
const EXE_NAME = "chlens-viewer.exe";
const BUNDLED_DB = path.join(repoRoot, "viewer-data", "chlens-viewer.db");

/** cargoの出力先は `.cargo/config.toml` などでも変わるため、推測せず `cargo metadata` に聞く。 */
function resolveBuiltExecutable() {
  const metadata = execFileSync(
    "cargo",
    ["metadata", "--format-version", "1", "--no-deps", "--manifest-path", "src-tauri/Cargo.toml"],
    { cwd: repoRoot, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  const { target_directory: targetDir } = JSON.parse(metadata);
  return path.join(targetDir, "release", "chlens.exe");
}

async function assertFile(file, hint) {
  try {
    if ((await stat(file)).isFile()) return;
  } catch {
    // 下で同じエラーにまとめる。
  }
  throw new Error(`${file} がありません。${hint}`);
}

async function main() {
  const builtExe = resolveBuiltExecutable();
  await assertFile(builtExe, "先に tauri build でビルドしてください");
  await assertFile(BUNDLED_DB, "先に pnpm run build:viewer:db でログ入りDBを作ってください");

  const dbOutputDir = path.join(OUTPUT_DIR, "viewer-data");
  await mkdir(dbOutputDir, { recursive: true });
  await copyFile(builtExe, path.join(OUTPUT_DIR, EXE_NAME));
  await copyFile(BUNDLED_DB, path.join(dbOutputDir, path.basename(BUNDLED_DB)));
  console.log(`出力: ${path.join(OUTPUT_DIR, EXE_NAME)}`);
  console.log(`      ${path.join(dbOutputDir, path.basename(BUNDLED_DB))}`);
}

await main();
