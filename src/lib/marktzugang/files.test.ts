import { describe, expect, it } from "vitest";
import { displayFileName, downloadUrl } from "./files";

describe("downloadUrl", () => {
  it("добавляет download к подписанной ссылке с query", () => {
    expect(downloadUrl("https://x.co/f?token=abc", "Führungszeugnis.pdf")).toBe(
      "https://x.co/f?token=abc&download=F%C3%BChrungszeugnis.pdf",
    );
  });
  it("ставит первый разделитель, если query нет", () => {
    expect(downloadUrl("https://x.co/f", "a.pdf")).toBe("https://x.co/f?download=a.pdf");
  });
  it("пустое имя заменяет запасным", () => {
    expect(downloadUrl("https://x.co/f", "")).toBe("https://x.co/f?download=dokument");
  });
});

describe("displayFileName", () => {
  it("предпочитает сохранённое имя", () => {
    expect(displayFileName("Справка.pdf", "org/pq/id-Spravka.pdf", "id")).toBe("Справка.pdf");
  });
  it("для старых записей снимает префикс doc_id из пути", () => {
    expect(displayFileName("", "org/pq/abc123-scan.pdf", "abc123")).toBe("scan.pdf");
  });
  it("если префикса нет — отдаёт хвост пути как есть", () => {
    expect(displayFileName("", "org/pq/scan.pdf", "abc123")).toBe("scan.pdf");
  });
  it("без файла — пустая строка", () => {
    expect(displayFileName("", null, "abc123")).toBe("");
  });
});
