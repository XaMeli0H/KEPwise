// Приложение Unfallbericht после раздела 15 (185): снимки, отметка «Фото нет»
// с причиной или ничего. Ярлык отметки — немецкий всегда (бланк немецкий),
// причина — как её записал человек.
import { describe, expect, it } from "vitest";
import { noPhotosText, photoAnnex } from "./document";

describe("приложение Unfallbericht", () => {
  it("снимки есть — печатаются снимки", () => {
    expect(photoAnnex({ photos: [{ jpeg: Buffer.from([1]), caption: "" }], photosOmitted: 0, noPhotosReason: null })).toBe("photos");
    expect(photoAnnex({ photos: [], photosOmitted: 3, noPhotosReason: "x" })).toBe("photos");
  });

  it("снимков нет, отметка есть — «Keine Fotos: <Grund>»", () => {
    expect(photoAnnex({ photos: [], photosOmitted: 0, noPhotosReason: "Unfallgegner geflüchtet" })).toBe("no_photos");
    expect(noPhotosText("Unfallgegner geflüchtet")).toBe("Keine Fotos: Unfallgegner geflüchtet");
  });

  it("ни снимков, ни отметки — страницы приложения нет", () => {
    expect(photoAnnex({ photos: [], photosOmitted: 0, noPhotosReason: null })).toBeNull();
  });
});
