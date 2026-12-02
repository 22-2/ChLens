/**
 * 閲覧専用ビルドが同梱するDBの追加テーブル。
 * ビルド時にDBを作るスクリプトが作成し、閲覧専用の板一覧が読む。通常ビルドでは使わない。
 */

/** ログがある板の一覧。板一覧とスレ一覧の入口になる。 */
export const VIEWER_BOARDS_DDL = `
  CREATE TABLE IF NOT EXISTS viewer_boards (
    board_url TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    category TEXT NOT NULL,
    thread_count INTEGER NOT NULL,
    last_updated INTEGER NOT NULL
  )
`;

export interface ViewerBoardRow {
  board_url: string;
  title: string;
  category: string;
  thread_count: number;
  last_updated: number;
}

/**
 * ログ一覧と板のスレ一覧を、本文を読まずに引くための被覆インデックス。
 *
 * 変更理由: cache テーブルは本文（parsed_json）の後ろに title や board_url などの列が並ぶため、
 * それらを読むだけで本文が置かれたオーバーフローページまで辿ってしまう。23,000件・1.3GBのDBでは、
 * 一覧を1ページ読むのに1秒以上かかり、閲覧履歴の検索は一覧を読み切るまで数十秒かかっていた。
 * 一覧が使う列をすべて含めたインデックスなら、テーブルの行に触れずに答えられる（件数に依らずミリ秒）。
 * 列の並びは tauriCacheRepository.listLogs と tauriViewerRepository.listBoardThreads が選ぶ列に揃える。
 */
export const VIEWER_INDEX_DDL: readonly string[] = [
  "CREATE INDEX IF NOT EXISTS idx_viewer_log_list ON cache(kind, last_updated DESC, url, title, thread_url, board_url, board_title, res_length, dat_size)",
  "CREATE INDEX IF NOT EXISTS idx_viewer_board_threads ON cache(kind, board_url, last_updated DESC, url, title, res_length)",
];

/**
 * 本文検索用の、ログごとの正規化済みの全文。
 *
 * 変更理由: 閲覧履歴の本文検索は全ログの本文を1件ずつ読んで判定するため、2万件規模では
 * 数分かかる。検索と同じ正規化（全角半角・大小文字・かな）を済ませた全文を持っておけば、
 * SQLiteの部分一致で「語を含むログ」だけを先に絞れる。絞った後の判定は従来どおり行うので、
 * 結果は変わらない（絞りは取りこぼさない側にだけ使う）。
 */
export const VIEWER_LOG_TEXT_DDL = `
  CREATE TABLE IF NOT EXISTS viewer_log_text (
    url TEXT PRIMARY KEY,
    body TEXT NOT NULL
  )
`;
