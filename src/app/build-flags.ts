/**
 * ビルドごとに決まる機能の切り替え。値は vite.config.ts がビルド時に注入する。
 * テストなど注入のない環境では、無効（通常ビルド）として扱う。
 */

/** 閲覧専用ビルドか。ログを同梱し、書き込みや通信による取得を使わない。 */
export const isViewerBuild: boolean =
  typeof __CHLENS_VIEWER_BUILD__ !== "undefined" && __CHLENS_VIEWER_BUILD__;

/** 閲覧専用ビルドが開くSQLiteのファイル名。Rust側の同梱DBのコピー先と揃える。 */
export const VIEWER_DB_FILE_NAME = "chlens-viewer.db";
