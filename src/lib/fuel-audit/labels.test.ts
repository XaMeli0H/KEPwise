import { describe, expect, it } from "vitest";
import { messages } from "@/lib/i18n/messages";
import type { FuelProduct } from "@/types/database";
import { productLabelKey, productUnitKey } from "./labels";

const PRODUCTS: FuelProduct[] = ["diesel", "petrol", "electric", "adblue", "other"];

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
