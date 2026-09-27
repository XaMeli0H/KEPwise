// Правила прямой загрузки: то, что обещает подсказка («Foto oder PDF, bis
// 15 MB»), и то, что принимает сервер, — одно правило.
import { describe, expect, it } from "vitest";
import {
  allowedStoredType,
  checkUploadFile,
  IMAGE_MAX_BYTES,
  PDF_MAX_BYTES,
  storageObjectName,
} from "./upload-rules";

const MB = 1024 * 1024;
const file = (name: string, type: string, size: number) => ({ name, type, size });

describe("checkUploadFile", () => {
  it("фото с телефона 4 МБ и PDF 6 МБ проходят — ради них и прямая загрузка", () => {
    expect(checkUploadFile(file("IMG_0001.jpg", "image/jpeg", 4 * MB), "image_or_pdf")).toBeNull();
    expect(checkUploadFile(file("vertrag.pdf", "application/pdf", 6 * MB), "image_or_pdf")).toBeNull();
  });
  it("PDF больше 15 МБ — отказ до загрузки", () => {
    expect(checkUploadFile(file("scan.pdf", "application/pdf", PDF_MAX_BYTES + 1), "image_or_pdf")).toBe(
      "file_too_large",
    );
    expect(checkUploadFile(file("scan.pdf", "application/pdf", PDF_MAX_BYTES), "image_or_pdf")).toBeNull();
  });
  it("фото сжимается в браузере, поэтому потолок исходника выше PDF", () => {
    expect(checkUploadFile(file("big.jpg", "image/jpeg", 20 * MB), "image_or_pdf")).toBeNull();
    expect(checkUploadFile(file("huge.jpg", "image/jpeg", IMAGE_MAX_BYTES + 1), "image")).toBe("file_too_large");
  });
  it("HEIC с iPhone без типа узнаётся по расширению", () => {
    expect(checkUploadFile(file("IMG_1234.HEIC", "", 3 * MB), "image")).toBeNull();
  });
  it("PDF в поле «только фото» и прочие типы — отказ", () => {
    expect(checkUploadFile(file("a.pdf", "application/pdf", MB), "image")).toBe("file_type_unsupported");
    expect(checkUploadFile(file("a.docx", "application/msword", MB), "image_or_pdf")).toBe("file_type_unsupported");
    expect(checkUploadFile(file("a.html", "text/html", 100), "image_or_pdf")).toBe("file_type_unsupported");
  });
});

describe("storageObjectName", () => {
  it("убирает небезопасные знаки и ставит .jpg сжатому фото", () => {
    expect(storageObjectName("Führerschein Rückseite.HEIC", true)).toBe("F_hrerschein_R_ckseite.jpg");
    expect(storageObjectName("vertrag.pdf", false)).toBe("vertrag.pdf");
  });
  it("не даёт имени начаться с точки и не оставляет пустое имя", () => {
    expect(storageObjectName("..pdf", false)).toBe("pdf");
    expect(storageObjectName("", false)).toBe("scan");
  });
  it("не длиннее 100 знаков, расширение сохраняется", () => {
    const name = storageObjectName(`${"a".repeat(300)}.pdf`, false);
    expect(name.length).toBe(100);
    expect(name.endsWith(".pdf")).toBe(true);
  });
});

describe("allowedStoredType", () => {
  it("в бакете принимаются только JPEG и PDF — то, что кладёт наш загрузчик", () => {
    expect(allowedStoredType("image/jpeg", "image")).toBe(true);
    expect(allowedStoredType("application/pdf", "image_or_pdf")).toBe(true);
    expect(allowedStoredType("application/pdf", "image")).toBe(false);
    expect(allowedStoredType("text/html; charset=utf-8", "image_or_pdf")).toBe(false);
    expect(allowedStoredType(null, "image_or_pdf")).toBe(false);
  });
});
