import { describe, expect, it } from "vitest";
import { messages } from "@/lib/i18n/messages";
import { interpolate } from "@/lib/i18n/interpolate";
import { ATTACH_DESC_KEY, ATTACH_KEY, summaryLine, SUMMARY_LINE_KEYS } from "./summary-line";

const tr = (k: string, p?: Record<string, string | number>) => (p ? `${k}(${Object.values(p).join(",")})` : k);
const ru = (k: string, p?: Record<string, string | number>) => interpolate(messages.ru[k as keyof typeof messages.ru] ?? k, p ?? {});
const base = { sections: 3, locale: "Deutsch", attachments: "none" as const, format: "xlsx" as const, names: false };

describe("summaryLine", () => {
  it("PDF: разделы · период · язык · вложения · имена", () => {
    expect(summaryLine({ sections: 5, period: { mode: "all" }, locale: "Deutsch", attachments: "all", format: "pdf", names: false }, tr))
      .toBe("rptLineSections(5) · rptWholeHistoryShort · Deutsch · rptAttachAll · rptLineNoNames");
  });
  it("Excel: без вложений в строке", () => {
    expect(summaryLine({ sections: 2, period: { mode: "range", from: "01.03.2026", to: "30.06.2026" }, locale: "Русский", attachments: "none", format: "xlsx", names: true }, tr))
      .toBe("rptLineSections(2) · rptLineRange(01.03.2026,30.06.2026) · Русский · rptLineNames");
  });
  it("PDF без вложений и только схемы — свои слова", () => {
    const pdf = { ...base, format: "pdf" as const, period: { mode: "all" as const } };
    expect(summaryLine({ ...pdf, attachments: "none" }, tr)).toContain("rptAttachNone");
    expect(summaryLine({ ...pdf, attachments: "sketches" }, tr)).toContain("rptAttachSketches");
  });
  it("период: обе границы, только «с», только «по» — настоящими датами", () => {
    expect(summaryLine({ ...base, period: { mode: "range", from: "01.03.2026", to: "30.06.2026" } }, ru)).toContain("с 01.03.2026 по 30.06.2026");
    expect(summaryLine({ ...base, period: { mode: "range", from: "01.03.2026", to: null } }, ru)).toContain("с 01.03.2026 по …");
    expect(summaryLine({ ...base, period: { mode: "range", from: null, to: "30.06.2026" } }, ru)).toContain("с … по 30.06.2026");
  });
  it("все ключи строки и описаний вложений есть в словаре", () => {
    const keys = [...Object.values(ATTACH_KEY), ...Object.values(ATTACH_DESC_KEY), ...SUMMARY_LINE_KEYS];
    for (const key of keys) expect(messages.de, key).toHaveProperty(key);
  });
});
