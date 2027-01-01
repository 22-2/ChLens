import { Ban, Bookmark, BookmarkX, Clipboard, Trash2 } from "lucide-react";
import {
  COMMAND_REQUEST_IDS,
  type CommandRequest,
  type CommandTarget,
} from "src/view/browser/commands/command-runtime";
import type { ContextMenuItem } from "src/view/browser/ui/ContextMenu";

export interface ThreadMenuTarget {
  title: string;
  url: string;
}

export interface ThreadContextMenuOptions {
  target: ThreadMenuTarget;
  isBookmarked: boolean;
  onRegisterTitleNg: () => void;
  runCommand: (request: CommandRequest) => void;
  onDeleteThreadRecords?: () => void;
}

function toThreadCommandTarget(target: ThreadMenuTarget): CommandTarget {
  return { ...target, kind: "thread" };
}

/** コピー形式とサブメニューでの名前。親項目が「コピー」なので、名前には対象だけを書く。 */
const THREAD_COPY_FORMATS = [
  { id: "copy-title", label: "スレタイ", format: "title" },
  { id: "copy-url", label: "URL", format: "url" },
  { id: "copy-title-url", label: "スレタイ＆URL", format: "title-url" },
  { id: "copy-markdown", label: "Markdownリンク", format: "markdown" },
] as const;

/**
 * スレッド関連メニューのコピー項目を、1つのサブメニューとして生成する。
 *
 * 変更理由: スレッドタブ・スレ一覧・次スレ検索で項目を個別に定義すると、
 * 並び順やラベル、コピー形式がずれるため、1つの定義から生成する。
 * 形式ごとに行を並べるとメニューの大半をコピーが占めるため、サブメニューへまとめる。
 */
export function createThreadCopyMenuItem(
  target: ThreadMenuTarget,
  runCommand: (request: CommandRequest) => void,
): ContextMenuItem {
  const commandTarget = toThreadCommandTarget(target);
  return {
    id: "copy",
    label: "コピー",
    icon: <Clipboard size={14} />,
    submenu: THREAD_COPY_FORMATS.map(({ id, label, format }) => ({
      id,
      label,
      onSelect: () =>
        runCommand({
          id: COMMAND_REQUEST_IDS.TARGET_COPY,
          args: { target: commandTarget, format },
        }),
    })),
  };
}

/**
 * スレ一覧の行メニューで共通するNG・ブックマーク・コピー項目を生成する。
 *
 * 変更理由: スレ一覧と次スレ検索が同じ操作を別々に組み立てると、項目の順序や
 * ブックマーク更新時の失敗処理がずれるため、共有の操作境界へ集約する。
 */
export function createThreadContextMenuItems({
  target,
  isBookmarked,
  onRegisterTitleNg,
  runCommand,
  onDeleteThreadRecords,
}: ThreadContextMenuOptions): ContextMenuItem[] {
  const recordActions: ContextMenuItem[] = [];
  if (onDeleteThreadRecords) {
    recordActions.push({ id: "thread-records-separator", separator: true });
    recordActions.push({
      id: "delete-thread-records",
      label: "スレログと閲覧履歴を削除",
      icon: <Trash2 size={14} />,
      danger: true,
      onSelect: onDeleteThreadRecords,
    });
  }

  return [
    {
      id: "ng-title",
      label: "スレタイをNG登録",
      icon: <Ban size={14} />,
      onSelect: onRegisterTitleNg,
    },
    createThreadBookmarkMenuItem({ target, isBookmarked, runCommand }),
    createThreadCopyMenuItem(target, runCommand),
    // 取り消せない削除は、ほかの操作と押し間違えないよう最下部へ離す。
    ...recordActions,
  ];
}

export function createThreadBookmarkMenuItem({
  target,
  isBookmarked,
  runCommand,
}: Pick<ThreadContextMenuOptions, "target" | "isBookmarked" | "runCommand">): ContextMenuItem {
  const commandTarget = toThreadCommandTarget(target);
  return {
    id: "bookmark",
    label: isBookmarked ? "ブックマークを削除" : "ブックマークに追加",
    icon: isBookmarked ? <BookmarkX size={14} /> : <Bookmark size={14} />,
    onSelect: () => {
      runCommand({
        id: COMMAND_REQUEST_IDS.TARGET_BOOKMARK_SET,
        args: {
          target: commandTarget,
          bookmarked: !isBookmarked,
        },
      });
    },
  };
}
