import { describe, expect, it } from "vitest";
import {
  chatAttachmentKind,
  chatFolder,
  chatObjectName,
  checkChatFile,
  formatBytes,
  isOwnChatPath,
  looksLikeJpeg,
  storedTypeMatches,
} from "./attachments";

const C = "11111111-1111-1111-1111-111111111111";
const U = "22222222-2222-2222-2222-222222222222";

describe("вид вложения", () => {
  it("фото телефона (в т.ч. HEIC) — фото, PDF и прочее — файл", () => {
    expect(chatAttachmentKind({ name: "IMG_1.HEIC", type: "", size: 1 })).toBe("image");
    expect(chatAttachmentKind({ name: "a.jpg", type: "image/jpeg", size: 1 })).toBe("image");
    expect(chatAttachmentKind({ name: "a.pdf", type: "application/pdf", size: 1 })).toBe("file");
    expect(chatAttachmentKind({ name: "a.xlsx", type: "", size: 1 })).toBe("file");
  });
  it("SVG — файл, не картинка: в нём бывают скрипты", () => {
    expect(chatAttachmentKind({ name: "x.svg", type: "image/svg+xml", size: 1 })).toBe("file");
  });
  it("файл до 15 МБ, фото до 40 МБ исходника (сожмётся)", () => {
    expect(checkChatFile({ name: "a.zip", type: "", size: 15 * 1024 * 1024 })).toBeNull();
    expect(checkChatFile({ name: "a.zip", type: "", size: 15 * 1024 * 1024 + 1 })).toBe("file_too_large");
    expect(checkChatFile({ name: "a.jpg", type: "image/jpeg", size: 30 * 1024 * 1024 })).toBeNull();
    expect(checkChatFile({ name: "a.zip", type: "", size: 0 })).toBe("file_too_large");
  });
});

describe("путь и тип в бакете", () => {
  it("своя папка компании и человека, один сегмент", () => {
    expect(chatFolder(C, U)).toBe(`${C}/${U}/`);
    expect(isOwnChatPath(`${C}/${U}/x.jpg`, C, U)).toBe(true);
    expect(isOwnChatPath(`${C}/${U}/a/x.jpg`, C, U)).toBe(false);
    expect(isOwnChatPath(`${C}/other/x.jpg`, C, U)).toBe(false);
    expect(isOwnChatPath(42, C, U)).toBe(false);
  });
  it("имя объекта безопасное, у фото — .jpg", () => {
    expect(chatObjectName("Фото 1.HEIC", "image", "r1")).toBe("r1-_____1.jpg");
    expect(chatObjectName("Счёт.pdf", "file", "r2")).toBe("r2-____.pdf");
  });
  it("фото — только JPEG, прочее — только octet-stream", () => {
    expect(storedTypeMatches("image/jpeg", "image")).toBe(true);
    expect(storedTypeMatches("text/html", "file")).toBe(false);
    expect(storedTypeMatches("application/octet-stream", "file")).toBe(true);
    expect(storedTypeMatches("application/octet-stream", "image")).toBe(false);
  });
  it("JPEG по первым байтам", () => {
    expect(looksLikeJpeg(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe(true);
    expect(looksLikeJpeg(new Uint8Array([0x3c, 0x68, 0x74]))).toBe(false);
  });
  it("размер подписью", () => {
    expect(formatBytes(2.5 * 1024 * 1024, "de")).toBe("2,5 MB");
    expect(formatBytes(300, "en")).toBe("1 KB");
    expect(formatBytes(0)).toBe("");
  });
});
