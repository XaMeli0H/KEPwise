import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LOCALES, messages } from "@/lib/i18n/messages";
import type { FuelProduct, FuelTransactionResolution } from "@/types/database";
import { STATEMENT_ROW_ERROR_CODES, productLabelKey, productUnitKey, resolutionLabelKey, statementRowErrorKey } from "./labels";

const PRODUCTS: FuelProduct[] = ["diesel", "petrol", "electric", "adblue", "other"];
const RESOLUTIONS: FuelTransactionResolution[] = ["resolved", "no_card", "no_holder", "no_vehicle", "override"];

describe("productLabelKey", () => {
  it("returns a key that exists in the de dictionary for every product", () => {
    const known = new Set(Object.keys(messages.de));
    for (const p of PRODUCTS) {
      const key = productLabelKey(p);
      expect(known.has(key), `${p} -> ${key} missing from messages.de`).toBe(true);
    }
  });

  it("reuses the existing product-name keys shared with fuel cards", () => {
    expect(productLabelKey("diesel")).toBe("fuelDiesel");
    expect(productLabelKey("petrol")).toBe("fuelPetrol");
    expect(productLabelKey("electric")).toBe("fuelElectric");
    expect(productLabelKey("adblue")).toBe("fuelAdblue");
  });
});

describe("productUnitKey", () => {
  it("returns a key that exists in the de dictionary for every product", () => {
    const known = new Set(Object.keys(messages.de));
    for (const p of PRODUCTS) {
      const key = productUnitKey(p);
      expect(known.has(key), `${p} -> ${key} missing from messages.de`).toBe(true);
    }
  });

  it("uses the kWh unit for electric and the liter unit for everything else", () => {
    expect(productUnitKey("electric")).toBe("fuelKwh");
    for (const p of ["diesel", "petrol", "adblue", "other"] as FuelProduct[]) {
      expect(productUnitKey(p)).toBe("fuelLitersUnit");
    }
  });
});

describe("resolutionLabelKey", () => {
  it("переводит каждую причину без привязки во всех шести локалях", () => {
    for (const r of RESOLUTIONS.filter((x) => x !== "resolved")) {
      const key = resolutionLabelKey(r);
      expect(key, `${r} остался без ключа`).toBeTruthy();
      for (const locale of LOCALES) {
        expect(messages[locale][key!], `${r} -> ${key} отсутствует в ${locale}`).toBeTruthy();
      }
    }
  });

  it("у привязанной строки чипа нет — иначе «всё хорошо» шумит на каждой строке", () => {
    expect(resolutionLabelKey("resolved")).toBeNull();
  });
});

describe("statementRowErrorKey", () => {
  it("translates every code in all six locales — человек читает причину, не код", () => {
    for (const code of STATEMENT_ROW_ERROR_CODES) {
      const key = statementRowErrorKey(code);
      for (const locale of LOCALES) {
        expect(messages[locale][key], `${code} -> ${key} отсутствует в ${locale}`).toBeTruthy();
      }
    }
  });

  it("falls back to the generic error instead of showing snake_case", () => {
    expect(statementRowErrorKey("something_new")).toBe("error");
  });

  /**
   * Сторож против тихого отказа: новый код ошибки строки в адаптере или плане импорта
   * без перевода показал бы человеку «bad_kennzeichen». Литералы берём из источников.
   */
  it("covers every row-error code the parser and the import plan can emit", () => {
    const dir = join(import.meta.dirname);
    // Вся папка providers, а не один hoyer.ts: следующий адаптер (DKV, Shell) со своим
    // кодом ошибки иначе прошёл бы мимо сторожа и показал человеку «bad_kennzeichen».
    const providers = readdirSync(join(dir, "providers"))
      .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
      .map((f) => readFileSync(join(dir, "providers", f), "utf8"));
    const sources = [...providers, readFileSync(join(dir, "import-plan.ts"), "utf8")].join("\n");
    const emitted = [...sources.matchAll(/message:\s*"([a-z_]+)"/g)].map((m) => m[1]);
    expect(emitted.length, "литералы message: не найдены — сторож охраняет пустоту").toBeGreaterThan(0);
    const untranslated = [...new Set(emitted)].filter((c) => !STATEMENT_ROW_ERROR_CODES.includes(c));
    expect(
      untranslated,
      `эти коды ошибок строк некому перевести — добавь их в ROW_ERROR_KEY (src/lib/fuel-audit/labels.ts) и ключ в messages.ts:\n${untranslated.join("\n")}`,
    ).toEqual([]);
  });
});
