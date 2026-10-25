import { describe, expect, it } from "vitest";
import { employeePhotoHref, photoVersion } from "./photo-href";

describe("employeePhotoHref", () => {
  it("адрес на сайте с версией-именем файла; новое фото — новый адрес", () => {
    const a = employeePhotoHref("e1", "org/employees/e1/1700000000000-abcd1234-photo.jpg");
    const b = employeePhotoHref("e1", "org/employees/e1/1700000005000-ef567890-photo.jpg");
    expect(a).toBe("/employees/e1/photo?v=1700000000000-abcd1234-photo.jpg");
    expect(a).not.toBe(b);
  });
  it("тот же путь — тот же адрес при каждом вызове (ради кэша браузера)", () => {
    const p = "org/employees/e1/x-photo.jpg";
    expect(employeePhotoHref("e1", p)).toBe(employeePhotoHref("e1", p));
  });
  it("версия — последний сегмент пути", () => {
    expect(photoVersion("a/b/c.jpg")).toBe("c.jpg");
    expect(photoVersion("")).toBe("");
  });
});
