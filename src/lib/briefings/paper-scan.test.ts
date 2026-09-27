import { describe, expect, it } from "vitest";
import { PAPER_SHEET_MAX_BYTES, isSheetScanPath, parsePaperScanDataUrl, sniffPaperScan } from "./paper-scan";

const png1x1 =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

function dataUrl(mime: string, magic: number[], tailLength = 100): string {
  const body = Buffer.concat([Buffer.from(magic), Buffer.alloc(tailLength, 0x20)]);
  return `data:${mime};base64,${body.toString("base64")}`;
}

describe("parsePaperScanDataUrl", () => {
  it("принимает настоящий PNG", () => {
    const r = parsePaperScanDataUrl(png1x1);
    expect(r).toMatchObject({ ok: true, ext: "png", contentType: "image/png" });
  });

  it("принимает JPEG с верными magic bytes (FF D8 FF)", () => {
    const r = parsePaperScanDataUrl(dataUrl("image/jpeg", [0xff, 0xd8, 0xff, 0xe0]));
    expect(r).toMatchObject({ ok: true, ext: "jpg", contentType: "image/jpeg" });
  });

  it("принимает PDF с верными magic bytes (%PDF)", () => {
    const r = parsePaperScanDataUrl(dataUrl("application/pdf", [0x25, 0x50, 0x44, 0x46]));
    expect(r).toMatchObject({ ok: true, ext: "pdf", contentType: "application/pdf" });
  });

  it("отклоняет содержимое, не совпадающее с заявленным MIME (PNG-заголовок под .jpg)", () => {
    // Ровно та защита, ради которой magic bytes: заголовок HTTP говорит jpeg,
    // байты внутри — PNG. Task 6 не должен получить на вход не то, что думает.
    const r = parsePaperScanDataUrl(dataUrl("image/jpeg", [0x89, 0x50, 0x4e, 0x47]));
    expect(r).toEqual({ ok: false, code: "invalid" });
  });

  it("отклоняет неподдерживаемый формат (GIF)", () => {
    expect(parsePaperScanDataUrl("data:image/gif;base64,R0lGODlh")).toEqual({ ok: false, code: "invalid" });
  });

  it("отклоняет пустое тело", () => {
    expect(parsePaperScanDataUrl("data:image/png;base64,")).toEqual({ ok: false, code: "invalid" });
  });

  it("отклоняет мусор после base64 (та же защита, что у подписи)", () => {
    expect(parsePaperScanDataUrl('data:image/png;base64,KGgo=" onerror="alert(1)')).toEqual({
      ok: false,
      code: "invalid",
    });
  });

  it("отклоняет не-строку", () => {
    expect(parsePaperScanDataUrl(undefined as unknown as string)).toEqual({ ok: false, code: "invalid" });
    expect(parsePaperScanDataUrl(null as unknown as string)).toEqual({ ok: false, code: "invalid" });
  });

  it("файл больше 2 МБ — свой код too_large, не общий invalid", () => {
    const huge = dataUrl("image/png", [0x89, 0x50, 0x4e, 0x47], 3 * 1024 * 1024);
    expect(parsePaperScanDataUrl(huge)).toEqual({ ok: false, code: "too_large" });
  });

  it("файл ровно на границе (2 МБ) проходит", () => {
    const atCap = dataUrl("image/png", [0x89, 0x50, 0x4e, 0x47], 2 * 1024 * 1024 - 4);
    const r = parsePaperScanDataUrl(atCap);
    expect(r.ok).toBe(true);
  });
});

describe("sniffPaperScan / isSheetScanPath", () => {
  it("узнаёт PDF, JPEG и PNG по первым байтам, остальное — нет", () => {
    expect(sniffPaperScan(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]))?.contentType).toBe("application/pdf");
    expect(sniffPaperScan(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))?.contentType).toBe("image/jpeg");
    expect(sniffPaperScan(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d]))?.contentType).toBe("image/png");
    // «scan.pdf», внутри которого zip/exe — не скан.
    expect(sniffPaperScan(new Uint8Array([0x50, 0x4b, 0x03, 0x04]))).toBeNull();
    expect(sniffPaperScan(new Uint8Array([0x4d, 0x5a]))).toBeNull();
    expect(sniffPaperScan(new Uint8Array([]))).toBeNull();
  });

  it("лист на всю ведомость отличается от скана на одного и подписи пальцем", () => {
    expect(isSheetScanPath("org/briefing/b1/sheet/1727-ab12cd34-scan.pdf")).toBe(true);
    expect(isSheetScanPath("org/briefing/b1/paper-p1.pdf")).toBe(false);
    expect(isSheetScanPath("org/briefing/b1/p1-1727.png")).toBe(false);
    expect(isSheetScanPath("org/briefing/b1/sheet/../x.pdf")).toBe(false);
    expect(isSheetScanPath(null)).toBe(false);
  });

  it("потолок листа — 15 МБ, а не 2 МБ тела server action", () => {
    expect(PAPER_SHEET_MAX_BYTES).toBe(15 * 1024 * 1024);
  });
});
