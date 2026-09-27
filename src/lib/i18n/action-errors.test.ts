import { describe, it, expect, vi, afterEach } from "vitest";
import { actionErrorKey, reportActionError, translateActionError } from "./action-errors";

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

describe("translateActionError — код с деталью (OPS M9)", () => {
  const dict = { errTourNumberTaken: "Номер тура {n} занят в этой локации", errRecordGone: "Запись удалена", error: "Ошибка" };
  it("код:деталь переводится по коду, деталь встаёт в {n}", () => {
    expect(translateActionError(dict, "errTourNumberTaken:6402")).toBe("Номер тура 6402 занят в этой локации");
  });
  it("простой код и алиас — как раньше", () => {
    expect(translateActionError(dict, "errRecordGone")).toBe("Запись удалена");
    expect(translateActionError(dict, "not_found")).toBe("Запись удалена");
  });
  it("сырой текст БД с двоеточием — неизвестен, а не перевод", () => {
    expect(translateActionError(dict, 'duplicate key value: "x"')).toBeNull();
    expect(translateActionError(dict, "boom:1")).toBeNull();
  });
});

describe("алиасы ведут на существующие ключи словаря", () => {
  it("каждая цель ACTION_ERROR_ALIASES есть во всех локалях (иначе человек увидит код)", async () => {
    const { ACTION_ERROR_ALIASES } = await import("./action-errors");
    const { messages, LOCALES } = await import("./messages");
    const missing: string[] = [];
    for (const [alias, key] of Object.entries(ACTION_ERROR_ALIASES)) {
      for (const loc of LOCALES) if (!(key in messages[loc])) missing.push(`${loc}: ${alias} → ${key}`);
    }
    expect(missing).toEqual([]);
  });
});
