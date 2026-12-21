import iconv from "iconv-lite";
import { getWriteFormData } from "packages/chlib/src/url/write";
import { useEffect, useMemo, useState } from "react";
import { createLogger } from "src/app/logger";
import { container } from "src/service-container";
import type { WriteLimits } from "src/service-container/interfaces";

const logger = createLogger("write-counter");

// 投稿フォームと同じく表現できない文字は数値文字参照に変換してバイト数を求める。
export function countWriteBytes(text: string, charset: string): number {
  const value = text.replace(/\r\n|\r|\n/g, "\r\n");
  const encoded = Array.from(value, (character) => {
    const bytes = iconv.encode(character, charset);
    return character !== "?" && bytes.every((byte) => byte === 0x3f)
      ? `&#${character.codePointAt(0)};`
      : character;
  }).join("");
  return iconv.encode(encoded, charset).length;
}

function remaining(used: number, limit: number | null, unit: string): string {
  if (limit == null) return `${used}${unit}（上限未取得）`;
  const difference = limit - used;
  return `${used}/${limit}${unit}（${difference >= 0 ? "残り" : "超過"}${Math.abs(difference)}${unit}）`;
}

export function WriteCounter({ threadUrl, message }: { threadUrl: string; message: string }) {
  const [limits, setLimits] = useState<WriteLimits | null>(null);
  useEffect(() => {
    if (!threadUrl) return;
    let cancelled = false;
    setLimits(null);
    Promise.resolve()
      .then(() => container.boardResponseLimit.getWriteLimits?.(threadUrl) ?? null)
      .then((result) => {
        if (!cancelled) setLimits(result);
      })
      .catch((error: unknown) => logger.error("投稿上限の取得に失敗しました", error));
    return () => {
      cancelled = true;
    };
  }, [threadUrl]);

  const values = useMemo(() => {
    const form = getWriteFormData(threadUrl, { name: "", mail: "", message: "" });
    const charset = form?.charset;
    const lines = message ? message.split(/\r\n|\r|\n/) : [];
    const lineUnit = limits?.lineUnit ?? "characters";
    const longest = lines.reduce(
      (maximum, line) =>
        Math.max(
          maximum,
          lineUnit === "bytes" && charset ? countWriteBytes(line, charset) : line.length,
        ),
      0,
    );
    return {
      bytes: charset ? countWriteBytes(message, charset) : null,
      lines: lines.length,
      longest,
      lineUnit,
    };
  }, [threadUrl, message, limits]);

  return (
    <div className="write-panel__counter" aria-live="polite">
      <div>
        本文：{message.length}文字
        {values.bytes === null
          ? "（上限未取得）"
          : `・${remaining(values.bytes, limits?.messageBytes ?? null, "バイト")}`}
      </div>
      <div>行数：{remaining(values.lines, limits?.lines ?? null, "行")}</div>
      <div>
        1行（最長）：
        {remaining(
          values.longest,
          limits?.lineLength ?? null,
          values.lineUnit === "bytes" ? "バイト" : "文字",
        )}
      </div>
    </div>
  );
}
