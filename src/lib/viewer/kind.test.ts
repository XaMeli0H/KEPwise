import { describe, expect, it } from "vitest";
import { pageFromHash, viewerKindOfName, viewerKindOfType } from "./kind";

describe("viewerKindOfType", () => {
  it("узнаёт pdf и картинки сайта", () => {
    expect(viewerKindOfType("application/pdf")).toBe("pdf");
    expect(viewerKindOfType("image/jpeg")).toBe("image");
    expect(viewerKindOfType("image/png")).toBe("image");
    expect(viewerKindOfType("image/webp")).toBe("image");
    expect(viewerKindOfType("image/gif")).toBe("image");
  });
  it("игнорирует параметры и регистр", () => {
    expect(viewerKindOfType("application/pdf; x=1")).toBe("pdf");
    expect(viewerKindOfType("IMAGE/PNG")).toBe("image");
  });
  it("остальное не показываем", () => {
    expect(viewerKindOfType("image/heic")).toBeNull();
    expect(viewerKindOfType("application/vnd.ms-powerpoint")).toBeNull();
    expect(viewerKindOfType(null)).toBeNull();
    expect(viewerKindOfType(undefined)).toBeNull();
    expect(viewerKindOfType("")).toBeNull();
  });
});

describe("viewerKindOfName", () => {
  it("смотрит на расширение без учёта регистра", () => {
    expect(viewerKindOfName("Scan.PDF")).toBe("pdf");
    expect(viewerKindOfName("foto.jpeg")).toBe("image");
    expect(viewerKindOfName("a.b.webp")).toBe("image");
  });
  it("неизвестное и без расширения — null", () => {
    expect(viewerKindOfName("deck.pptx")).toBeNull();
    expect(viewerKindOfName("noext")).toBeNull();
    expect(viewerKindOfName("pdf")).toBeNull();
    expect(viewerKindOfName(null)).toBeNull();
  });
});

describe("pageFromHash", () => {
  it("берёт номер из #page=N", () => {
    expect(pageFromHash("https://x/a.pdf?t=1#page=3")).toBe(3);
  });
  it("не число, ноль и дробь — null", () => {
    expect(pageFromHash("https://x/a.pdf#page=0")).toBeNull();
    expect(pageFromHash("https://x/a.pdf#page=abc")).toBeNull();
    expect(pageFromHash("https://x/a.pdf#page=1.5")).toBeNull();
    expect(pageFromHash("https://x/a.pdf#page=-2")).toBeNull();
  });
  it("без якоря — null", () => {
    expect(pageFromHash("https://x/a.pdf")).toBeNull();
  });
});
