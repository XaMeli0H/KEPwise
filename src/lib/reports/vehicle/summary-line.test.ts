import { describe, expect, it } from "vitest";
import { summaryLine } from "./summary-line";

const tr = (k: string, p?: Record<string, string | number>) => (p ? `${k}(${Object.values(p).join(",")})` : k);

describe("summaryLine", () => {
  it("PDF: разделы · период · язык · вложения · имена", () => {
    expect(summaryLine({ sections: 5, period: "all", locale: "Deutsch", attachments: "all", format: "pdf", names: false }, tr))
      .toBe("rptLineSections(5) · rptWholeHistoryShort · Deutsch · rptAttachAll · rptLineNoNames");
  });
  it("Excel: без вложений в строке", () => {
    expect(summaryLine({ sections: 2, period: "range", locale: "Русский", attachments: "none", format: "xlsx", names: true }, tr))
      .toBe("rptLineSections(2) · rptLinePeriod · Русский · rptLineNames");
  });
  it("PDF без вложений и только схемы — свои слова", () => {
    expect(summaryLine({ sections: 0, period: "all", locale: "Polski", attachments: "none", format: "pdf", names: false }, tr))
      .toContain("rptAttachNone");
    expect(summaryLine({ sections: 0, period: "all", locale: "Polski", attachments: "sketches", format: "pdf", names: false }, tr))
      .toContain("rptAttachSketches");
  });
});
