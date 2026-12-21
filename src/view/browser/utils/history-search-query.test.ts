import {
  historyContentTerms,
  matchesHistorySearch,
  parseHistorySearchQuery,
} from "src/view/browser/utils/history-search-query";
import { describe, expect, it } from "vite-plus/test";

describe("閲覧履歴の検索構文", () => {
  it("ORをANDより先に評価し、山かっこで評価順を変える", () => {
    const defaultOrder = parseHistorySearchQuery("猫 犬|鳥");
    const grouped = parseHistorySearchQuery("<猫 犬>|鳥");
    expect(matchesHistorySearch(defaultOrder, "猫と鳥", "", null)).toBe(true);
    expect(matchesHistorySearch(defaultOrder, "鳥", "", null)).toBe(false);
    expect(matchesHistorySearch(grouped, "鳥", "", null)).toBe(true);
  });

  it("引用した空白と演算子を検索語として扱う", () => {
    const query = parseHistorySearchQuery('content:"猫 | 犬"');
    expect(historyContentTerms(query)).toEqual(["猫 | 犬"]);
    expect(matchesHistorySearch(query, "", "", new Set(["猫 | 犬"]))).toBe(true);
  });

  it("別々のレスで見つかった本文条件も同じスレのANDとして扱う", () => {
    const query = parseHistorySearchQuery("ゲーム content:猫 content:犬");
    expect(matchesHistorySearch(query, "ゲーム", "", new Set(["猫", "犬"]))).toBe(true);
    expect(matchesHistorySearch(query, "ゲーム", "", new Set(["猫"]))).toBe(false);
  });

  it("本文のない履歴は否定しても本文がないことを断定しない", () => {
    expect(matchesHistorySearch(parseHistorySearchQuery("!content:猫"), "", "", null)).toBe(false);
    expect(matchesHistorySearch(parseHistorySearchQuery("猫|content:犬"), "猫", "", null)).toBe(
      true,
    );
    expect(matchesHistorySearch(parseHistorySearchQuery("!content:猫"), "", "", new Set())).toBe(
      true,
    );
  });

  it("入力途中の構文も完成済みの条件で検索する", () => {
    expect(matchesHistorySearch(parseHistorySearchQuery("猫 |"), "猫", "", null)).toBe(true);
    expect(
      matchesHistorySearch(parseHistorySearchQuery('content:"猫 犬'), "", "", new Set(["猫 犬"])),
    ).toBe(true);
    expect(parseHistorySearchQuery("content:")).toBeNull();
  });
});
