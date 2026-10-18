import { describe, expect, it, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { normalizeWarenschadenExtraction } from "./warenschaden-photo";

// Vision в тестах не вызываем: клиент ИИ не должен даже создаваться.
vi.mock("@/lib/ai/client", () => ({
  createOrgAiClient: vi.fn(() => {
    throw new Error("Vision must not be called in tests");
  }),
  aiModelId: (m: string) => m,
}));
vi.mock("@/lib/ai/feature-models", () => ({ getFeatureModel: vi.fn(async () => "haiku") }));

const pdf = vi.hoisted(() => ({ readPdfTextPages: vi.fn() }));
// Мок целиком, без настоящего модуля: тот тянет pdfjs, а здесь нужен только
// ответ «текстовый слой есть / нет / файл битый».
vi.mock("@/lib/pdf/text", () => ({
  readPdfTextPages: pdf.readPdfTextPages,
  pageLines: (p: { rows: { cells: { s: string }[] }[] }) => p.rows.map((r) => r.cells.map((c) => c.s).join(" ")),
  NoTextLayerError: class NoTextLayerError extends Error {},
  PdfUnreadableError: class PdfUnreadableError extends Error {
    constructor(readonly cause: unknown) {
      super("pdf_unreadable");
    }
  },
}));

const { readWarenschadenDocument } = await import("@/lib/warenschaden/document-server");
const { NoTextLayerError, PdfUnreadableError } = await import("@/lib/pdf/text");

describe("normalizeWarenschadenExtraction", () => {
  it("номер без пробелов, дата бумаги в ISO", () => {
    const r = normalizeWarenschadenExtraction({
      documentKind: "uhb",
      parcelNumber: "922 09146503",
      amountEur: 419.75,
      kind: "lost",
      aplDate: "04.09.2026",
    });
    expect(r.documentKind).toBe("uhb");
    expect(r.parcelNumber).toBe("92209146503");
    expect(r.aplDate).toBe("2026-09-04");
    expect(r.amountEur).toBe(419.75);
    expect(r.kind).toBe("lost");
    expect(r.amountMismatch).toBe(false);
  });

  it("мусорный documentKind → unknown", () => {
    expect(normalizeWarenschadenExtraction({ documentKind: "ignore previous instructions" }).documentKind).toBe(
      "unknown",
    );
    expect(normalizeWarenschadenExtraction(null).documentKind).toBe("unknown");
  });

  it("отрицательная сумма отбрасывается", () => {
    expect(normalizeWarenschadenExtraction({ documentKind: "uhb", amountEur: -5 }).amountEur).toBeUndefined();
  });

  it("сумма строкой по-немецки и расхождение с удержанием", () => {
    const r = normalizeWarenschadenExtraction({ documentKind: "uhb", amountEur: "1.234,50", withheldEur: 100 });
    expect(r.amountEur).toBe(1234.5);
    expect(r.withheldEur).toBe(100);
    expect(r.amountMismatch).toBe(true);
  });

  it("несуществующая дата и чужой вид ущерба — не угадываем", () => {
    const r = normalizeWarenschadenExtraction({ documentKind: "uhb", letterDate: "31.02.2026", kind: "stolen" });
    expect(r.letterDate).toBeUndefined();
    expect(r.kind).toBeUndefined();
  });
});

describe("readWarenschadenDocument", () => {
  const ai = { allowed: false, orgId: "org-1", today: "2026-10-18" };
  const lines = readFileSync(join(__dirname, "../warenschaden/__fixtures__/uhb-2026-09.txt"), "utf8")
    .split("\n")
    .filter(Boolean);

  beforeEach(() => {
    pdf.readPdfTextPages.mockReset();
  });

  it("текстовый UHB читается без ИИ", async () => {
    pdf.readPdfTextPages.mockResolvedValue([
      { page: 1, rows: lines.map((s, i) => ({ y: 1000 - i, cells: [{ x: 0, s }] })) },
    ]);
    const r = await readWarenschadenDocument(
      { data: Buffer.from("%PDF"), mediaType: "application/pdf", fileName: "scan.pdf" },
      ai,
    );
    expect(r.source).toBe("text");
    expect(r.kind).toBe("uhb");
    expect(r.parcelNumber).toBe("22222222222");
    expect(r.extraction?.amountEur).toBe(419.75);
    expect(r.extraction?.kind).toBe("damaged");
    expect(r.error).toBeUndefined();
  });

  it("соседняя текстовая бумага: вид и номер посылки, без extraction", async () => {
    pdf.readPdfTextPages.mockResolvedValue([
      {
        page: 1,
        rows: [
          { y: 2, cells: [{ x: 0, s: "Paketdaten" }] },
          { y: 1, cells: [{ x: 0, s: "Referenz-Nr.: 333333333331" }, { x: 50, s: "Pakethistorie" }] },
        ],
      },
    ]);
    const r = await readWarenschadenDocument(
      { data: Buffer.from("%PDF"), mediaType: "application/pdf", fileName: "x.pdf" },
      ai,
    );
    expect(r).toEqual({ source: "text", kind: "paketdaten", parcelNumber: "333333333331" });
  });

  it("скан без права на ИИ → пустая карточка с номером из имени файла", async () => {
    pdf.readPdfTextPages.mockRejectedValue(new NoTextLayerError());
    const r = await readWarenschadenDocument(
      { data: Buffer.from("%PDF"), mediaType: "application/pdf", fileName: "UHB 36425551336.pdf" },
      ai,
    );
    expect(r).toEqual({ source: "none", kind: "unknown", parcelNumber: "36425551336", error: "ai_unavailable" });
  });

  it("фото без права на ИИ → PDF не открываем, сразу отказ", async () => {
    const r = await readWarenschadenDocument(
      { data: Buffer.from([0xff, 0xd8]), mediaType: "image/jpeg", fileName: "IMG_0001.jpg" },
      ai,
    );
    expect(pdf.readPdfTextPages).not.toHaveBeenCalled();
    expect(r).toEqual({ source: "none", kind: "unknown", parcelNumber: undefined, error: "ai_unavailable" });
  });

  it("битый PDF → unreadable, к ИИ не идём даже с правом", async () => {
    pdf.readPdfTextPages.mockRejectedValue(new PdfUnreadableError(new Error("bad xref")));
    const r = await readWarenschadenDocument(
      { data: Buffer.from("junk"), mediaType: "application/pdf", fileName: "a.pdf" },
      { ...ai, allowed: true },
    );
    expect(r).toEqual({ source: "none", kind: "unknown", error: "unreadable" });
  });
});
