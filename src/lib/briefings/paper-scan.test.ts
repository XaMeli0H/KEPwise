import { describe, expect, it } from "vitest";
import { parsePaperScanDataUrl } from "./paper-scan";

const png1x1 =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

describe("parsePaperScanDataUrl", () => {
  it("принимает PNG", () => {
    const r = parsePaperScanDataUrl(png1x1);
    expect(r?.ext).toBe("png");
    expect(r?.contentType).toBe("image/png");
    expect(r?.buf.length).toBeGreaterThan(0);
  });

  it("принимает JPEG", () => {
    const jpegBase64 = Buffer.from("не настоящий jpeg, но валидный base64").toString("base64");
    const r = parsePaperScanDataUrl(`data:image/jpeg;base64,${jpegBase64}`);
    expect(r?.ext).toBe("jpg");
    expect(r?.contentType).toBe("image/jpeg");
  });

  it("отклоняет неподдерживаемый формат (PDF)", () => {
    expect(parsePaperScanDataUrl("data:application/pdf;base64,JVBERi0xLjQK")).toBeNull();
  });

  it("отклоняет пустое тело", () => {
    expect(parsePaperScanDataUrl("data:image/png;base64,")).toBeNull();
  });

  it("отклоняет мусор после base64 (та же защита, что у подписи)", () => {
    expect(parsePaperScanDataUrl('data:image/png;base64,KGgo=" onerror="alert(1)')).toBeNull();
  });

  it("отклоняет не-строку", () => {
    expect(parsePaperScanDataUrl(undefined as unknown as string)).toBeNull();
    expect(parsePaperScanDataUrl(null as unknown as string)).toBeNull();
  });

  it("отклоняет слишком большой файл", () => {
    const huge = "A".repeat(11 * 1024 * 1024);
    expect(parsePaperScanDataUrl(`data:image/png;base64,${huge}`)).toBeNull();
  });
});
