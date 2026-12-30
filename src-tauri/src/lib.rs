mod cookie_cipher;
mod data_dir;
mod debug_log_file;
mod download;
mod download_path;
#[cfg(feature = "e2e")]
mod e2e_cdp;
mod http_transport;
mod log_level;
#[cfg(desktop)]
mod monitor_preview;
#[cfg(desktop)]
mod overlay_attachment;
#[cfg(desktop)]
mod preview_image;
mod viewer_seed;
mod write_cookies;
mod write_transport;

#[cfg(desktop)]
use std::sync::{
  atomic::{AtomicU64, Ordering},
  Arc,
};

use tauri::Manager;
#[cfg(desktop)]
use tauri::{
  webview::{NewWindowFeatures, NewWindowResponse, PageLoadEvent, WebviewWindowBuilder},
  AppHandle, Runtime, Url, WebviewUrl, WindowEvent,
};

/// `window.open` で要求された子窓を、既存の WindowProxy から操作できる Tauri 窓として作る。
///
/// ブラウザ版と同じく空のドキュメントを先に返し、フロントエンド側がそのドキュメントへ
/// ポータルを移植する。URL を直接読み込む方式にすると WindowProxy とポータルの接続が
/// 切れてしまうため、空窓の生成と外部 URL の許可をここで分けている。
#[cfg(desktop)]
fn create_requested_window<R: Runtime>(
  app: &AppHandle<R>,
  next_label: &Arc<AtomicU64>,
  url: Url,
  features: NewWindowFeatures,
) -> NewWindowResponse<R> {
  // WebView2の既定処理では外部サイトがアプリ内の窓になるため、既定ブラウザへ渡す。
  if url.as_str() != "about:blank" {
    #[cfg(windows)]
    if matches!(url.scheme(), "http" | "https") {
      if let Err(error) = open_external_url(&url) {
        log::error!("外部ブラウザを開けませんでした: {error}");
      }
      return NewWindowResponse::Deny;
    }
    return NewWindowResponse::Allow;
  }

  // 別窓側からさらに書き込み窓やタブ窓を開けるよう、子窓にも同じハンドラを登録する。
  let child_app = app.clone();
  let child_next_label = Arc::clone(next_label);
  let index = next_label.fetch_add(1, Ordering::Relaxed);
  let label = format!("chlens-popup-{index}");

  let builder = WebviewWindowBuilder::new(
    app,
    label.clone(),
    // 検証済みのURLを使い、固定文字列の再解析でパニックしないようにする。
    WebviewUrl::External(url),
  )
  // DOMのWindowProxyから同じOS窓を復元・フォーカスできるよう、生成時のラベルを渡す。
  .initialization_script(format!("window.__chlensPopupLabel = {label:?};"))
  .window_features(features)
  .on_new_window(move |url, features| {
    create_requested_window(&child_app, &child_next_label, url, features)
  })
  .on_document_title_changed(|window, title| {
    if let Err(error) = window.set_title(&title) {
      log::error!("別窓のタイトル更新に失敗しました: {error}");
    }
  })
  .title("chlens");

  match builder.build() {
    Ok(window) => NewWindowResponse::Create { window },
    Err(error) => {
      log::error!("Tauriの別窓作成に失敗しました: {error}");
      NewWindowResponse::Deny
    }
  }
}

#[cfg(windows)]
fn open_external_url(url: &Url) -> Result<(), String> {
  use std::{os::windows::ffi::OsStrExt, ptr};
  use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};

  let target: Vec<u16> = std::ffi::OsStr::new(url.as_str())
    .encode_wide()
    .chain(Some(0))
    .collect();
  // SAFETY: targetは終端NUL付きで、呼び出しが戻るまで有効。残りのポインタは省略可能。
  let result = unsafe {
    ShellExecuteW(
      ptr::null_mut(),
      ptr::null(),
      target.as_ptr(),
      ptr::null(),
      ptr::null(),
      SW_SHOWNORMAL,
    )
  } as isize;
  if result <= 32 {
    return Err(format!("ShellExecuteW エラーコード: {result}"));
  }
  Ok(())
}

