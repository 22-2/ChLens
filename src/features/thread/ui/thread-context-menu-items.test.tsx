import {
  createThreadBookmarkMenuItem,
  createThreadContextMenuItems,
  createThreadCopyMenuItem,
} from "src/features/thread/ui/thread-context-menu-items";
import type { CommandRequest } from "src/view/browser/commands/command-runtime";
import { describe, expect, it, vi } from "vite-plus/test";

const target = {
  title: "テストスレッド",
  url: "https://example.com/test/read.cgi/software/123/",
};

describe("thread-context-menu-items", () => {
  it("コピーのサブメニューを指定順で生成し、対象付きコマンドを発行する", () => {
    const runCommand = vi.fn<(request: CommandRequest) => void>();
    const item = createThreadCopyMenuItem(target, runCommand);

    expect(item.label).toBe("コピー");
    expect(item.submenu?.map((child) => child.label)).toEqual([
      "スレタイ",
      "URL",
      "スレタイ＆URL",
      "Markdownリンク",
    ]);

    for (const child of item.submenu ?? []) {
      child.onSelect?.();
    }

    expect(runCommand.mock.calls.map(([request]) => request)).toEqual(
      ["title", "url", "title-url", "markdown"].map((format) => ({
        id: "target.copy",
        args: { target: { ...target, kind: "thread" }, format },
      })),
    );
  });

  it("ブックマーク項目は表示時の状態をsetコマンドへ変換する", () => {
    const runCommand = vi.fn<(request: CommandRequest) => void>();
    const item = createThreadBookmarkMenuItem({
      target,
      isBookmarked: false,
      runCommand,
    });

    item.onSelect?.();

    expect(runCommand).toHaveBeenCalledWith({
      id: "target.bookmark.set",
      args: {
        target: { ...target, kind: "thread" },
        bookmarked: true,
      },
    });
  });

  it("一覧メニューにスレログと閲覧履歴の一括削除操作を追加する", () => {
    const onDeleteThreadRecords = vi.fn();
    const items = createThreadContextMenuItems({
      target,
      isBookmarked: false,
      onRegisterTitleNg: vi.fn(),
      runCommand: vi.fn(),
      onDeleteThreadRecords,
    });
    const deleteRecordsItem = items.find((item) => item.id === "delete-thread-records");

    expect(deleteRecordsItem?.label).toBe("スレログと閲覧履歴を削除");
    // 取り消せない操作なので、ほかの操作から離して最下部に置く。
    expect(items.map((item) => item.id)).toEqual([
      "ng-title",
      "bookmark",
      "copy",
      "thread-records-separator",
      "delete-thread-records",
    ]);
    deleteRecordsItem?.onSelect?.();
    expect(onDeleteThreadRecords).toHaveBeenCalledOnce();
  });
});
