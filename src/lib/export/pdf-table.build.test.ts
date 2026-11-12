// @vitest-environment node
import { describe, expect, it } from "vitest";
import { buildSheetsPdf } from "./pdf-table";

describe("buildSheetsPdf — длинный лист", () => {
  it("700 строк нарезаются на куски, получается валидный многостраничный PDF", async () => {
    const rows = Array.from({ length: 700 }, (_, i) => [`B-DT ${i}`, "Berlin-Spandau", "2026-09-16", i]);
    const buf = await buildSheetsPdf({
      title: "Test",
      company: "Firma",
      when: "12.11.2026",
      sheets: [{ sheetName: "S", headers: ["Kennzeichen", "Ort", "Datum", "Nr"], rows }],
      pageLabel: (p, t) => `Seite ${p} von ${t}`,
    });
    const text = buf.toString("latin1");
    expect(text.startsWith("%PDF-")).toBe(true);
    const pages = Number(/\/Type \/Pages[\s\S]*?\/Count (\d+)/.exec(text)?.[1] ?? 0);
    expect(pages).toBeGreaterThan(1);
  }, 20000);
});