#[cfg(desktop)]
fn new_window_handler<R: Runtime>(
  app: AppHandle<R>,
  next_label: Arc<AtomicU64>,
) -> impl Fn(Url, NewWindowFeatures) -> NewWindowResponse<R> + Send + 'static {
  move |url, features| create_requested_window(&app, &next_label, url, features)
}

// モバイルのエントリポイントは戻り値を使わないため、起動失敗はここで報告する。
#[cfg(mobile)]
#[tauri::mobile_entry_point]
fn start_mobile() {
  run().expect("ChLensの起動に失敗しました");
}

/// 同梱リソースにログ入りDBがあれば、tauri-plugin-sql が開く場所へ初回だけコピーする。
/// 通常ビルドには同梱DBがないので、何もしない。
fn seed_viewer_db(
  app: &tauri::App,
  data_override: Option<&std::path::Path>,
) -> Result<(), Box<dyn std::error::Error>> {
  let bundled = app.path().resolve(
    viewer_seed::BUNDLED_DB_RESOURCE,
    tauri::path::BaseDirectory::Resource,
  )?;
  // tauri-plugin-sql は相対パスの接続を設定フォルダーへ結合する。差し替え時は差し替え先を使う。
  let directory = match data_override {
    Some(root) => root.to_path_buf(),
    None => app.path().app_config_dir()?,
  };
  let destination = directory.join(viewer_seed::VIEWER_DB_FILE_NAME);
  if viewer_seed::seed_if_missing(&bundled, &destination)? {
    log::info!("同梱のログDBを {} へコピーしました", destination.display());
  }
  Ok(())
}

