// Сторож: каждый отказ базы «Инвентаря» объясняется человеку своей причиной.
//
// Функции 224 и стражи 223 отказывают кодом (`raise exception 'item_has_history'`).
// Если `explainDbError` кода не знает, человек видит «не сохранилось» и пробует
// то же самое ещё раз. Сторож читает коды прямо из миграций: новый код в базе
// без перевода роняет тест.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { explainDbError } from "@/lib/actions/explain-error";
import { translateActionError } from "@/lib/i18n/action-errors";
import { LOCALES, messages } from "@/lib/i18n/messages";
import { ITEM_INPUT_ERROR_KEYS, itemInputErrorKey } from "./error-keys";

const MIGRATIONS = [
  "supabase/migrations/20261006100000_223_inventory.sql",
  "supabase/migrations/20261006110000_224_inventory_functions.sql",
];

/** Коды, которых через действия не достичь (сейчас таких нет — переведены все). */
const UNREACHABLE = new Set<string>();

function raisedCodes(): string[] {
  const codes = new Set<string>();
  for (const file of MIGRATIONS) {
    for (const m of readFileSync(file, "utf8").matchAll(/raise exception '([a-z_]+)'/g)) codes.add(m[1]);
  }
  return [...codes].sort();
}

describe("отказы базы «Инвентаря» переведены", () => {
  it("сторож видит коды в миграциях", () => {
    expect(raisedCodes()).toContain("item_has_history");
    expect(raisedCodes().length).toBeGreaterThan(40);
  });

  it("каждый код даёт свою причину, а не «не сохранилось»", () => {
    const missing = raisedCodes()
      .filter((c) => !UNREACHABLE.has(c))
      .filter((c) => explainDbError({ code: "P0001", message: c }) === "errSaveFailed");
    expect(missing, `Добавь в RAISED (src/lib/actions/explain-error.ts):\n${missing.join("\n")}`).toEqual([]);
  });

  it("ключи причин есть во всех шести языках", () => {
    const keys = new Set([
      ...raisedCodes().map((c) => explainDbError({ code: "P0001", message: c })),
      ...Object.values(ITEM_INPUT_ERROR_KEYS),
      "invErrItemInCount",
      "invErrTargetInCount",
      "invErrPlaceInUse",
    ]);
    const absent: string[] = [];
    for (const locale of LOCALES) {
      for (const key of keys) if (!messages[locale][key]) absent.push(`${locale}: ${key}`);
    }
    expect(absent).toEqual([]);
  });

  it("гонка одного номера (23505 по индексу) — «номер занят», а не «запись уже есть»", () => {
    expect(
      explainDbError({
        code: "23505",
        message: 'duplicate key value violates unique constraint "inventory_items_company_number_key"',
      }),
    ).toBe("invErrNumberTakenHere");
  });

  it("форма штучной вещи (23514) — про штучную, а не про даты", () => {
    expect(
      explainDbError({
        code: "23514",
        message: 'new row for relation "inventory_items" violates check constraint "inventory_items_piece_shape"',
      }),
    ).toBe("invErrPieceQuantity");
  });

  it("повтор названия места — своя причина", () => {
    expect(
      explainDbError({
        code: "23505",
        message: 'duplicate key value violates unique constraint "inventory_places_name_key"',
      }),
    ).toBe("invErrPlaceNameTaken");
  });

  it("название пересчёта встаёт в текст Inventursperre", () => {
    const text = translateActionError(messages.de, "invErrItemInCount:Inventur 2026");
    expect(text).toContain("„Inventur 2026“");
  });
});

describe("коды проверки входа", () => {
  it("незнакомый код — «значение не подходит», а не сам код", () => {
    expect(itemInputErrorKey("whatever")).toBe("errValueUnsupported");
    expect(itemInputErrorKey("quantity_invalid")).toBe("invErrQuantityInvalid");
  });
});
