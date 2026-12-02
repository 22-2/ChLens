use std::path::{Path, PathBuf};

/// 閲覧専用ビルドが同梱するログ入りDBの、リソース内の相対パス。
pub const BUNDLED_DB_RESOURCE: &str = "viewer-data/chlens-viewer.db";
/// アプリの設定フォルダーへコピーしたあとのファイル名。フロントエンドが開く名前と揃える。
pub const VIEWER_DB_FILE_NAME: &str = "chlens-viewer.db";

/// 同梱DBが無ければ何もしない。あり、かつコピー先に無いときだけコピーする。
/// コピーしたときは `true` を返す。
///
/// 変更理由: 閲覧専用ビルドは、ログ入りのDBを配布物に同梱する。インストール先は
/// 書き込めないことがあり、既読も保存したいので、初回起動で設定フォルダーへ写して使う。
/// 2回目以降は上書きせず、利用者が付けた既読と開いたタブを残す。
/// 途中で終了しても壊れたDBが残らないよう、一時ファイルへ書いてから名前を変える。
pub fn seed_if_missing(bundled: &Path, destination: &Path) -> std::io::Result<bool> {
  if !bundled.is_file() || destination.exists() {
    return Ok(false);
  }

  if let Some(parent) = destination.parent() {
    std::fs::create_dir_all(parent)?;
  }
  let temporary = temporary_path(destination);
  // 前回の中断で残った一時ファイルは、内容が不完全なので消してからやり直す。
  match std::fs::remove_file(&temporary) {
    Ok(()) => {}
    Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
    Err(error) => return Err(error),
  }
  std::fs::copy(bundled, &temporary)?;
  std::fs::rename(&temporary, destination)?;
  Ok(true)
}

fn temporary_path(destination: &Path) -> PathBuf {
  let mut name = destination.as_os_str().to_owned();
  name.push(".seeding");
  PathBuf::from(name)
}

#[cfg(test)]
#[path = "viewer_seed_tests.rs"]
mod tests;
