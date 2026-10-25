import { describe, expect, it } from "vitest";
import { formatAiUsageLog } from "./usage-log";

describe("formatAiUsageLog", () => {
  it("выводит все поля одной greppable-строкой", () => {
    expect(
      formatAiUsageLog({
        feature: "chat",
        model: "claude-haiku-4-5",
        inputTokens: 40299,
        outputTokens: 436,
        cacheReadTokens: 120000,
        cacheCreationTokens: 31000,
      }),
    ).toBe(
      "[ai-usage] feature=chat model=claude-haiku-4-5 in=40299 out=436 cache_read=120000 cache_write=31000 lookups=0",
    );
  });

  it("кэш-поля по умолчанию нули", () => {
    expect(
      formatAiUsageLog({
        feature: "import",
        model: "claude-opus-4-6",
        inputTokens: 12345,
        outputTokens: 2000,
      }),
    ).toBe(
      "[ai-usage] feature=import model=claude-opus-4-6 in=12345 out=2000 cache_read=0 cache_write=0 lookups=0",
    );
  });

  it("строка учёта несёт число поисков по справочнику", () => {
    expect(formatAiUsageLog({ feature: "chat", model: "m", inputTokens: 1, outputTokens: 2, lookups: 3 })).toContain(" lookups=3");
    expect(formatAiUsageLog({ feature: "chat", model: "m", inputTokens: 1, outputTokens: 2 })).toContain(" lookups=0");
  });
});
