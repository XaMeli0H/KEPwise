import { describe, expect, it } from "vitest";
import { messages } from "@/lib/i18n/messages";
import { INSURANCE_KINDS } from "@/lib/insurance/kinds";
import { FAULT_KEY, HANDOVER_REASON_KEY, VEHICLE_DOC_KEY, VEHICLE_STATUS_KEY, insuranceKindKey } from "./labels";

describe("подписи досье — существующие ключи", () => {
  it("каждый ключ есть в словаре", () => {
    const keys = [
      ...Object.values(VEHICLE_STATUS_KEY),
      ...Object.values(VEHICLE_DOC_KEY),
      ...Object.values(HANDOVER_REASON_KEY),
      ...Object.values(FAULT_KEY),
    ];
    const missing = keys.filter((k) => !(k in messages.de));
    expect(missing).toEqual([]);
  });

  // insuranceKindKey — динамическая функция, её результат не ловит keys-exist.test.ts
  // (там сверяются только литералы t(locale, "..."), а не значения из справочника).
  it("insuranceKindKey — ключ для каждого вида страховки и для фолбэка есть в словаре", () => {
    const keys = [...INSURANCE_KINDS.map((k) => insuranceKindKey(k.kind)), insuranceKindKey("unknown_kind")];
    const missing = keys.filter((k) => !(k in messages.de));
    expect(missing).toEqual([]);
  });
});