pub fn run() -> Result<(), Box<dyn std::error::Error>> {
  // WebView2の保存先は最初のWebViewを作る前に決まるため、Builderより先に差し替える。
  let data_override = data_dir::prepare_override().map_err(|error| {
    std::io::Error::new(
      error.kind(),
      format!("E2E用の保存先を作成できませんでした: {error}"),
    )
  })?;

  #[cfg(feature = "e2e")]
  let context = e2e_cdp::apply(tauri::generate_context!());
  #[cfg(not(feature = "e2e"))]
  let context = tauri::generate_context!();

  let builder = tauri::Builder::default()
    .plugin(tauri_plugin_sql::Builder::default().build())
    .plugin(tauri_plugin_opener::init())
    .plugin(tauri_plugin_clipboard_manager::init())
    .invoke_handler(tauri::generate_handler![
      data_dir::data_dir_override,
      debug_log_file::append_debug_log_file,
      debug_log_file::clear_debug_log_file,
      download::save_download_file,
      http_transport::http_rate_limit_remaining_ms,
      http_transport::shared_http_request,
      log_level::set_log_debug,
      #[cfg(desktop)]
      monitor_preview::capture_comment_overlay_monitor_preview,
      #[cfg(desktop)]
      monitor_preview::set_comment_overlay_capture_excluded,
      #[cfg(desktop)]
      overlay_attachment::list_comment_overlay_windows,
      #[cfg(desktop)]
      overlay_attachment::raise_comment_overlay_above_target,
      #[cfg(desktop)]
      overlay_attachment::read_comment_overlay_target,
      write_transport::clear_all_write_cookies,
      write_transport::clear_write_cookies,
      write_transport::has_any_write_cookies,
      write_transport::has_write_cookies,
      write_transport::write_request
    ]);

  // Androidは設定から生成される本画面だけを使うため、別窓の寿命はデスクトップ側で扱う。
  #[cfg(desktop)]
  let builder = builder
    .on_window_event(|window, event| {
      if window.label() != "main" || !matches!(event, WindowEvent::CloseRequested { .. }) {
        return;
      }

      // 変更理由: Overlayや過去実況再生ウィンドウはMainを閉じても残る構成のため、
      // Main終了をアプリ全体の終了とみなし、裏で残るWebViewやRustプロセスを確実に解放する。
      window.app_handle().exit(0);
    })
    .on_page_load(|webview, payload| {
      if webview.label() != "main" || payload.event() != PageLoadEvent::Started {
        return;
      }

      // 変更理由: 再読み込み時はpagehideからの非同期IPCが途切れ、DOMだけ閉じた
      // 別窓がOS上に残り得る。動的な別窓はMainかその子から作られるため、
      // Mainの新しい文書が始まる前に旧文書に属する窓を閉じる。
      for (label, popup) in webview.app_handle().webview_windows() {
        if label.starts_with("chlens-popup-") {
          if let Err(error) = popup.close() {
            log::error!("再読み込み時に別窓 {label} を閉じられませんでした: {error}");
          }
        }
      }
    });

  builder
    .setup(move |app| {
      // 変更理由: 以前はdebugビルドだけ・Info固定だったため、配布版の不具合をRust側から追えなかった。
      // 常に登録し、既定は warn/error のみにする。`debug_log` 設定はフロントエンドから
      // `set_log_debug` で実行中に切り替える（プラグインは上限をDebugにして絞りだけ動的に変える）。
      let mut log_builder = tauri_plugin_log::Builder::default().level(log::LevelFilter::Debug);
      if let Some(root) = &data_override {
        // E2Eのログを普段使いのログフォルダーへ混ぜず、テストの保存先へまとめて残す。
        log_builder = log_builder.targets([
          tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::Stdout),
          tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::Folder {
            path: data_dir::log_dir(root),
            file_name: None,
          }),
        ]);
      }
      app.handle().plugin(log_builder.build())?;
      log::set_max_level(log_level::level_for(false));
      if let Some(root) = &data_override {
        log::warn!("E2E用の保存先を使います: {}", root.display());
      }

      let log_dir = match &data_override {
        Some(root) => data_dir::log_dir(root),
        None => app.path().app_log_dir()?,
      };
      app.manage(debug_log_file::DebugLogFile::new(log_dir));

      // 閲覧専用ビルドだけが同梱するログ入りDBを、初回起動で設定フォルダーへ写す。
      // 変更理由: フロントエンドがDBを開くより前に済ませる必要があるため、窓を作る前のここで行う。
      seed_viewer_db(app, data_override.as_deref())?;

      // 投稿認証はWebViewと別のRust Clientが扱うため、データディレクトリ確定後に保存Cookieを復元する。
      let cookie_dir = match &data_override {
        Some(root) => root.clone(),
        None => app.path().app_data_dir()?,
      };
      app.manage(write_transport::WriteTransportState::new(
        write_cookies::WriteCookies::open_app_data(&cookie_dir),
      ));
      app.manage(http_transport::HttpTransportState::new()?);

      // Androidでは外部リンクでアプリ本体が置き換わらないよう、本画面の遷移先を制限する。
      #[cfg(target_os = "android")]
      {
        let main_config = app
          .config()
          .app
          .windows
          .iter()
          .find(|config| config.label == "main")
          .ok_or_else(|| tauri::Error::WindowNotFound)?;
        tauri::webview::WebviewWindowBuilder::from_config(app.handle(), main_config)?
          .on_navigation(|url| url.scheme() == "http" && url.host_str() == Some("tauri.localhost"))
          .build()?;
      }

      #[cfg(desktop)]
      {
        // Tauriの自動生成では新規ウィンドウのハンドラを登録できないため、Mainだけは
        // 設定の `create` を無効にし、同じ設定からハンドラ付きで生成する。
        let main_config = app
          .config()
          .app
          .windows
          .iter()
          .find(|config| config.label == "main")
          .ok_or_else(|| tauri::Error::WindowNotFound)?;
        let next_label = Arc::new(AtomicU64::new(0));
        WebviewWindowBuilder::from_config(app.handle(), main_config)?
          .on_new_window(new_window_handler(app.handle().clone(), next_label))
          .build()?;

        // 起動直後から背後のMainを操作できるよう、Overlayをクリック透過にする。
        if let Some(overlay) = app.get_webview_window("comment-overlay") {
          overlay.set_ignore_cursor_events(true)?;
        }
      }
      Ok(())
    })
    .run(context)?;
  Ok(())
}
