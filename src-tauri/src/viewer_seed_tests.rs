use super::{seed_if_missing, temporary_path};
use std::fs;
use std::path::PathBuf;

fn temp_dir(name: &str) -> PathBuf {
  let dir = std::env::temp_dir().join(format!("chlens-viewer-seed-{name}-{}", std::process::id()));
  let _ = fs::remove_dir_all(&dir);
  fs::create_dir_all(&dir).unwrap();
  dir
}

#[test]
fn 同梱dbが無ければコピーしない() {
  let dir = temp_dir("no-bundle");
  let destination = dir.join("config").join("viewer.db");

  assert!(!seed_if_missing(&dir.join("missing.db"), &destination).unwrap());
  assert!(!destination.exists());
}

#[test]
fn コピー先が無ければ親フォルダーごと作ってコピーする() {
  let dir = temp_dir("copy");
  let bundled = dir.join("bundled.db");
  fs::write(&bundled, b"seed").unwrap();
  let destination = dir.join("config").join("viewer.db");

  assert!(seed_if_missing(&bundled, &destination).unwrap());
  assert_eq!(fs::read(&destination).unwrap(), b"seed");
  assert!(!temporary_path(&destination).exists());
}

#[test]
fn コピー先がすでにあれば利用者のデータを上書きしない() {
  let dir = temp_dir("keep");
  let bundled = dir.join("bundled.db");
  fs::write(&bundled, b"seed").unwrap();
  let destination = dir.join("viewer.db");
  fs::write(&destination, b"user data").unwrap();

  assert!(!seed_if_missing(&bundled, &destination).unwrap());
  assert_eq!(fs::read(&destination).unwrap(), b"user data");
}

#[test]
fn 前回の中断で残った一時ファイルを捨ててやり直す() {
  let dir = temp_dir("resume");
  let bundled = dir.join("bundled.db");
  fs::write(&bundled, b"complete seed").unwrap();
  let destination = dir.join("viewer.db");
  fs::write(temporary_path(&destination), b"partial").unwrap();

  assert!(seed_if_missing(&bundled, &destination).unwrap());
  assert_eq!(fs::read(&destination).unwrap(), b"complete seed");
}
