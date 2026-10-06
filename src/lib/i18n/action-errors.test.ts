import { describe, it, expect, vi, afterEach } from "vitest";
import { actionErrorKey, errorCode, reportActionError, translateActionError } from "./action-errors";

// Так ошибку server action видит браузер прод-сборки: message стёрт, digest цел.
const withDigest = (message: string, digest?: string) =>
  Object.assign(new Error(message), digest === undefined ? {} : { digest });
const MINIFIED_441 =
  "Minified React error #441; visit https://react.dev/errors/441 for the full message or use the non-minified dev environment for full errors and additional helpful warnings.";
const OMITTED =
  "An error occurred in the Server Components render. The specific message is omitted in production builds to avoid leaking sensitive details. A digest property is included on this error instance which may provide additional details about the nature of the error.";

describe("errorCode", () => {
  it("прод Next 16.3: «Minified React error #441» + код в digest → код", () => {
    expect(errorCode(withDigest(MINIFIED_441, "errTourExists:T8"))).toBe("errTourExists:T8");
    expect(errorCode(withDigest(MINIFIED_441, "subscription_read_only"))).toBe("subscription_read_only");
    expect(errorCode(withDigest(MINIFIED_441, "Forbidden"))).toBe("Forbidden");
  });

  it("старый текст «omitted in production» + код в digest → код", () => {
    expect(errorCode(withDigest(OMITTED, "errDatesConflict"))).toBe("errDatesConflict");
  });

  it("стёртый message + числовой хеш Next в digest → null (общее «Ошибка»)", () => {
    expect(errorCode(withDigest(MINIFIED_441, "2894384223"))).toBeNull();
    expect(errorCode(withDigest(OMITTED, "2894384223"))).toBeNull();
    expect(errorCode(withDigest(MINIFIED_441))).toBeNull();
  });

  it("служебные digest Next — не код словаря", () => {
    expect(errorCode(withDigest(MINIFIED_441, "NEXT_REDIRECT;replace;/fleet;307;"))).toBeNull();
    expect(errorCode(withDigest(MINIFIED_441, "NEXT_HTTP_ERROR_FALLBACK;404"))).toBeNull();
    expect(errorCode(withDigest(MINIFIED_441, "DYNAMIC_SERVER_USAGE"))).toBeNull();
  });

  it("dev: message цел — отдаём его (и для обычной ошибки с хешем в digest)", () => {
    expect(errorCode(new Error("errTourNumberEmpty"))).toBe("errTourNumberEmpty");
    expect(errorCode(withDigest("duplicate key", "2894384223"))).toBe("duplicate key");
  });

  it("не Error или пустой message → null", () => {
    expect(errorCode("errX")).toBeNull();
    expect(errorCode(null)).toBeNull();
    expect(errorCode(new Error(""))).toBeNull();
  });
});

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
