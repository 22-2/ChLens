import { matchesSearchQuery } from "src/view/browser/utils/search-normalize";

export type HistorySearchNode =
  | { kind: "term"; field: "title" | "content"; text: string }
  | { kind: "not"; operand: HistorySearchNode }
  | { kind: "and" | "or"; operands: HistorySearchNode[] };

type Token = { type: "term"; text: string } | { type: "space" | "or" | "not" | "open" | "close" };

/** Everythingと同じくORをANDより先に評価し、入力途中の式も検索できる形にする。 */
export function parseHistorySearchQuery(query: string): HistorySearchNode | null {
  const tokens: Token[] = [];
  let depth = 0;
  for (let index = 0; index < query.length;) {
    const char = query[index];
    if (/\s/u.test(char)) {
      while (index < query.length && /\s/u.test(query[index])) index++;
      tokens.push({ type: "space" });
      continue;
    }
    if (char === "|" || char === "!" || char === "<" || (char === ">" && depth > 0)) {
      if (char === "<") depth++;
      if (char === ">") depth--;
      tokens.push({
        type: char === "|" ? "or" : char === "!" ? "not" : char === "<" ? "open" : "close",
      });
      index++;
      continue;
    }
    let text = "";
    let quoted = false;
    while (index < query.length) {
      const current = query[index];
      if (current === '"') {
        quoted = !quoted;
        index++;
        continue;
      }
      if (!quoted && (/\s/u.test(current) || current === "|" || (current === ">" && depth > 0)))
        break;
      text += current;
      index++;
    }
    if (text) tokens.push({ type: "term", text });
  }

  let position = 0;
  const spaces = () => {
    while (tokens[position]?.type === "space") position++;
  };
  const combine = (kind: "and" | "or", operands: HistorySearchNode[]): HistorySearchNode | null =>
    operands.length > 1 ? { kind, operands } : (operands[0] ?? null);
  const unary = (): HistorySearchNode | null => {
    const token = tokens[position];
    if (!token) return null;
    if (token.type === "not") {
      position++;
      const operand = unary();
      return operand ? { kind: "not", operand } : null;
    }
    if (token.type === "open") {
      position++;
      const operand = and(true);
      if (tokens[position]?.type === "close") position++;
      return operand;
    }
    if (token.type !== "term") return null;
    position++;
    const content = /^content:(.*)$/is.exec(token.text);
    if (content) return content[1] ? { kind: "term", field: "content", text: content[1] } : null;
    return { kind: "term", field: "title", text: token.text };
  };
  const or = (): HistorySearchNode | null => {
    const operands: HistorySearchNode[] = [];
    const first = unary();
    if (first) operands.push(first);
    while (true) {
      const previous = position;
      spaces();
      if (tokens[position]?.type !== "or") {
        position = previous;
        break;
      }
      position++;
      spaces();
      const next = unary();
      if (next) operands.push(next);
    }
    return combine("or", operands);
  };
  const and = (inGroup: boolean): HistorySearchNode | null => {
    const operands: HistorySearchNode[] = [];
    while (position < tokens.length) {
      spaces();
      if (position >= tokens.length || (inGroup && tokens[position]?.type === "close")) break;
      const previous = position;
      const node = or();
      if (node) operands.push(node);
      if (position === previous) position++;
    }
    return combine("and", operands);
  };
  return and(false);
}

export function historyContentTerms(node: HistorySearchNode | null): string[] {
  if (!node) return [];
  if (node.kind === "term") return node.field === "content" ? [node.text] : [];
  if (node.kind === "not") return historyContentTerms(node.operand);
  return [...new Set(node.operands.flatMap(historyContentTerms))];
}

/** 除外条件に使った語だけでは、一致レスのプレビューを表示しない。 */
export function historyPositiveContentTerms(
  node: HistorySearchNode | null,
  negated = false,
): string[] {
  if (!node) return [];
  if (node.kind === "term") return !negated && node.field === "content" ? [node.text] : [];
  if (node.kind === "not") return historyPositiveContentTerms(node.operand, !negated);
  return [
    ...new Set(node.operands.flatMap((operand) => historyPositiveContentTerms(operand, negated))),
  ];
}

/** 本文未保存の条件は不明とし、否定しても「含まない」と断定しない。 */
export function matchesHistorySearch(
  node: HistorySearchNode | null,
  title: string,
  boardTitle: string,
  contentMatches: ReadonlySet<string> | null,
): boolean {
  const evaluate = (part: HistorySearchNode): boolean | null => {
    if (part.kind === "term") {
      if (part.field === "content") return contentMatches?.has(part.text) ?? null;
      return [title, boardTitle].some((value) => matchesSearchQuery(value, part.text));
    }
    if (part.kind === "not") {
      const value = evaluate(part.operand);
      return value === null ? null : !value;
    }
    const values = part.operands.map(evaluate);
    if (part.kind === "and")
      return values.includes(false) ? false : values.includes(null) ? null : true;
    return values.includes(true) ? true : values.includes(null) ? null : false;
  };
  return node === null || evaluate(node) === true;
}
