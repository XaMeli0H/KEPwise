import { describe, it, expect } from "vitest";
import { trimHistory, historyForMode, MAX_HISTORY } from "./history";
import type { ChatMessage } from "./chat-types";

const msg = (i: number): ChatMessage => ({
  role: i % 2 ? "assistant" : "user",
  content: `m${i}`,
});

describe("trimHistory", () => {
  it("короткая история проходит как есть", () => {
    const h = [msg(0), msg(1)];
    expect(trimHistory(h)).toEqual(h);
  });

  it("длинная режется до MAX_HISTORY, хвост сохраняется, срез начинается с user", () => {
    const h = Array.from({ length: 51 }, (_, i) => msg(i));
    const out = trimHistory(h);
    expect(out.length).toBeLessThanOrEqual(MAX_HISTORY);
    expect(out[out.length - 1]).toEqual(h[50]);
    expect(out[0].role).toBe("user"); // Anthropic требует начинать с user
  });

  it("пустая история — пустой результат", () => {
    expect(trimHistory([])).toEqual([]);
  });
});

describe("historyForMode", () => {
  it("guide оставляет только реплики человека и их порядок", () => {
    const h = [msg(0), msg(1), msg(2), msg(3), msg(4)];
    expect(historyForMode("guide", h)).toEqual([msg(0), msg(2), msg(4)]);
  });

  it("full возвращает историю без изменений", () => {
    const h = [msg(0), msg(1), msg(2)];
    expect(historyForMode("full", h)).toEqual(h);
  });

  it("пустая история остаётся пустой в обоих режимах", () => {
    expect(historyForMode("guide", [])).toEqual([]);
    expect(historyForMode("full", [])).toEqual([]);
  });
});
