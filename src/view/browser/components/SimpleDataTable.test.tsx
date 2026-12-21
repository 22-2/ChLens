import "@testing-library/jest-dom/vitest";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { container } from "src/service-container/index";
import { type ColumnDef, SimpleDataTable } from "src/view/browser/components/SimpleDataTable";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

interface TestRow {
  id: string;
  title: string;
  boardTitle: string;
  resCount: number;
}

function createMemoryStorage(): Storage {
  const items = new Map<string, string>();

  return {
    get length() {
      return items.size;
    },
    clear() {
      items.clear();
    },
    getItem(key: string) {
      return items.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(items.keys())[index] ?? null;
    },
    removeItem(key: string) {
      items.delete(key);
    },
    setItem(key: string, value: string) {
      items.set(key, value);
    },
  };
}

describe("SimpleDataTable", () => {
  const storageKey = "test_simple_data_table_columns_visibility";
  const rows: TestRow[] = [
    {
      id: "row-1",
      title: "スレ1",
      boardTitle: "板A",
      resCount: 12,
    },
  ];
  const columns: ColumnDef<TestRow>[] = [
    {
      key: "title",
      header: "タイトル",
      cellClassName: "title-cell",
      sortable: true,
      cell: (row) => row.title,
    },
    {
      key: "boardTitle",
      header: "板",
      cellClassName: "board-cell",
      sortable: true,
      cell: (row) => row.boardTitle,
    },
    {
      key: "resCount",
      header: "レス",
      cellClassName: "count-cell",
      sortable: true,
      cell: (row) => row.resCount,
    },
  ];

  beforeEach(() => {
    const localStorageMock = createMemoryStorage();
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: localStorageMock,
    });
    localStorage.removeItem(storageKey);
    container.config = {
      get: () => "on",
      set: vi.fn(),
      getAll: () => ({}),
      ready: (callback: () => void) => callback(),
    };
    container.message = {
      send: vi.fn(),
      on: vi.fn(),
      off: vi.fn(),
    };
  });

  afterEach(() => {
    cleanup();
    localStorage.removeItem(storageKey);
  });

  it("ヘッダの右クリックで列を非表示にでき、タイトル列は固定される", () => {
    render(
      <SimpleDataTable
        columns={columns}
        rows={rows}
        getRowKey={(row) => row.id}
        columnVisibilityStorageKey={storageKey}
        columnVisibilityLockedKeys={["title"]}
      />,
    );

    const boardHeader = screen.getByRole("columnheader", { name: "板" });
    fireEvent.contextMenu(boardHeader);

    fireEvent.click(screen.getByRole("button", { name: "板を非表示にする" }));

    expect(screen.queryByRole("columnheader", { name: "板" })).toBeNull();
    expect(screen.getByRole("columnheader", { name: "タイトル" })).toBeInTheDocument();
    expect(screen.getByText("スレ1")).toBeInTheDocument();
    expect(screen.queryByText("板A")).toBeNull();

    fireEvent.contextMenu(screen.getByRole("columnheader", { name: "タイトル" }));
    expect(screen.getByRole("button", { name: "タイトルは非表示にできません" })).toBeDisabled();
  });

  it("折りたたみdividerの行をクリックするまで表示しない", () => {
    render(
      <SimpleDataTable
        columns={columns}
        rows={rows}
        getRowKey={(row) => row.id}
        sections={[
          {
            key: "muted",
            label: "NGしたスレ（1）",
            rows,
            collapsible: true,
            defaultCollapsed: true,
          },
        ]}
      />,
    );

    const divider = screen.getByRole("button", { name: /NGしたスレ（1）/ });
    expect(divider).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("スレ1")).toBeNull();

    fireEvent.click(divider);
    expect(divider).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("スレ1")).toBeInTheDocument();
  });

  describe("行数が多いとき", () => {
    const manyRows: TestRow[] = Array.from({ length: 2000 }, (_, index) => ({
      id: `row-${index}`,
      title: `大量のスレ${index}`,
      boardTitle: "板A",
      resCount: index,
    }));

    it("見えている範囲の行だけを描画し、残りは空きの行で埋める", () => {
      // jsdom は寸法を持たないため、スクロール領域の高さを与えて見える範囲を決められるようにする。
      const offsetHeight = vi
        .spyOn(HTMLElement.prototype, "offsetHeight", "get")
        .mockReturnValue(400);
      const offsetWidth = vi
        .spyOn(HTMLElement.prototype, "offsetWidth", "get")
        .mockReturnValue(800);
      const { container: view } = render(
        // 表を縦にスクロールする親があるときだけ、その親を基準に範囲を決める。
        <div style={{ overflowY: "auto", height: "400px" }}>
          <SimpleDataTable columns={columns} rows={manyRows} getRowKey={(row) => row.id} />
        </div>,
      );

      const renderedRows = view.querySelectorAll("tr.simple-data-table__row");
      expect(renderedRows.length).toBeGreaterThan(0);
      expect(renderedRows.length).toBeLessThan(100);
      expect(screen.getByText("大量のスレ0")).toBeInTheDocument();
      expect(screen.queryByText("大量のスレ1999")).toBeNull();
      // 描画していない行の高さは、下の空きの行が受け持つ。
      expect(view.querySelector("tr.simple-data-table__spacer")).not.toBeNull();
      offsetHeight.mockRestore();
      offsetWidth.mockRestore();
    });

    it("行数が少なければ従来どおり全行を描画する", () => {
      const { container: view } = render(
        <div style={{ overflowY: "auto", height: "400px" }}>
          <SimpleDataTable
            columns={columns}
            rows={manyRows.slice(0, 50)}
            getRowKey={(row) => row.id}
          />
        </div>,
      );

      expect(view.querySelectorAll("tr.simple-data-table__row")).toHaveLength(50);
      expect(view.querySelector("tr.simple-data-table__spacer")).toBeNull();
    });
  });
});
