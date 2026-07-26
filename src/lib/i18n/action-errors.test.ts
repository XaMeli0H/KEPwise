import { describe, it, expect, vi, afterEach } from "vitest";
import { actionErrorKey, reportActionError } from "./action-errors";

describe("actionErrorKey", () => {
  it("известный ключ пропускает как есть", () => {
    expect(actionErrorKey("emailExists")).toBe("emailExists");
    expect(actionErrorKey("alreadyLinked")).toBe("alreadyLinked");
  });

  it("сырую ошибку БД маскирует generic-ключом", () => {
    expect(
      actionErrorKey('duplicate key value violates unique constraint "org_members_uniq"'),
    ).toBe("error");
  });

  it("пустое значение → error", () => {
    expect(actionErrorKey(undefined)).toBe("error");
    expect(actionErrorKey("")).toBe("error");
  });
});

describe("reportActionError", () => {
  afterEach(() => vi.restoreAllMocks());

  it("неизвестный текст пишет в консоль и маскирует", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(reportActionError("boom from postgres")).toBe("error");
    expect(spy).toHaveBeenCalledOnce();
  });

  it("известный ключ в консоль не пишет", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(reportActionError("notFound")).toBe("notFound");
    expect(spy).not.toHaveBeenCalled();
  });
});
