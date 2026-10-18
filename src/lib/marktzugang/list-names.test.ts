import { describe, expect, it } from "vitest";
import { tFormat } from "@/lib/i18n/messages";
import { listShortNames } from "./trackers";

describe("listShortNames", () => {
  it("имена списков в письме о просроченной бумаге: одно место имён", () => {
    const lists = listShortNames("BNETZA,AUFTRAGGEBER");
    expect(lists).toBe("BNetzA, Auftraggeber");
    expect(listShortNames("PQKEP")).toBe("PQ-KEP");
    expect(listShortNames("")).toBe("");
    expect(tFormat("de", "maMailDocExpired", { doc: "X", date: "01.01.2026", lists })).toContain("BNetzA, Auftraggeber");
  });
});
