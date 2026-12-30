use super::*;

/// テストごとの保存先。終わったら、作ったフォルダーごと消す。
struct TempLog(DebugLogFile);

impl TempLog {
  fn new(name: &str, max_bytes: u64) -> Self {
    let dir = std::env::temp_dir().join(format!("chlens-debug-log-{name}-{}", std::process::id()));
    Self(DebugLogFile {
      max_bytes,
      ..DebugLogFile::new(dir)
    })
  }

  fn append(&self, lines: &[&str]) {
    let lines: Vec<String> = lines.iter().map(|line| (*line).to_string()).collect();
    self.0.append(&lines).expect("ログを書き込める");
  }

  fn read(&self, name: &str) -> Option<String> {
    fs::read_to_string(self.0.dir.join(name)).ok()
  }
}

impl Drop for TempLog {
  fn drop(&mut self) {
    let _ = fs::remove_dir_all(&self.0.dir);
  }
}

#[test]
fn フォルダーがなくても作成し_1行1件で追記する() {
  let log = TempLog::new("append", MAX_FILE_BYTES);
  log.append(&["{\"a\":1}", "{\"b\":\r\n2}"]);
  log.append(&["{\"c\":3}"]);
  assert_eq!(
    log.read(FILE_NAME).as_deref(),
    Some("{\"a\":1}\n{\"b\":  2}\n{\"c\":3}\n")
  );
}

#[test]
fn 書くものがなければファイルを作らない() {
  let log = TempLog::new("empty", MAX_FILE_BYTES);
  log.append(&[]);
  assert_eq!(log.read(FILE_NAME), None);
}

#[test]
fn 上限を超える前に入れ替え_古い分は1世代だけ残す() {
  let log = TempLog::new("rotate", 10);
  log.append(&["first"]);
  log.append(&["second"]);
  assert_eq!(log.read(FILE_NAME).as_deref(), Some("second\n"));
  assert_eq!(log.read(OLD_FILE_NAME).as_deref(), Some("first\n"));

  log.append(&["third"]);
  assert_eq!(log.read(FILE_NAME).as_deref(), Some("third\n"));
  assert_eq!(log.read(OLD_FILE_NAME).as_deref(), Some("second\n"));
}

#[test]
fn 削除では入れ替え前の分も消し_ファイルがなくても成功する() {
  let log = TempLog::new("clear", 10);
  log.append(&["first"]);
  log.append(&["second"]);
  log.0.clear().expect("ログを削除できる");
  assert_eq!(log.read(FILE_NAME), None);
  assert_eq!(log.read(OLD_FILE_NAME), None);
  log.0.clear().expect("ファイルがなくても失敗しない");
}
