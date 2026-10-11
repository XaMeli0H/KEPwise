// Статус из файла импорта при открытом ремонте: предупреждение по строке, а не молчание и не отказ.
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { t } from "@/lib/i18n/messages";
import { importedStatusWarning } from "./status-check";

const db = (result: { data: unknown; error: unknown }) =>
  ({
    from: () => {
      const b: Record<string, unknown> = {};
      b.select = () => b;
      b.eq = () => b;
      b.maybeSingle = async () => result;
      return b;
    },
  }) as unknown as SupabaseClient;

const base = { orgId: "o", vehicleId: "v", label: "KW 1", locale: "ru" as const };

describe("importedStatusWarning", () => {
  it("база оставила другой статус (ремонт): строка-предупреждение с номером машины", async () => {
    const w = await importedStatusWarning(db({ data: { status: "out_of_service" }, error: null }), { ...base, requested: "at_base" });
    expect(w).toBe(`KW 1: ${t("ru", "repairStatusHeldImport")}`);
  });
  it("статус принят — предупреждения нет", async () => {
    expect(await importedStatusWarning(db({ data: { status: "at_base" }, error: null }), { ...base, requested: "at_base" })).toBeNull();
  });
  it("в файле статуса не было — база не читается и предупреждения нет", async () => {
    expect(await importedStatusWarning(db({ data: null, error: { message: "x" } }), { ...base, requested: undefined })).toBeNull();
  });
  it("не прочитали — «не удалось проверить статус», а не тишина", async () => {
    const w = await importedStatusWarning(db({ data: null, error: { message: "boom" } }), { ...base, requested: "at_base" });
    expect(w).toBe(`KW 1: ${t("ru", "importStatusCheckFailed")}`);
  });
});
