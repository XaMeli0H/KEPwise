import { describe, expect, it } from "vitest";
import { unfallberichtFileName } from "./file-name";

describe("unfallberichtFileName", () => {
  it("дата и время момента сборки", () => {
    expect(unfallberichtFileName("2026-09-20T14:32:07")).toBe("unfallbericht-2026-09-20-143207.pdf");
  });

  it("два вызова в одну минуту дают РАЗНЫЕ имена", () => {
    const a = unfallberichtFileName("2026-09-20T14:32:07");
    const b = unfallberichtFileName("2026-09-20T14:32:41");
    expect(a).not.toBe(b);
  });

  it("пробел вместо T (формат sv-SE) читается так же", () => {
    expect(unfallberichtFileName("2026-09-20 09:05:00")).toBe("unfallbericht-2026-09-20-090500.pdf");
  });

  it("в имени только a-z0-9.- — оно уходит в ключ Storage и в ссылку", () => {
    for (const moment of [
      "2026-09-20T14:32:07",
      "2026-09-20T14:32:07+02:00",
      "20.09.2026, 14:32",
      "Straße/../?#",
      "",
    ]) {
      expect(unfallberichtFileName(moment)).toMatch(/^[a-z0-9.-]+$/);
      expect(unfallberichtFileName(moment).endsWith(".pdf")).toBe(true);
    }
  });

  it("битая метка не роняет сборку — имя всё равно есть", () => {
    expect(unfallberichtFileName("")).toBe("unfallbericht-0.pdf");
  });
});
