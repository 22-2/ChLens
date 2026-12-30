use std::fs::{self, OpenOptions};
use std::io::{self, ErrorKind, Write};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::State;

const FILE_NAME: &str = "debug-events.jsonl";
/// 上限を超えたときに、それまでの分を移す先。1世代だけ残す。
const OLD_FILE_NAME: &str = "debug-events.old.jsonl";
const MAX_FILE_BYTES: u64 = 2 * 1024 * 1024;

/// 画面側の重要なログを、アプリの外からも読めるファイルへ残す。
///
/// 変更理由: `chlens.log` はプラグインの既定で約40KBごとに入れ替わり、画面側のスタックや状態を
/// 書くとRust側の記録まですぐ押し流す。形式も違うため、1行1件のJSONを別のファイルへ書く。
pub struct DebugLogFile {
  dir: PathBuf,
  max_bytes: u64,
  // 複数の窓から同時に書かれても、行の途中や入れ替えの途中で混ざらないようにする。
  lock: Mutex<()>,
}

impl DebugLogFile {
  pub fn new(dir: PathBuf) -> Self {
    Self {
      dir,
      max_bytes: MAX_FILE_BYTES,
      lock: Mutex::new(()),
    }
  }

  fn append(&self, lines: &[String]) -> io::Result<()> {
    if lines.is_empty() {
      return Ok(());
    }
    let mut text = String::new();
    for line in lines {
      // 1行1件を保ち、改行を含む値で後続の行まで読めなくならないようにする。
      text.push_str(&line.replace(['\r', '\n'], " "));
      text.push('\n');
    }

    let _guard = self
      .lock
      .lock()
      .unwrap_or_else(|poisoned| poisoned.into_inner());
    fs::create_dir_all(&self.dir)?;
    let path = self.dir.join(FILE_NAME);
    let current_bytes = match fs::metadata(&path) {
      Ok(metadata) => metadata.len(),
      Err(error) if error.kind() == ErrorKind::NotFound => 0,
      Err(error) => return Err(error),
    };
    if current_bytes > 0 && current_bytes + text.len() as u64 > self.max_bytes {
      fs::rename(&path, self.dir.join(OLD_FILE_NAME))?;
    }
    OpenOptions::new()
      .create(true)
      .append(true)
      .open(&path)?
      .write_all(text.as_bytes())
  }

  fn clear(&self) -> io::Result<()> {
    let _guard = self
      .lock
      .lock()
      .unwrap_or_else(|poisoned| poisoned.into_inner());
    for name in [FILE_NAME, OLD_FILE_NAME] {
      match fs::remove_file(self.dir.join(name)) {
        Err(error) if error.kind() != ErrorKind::NotFound => return Err(error),
        _ => {}
      }
    }
    Ok(())
  }
}

// ファイルへの書き込みで画面の描画や操作を待たせないよう、どちらもメインスレッドの外で動かす。
#[tauri::command(async)]
pub fn append_debug_log_file(
  state: State<'_, DebugLogFile>,
  lines: Vec<String>,
) -> Result<(), String> {
  state
    .append(&lines)
    .map_err(|error| format!("ログファイルへ書き込めませんでした: {error}"))
}

#[tauri::command(async)]
pub fn clear_debug_log_file(state: State<'_, DebugLogFile>) -> Result<(), String> {
  state
    .clear()
    .map_err(|error| format!("ログファイルを削除できませんでした: {error}"))
}

#[cfg(test)]
#[path = "debug_log_file_tests.rs"]
mod tests;
