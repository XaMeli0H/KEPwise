// Подписи enum-значений Warenschaden строятся шаблоном (`uhbFile_${x}`), и keys-exist их
// не видит: пропущенный ключ показал бы человеку «uhbFile_rve» вместо текста.
import { describe, expect, it } from "vitest";
import { LOCALES } from "@/lib/i18n/locales";
import { driverSourceLabel, faultLabel, fileKindLabel, kindLabel, statusLabel } from "./labels";
import { WARENSCHADEN_FAULTS, WARENSCHADEN_FILE_KINDS, WARENSCHADEN_KINDS, WARENSCHADEN_STATUSES } from "./status";
import type { WarenschadenDriverSource } from "@/types/database";

const SOURCES: WarenschadenDriverSource[] = ["complaint", "plan", "manual"];

describe("подписи Warenschaden", () => {
  it("у каждого значения есть текст во всех языках", () => {
    for (const l of LOCALES) {
      for (const x of WARENSCHADEN_STATUSES) expect(statusLabel(x, l)).not.toBe(`uhbStatus_${x}`);
      for (const x of WARENSCHADEN_KINDS) expect(kindLabel(x, l)).not.toBe(`uhbKind_${x}`);
      for (const x of WARENSCHADEN_FAULTS) expect(faultLabel(x, l)).not.toBe(`uhbFault_${x}`);
      for (const x of WARENSCHADEN_FILE_KINDS) expect(fileKindLabel(x, l)).not.toBe(`uhbFile_${x}`);
      for (const x of SOURCES) expect(driverSourceLabel(x, l)).not.toBe(`uhbDrvsrc_${x}`);
    }
  });
});
