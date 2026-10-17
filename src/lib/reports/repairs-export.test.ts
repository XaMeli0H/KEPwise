import { describe, expect, it } from "vitest";
import { isOpenRepair, repairExportHeaders, repairExportRows } from "./repairs-export";
import type { RepairListItem } from "@/lib/maintenance/query";

const base = {
  id: "r", organization_id: "o", company_id: "c", vehicle_id: "v", occurred_on: "2026-10-01",
  kind: "repair", cause: "breakdown", status: "done", description: "Bremse\nvorn", is_external: false,
  service_name: "", under_warranty: false, labor_cost: 100, invoice_number: "", odometer: 1000,
  comment: "", work_warranty_until: null, started_at: null, finished_at: "2026-10-02T10:00:00Z",
  finished_odometer: 1010, cancelled_at: null, cancel_reason: "", vehicle_status_before: null,
  odometer_entry_id: null, counter_before: null, recorded_by: "u", recorded_at: "2026-10-01T08:00:00Z",
  updated_at: "", plateNumber: "B-1", make: "", model: "", year: null, locationLabel: "Depot Nord",
  partsCost: 50.5, liveParts: 1, total: 150.5, unknownPriceParts: 0, authorName: "",
} as unknown as RepairListItem;

describe("выгрузка ремонтов фирмы", () => {
  it("заголовков столько же, сколько значений в строке", () => {
    expect(repairExportRows([base], "de", "Europe/Berlin")[0]).toHaveLength(repairExportHeaders("de").length);
  });

  it("завершённый ремонт: этап, даты, пробеги, суммы", () => {
    const row = repairExportRows([base], "de", "Europe/Berlin")[0];
    expect(row).toContain("Abgeschlossen");
    expect(row).toContain("Depot Nord");
    expect(row).toContain("2026-10-02");
    expect(row).toContain(1010);
    expect(row.slice(-5, -1)).toEqual([100, 50.5, 150.5, 0]);
    // Перевод строки в описании не ломает таблицу.
    expect(row.join("|")).not.toMatch(/\n/);
  });

  it("отменённый ремонт виден с причиной, но в суммах нулевой", () => {
    const row = repairExportRows(
      [{ ...base, status: "cancelled", cancel_reason: "Doppelt erfasst", cancelled_at: "2026-10-03T09:00:00Z", finished_at: null } as RepairListItem],
      "de",
      "Europe/Berlin",
    )[0];
    expect(row).toContain("Storniert");
    expect(row).toContain("Doppelt erfasst");
    expect(row).toContain("2026-10-03");
    expect(row.slice(-5, -1)).toEqual([0, 0, 0, 0]);
  });

  it("запчасти без цены — отдельной колонкой рядом с итогом: сумма строки занижена", () => {
    const headers = repairExportHeaders("ru");
    const at = headers.indexOf("Запчастей без цены");
    expect(at).toBe(headers.indexOf("Итого") + 1);
    const row = repairExportRows([{ ...base, unknownPriceParts: 2 } as RepairListItem], "ru", null)[0];
    expect(row[at]).toBe(2);
  });

  it("записанная работа помечена видом и с 264 несёт свою причину", () => {
    const row = repairExportRows([{ ...base, kind: "recorded", cause: "maintenance" } as RepairListItem], "de", null)[0];
    expect(row[3]).toBe("Erfasste Arbeit");
    expect(row[4]).toBe("Wartung");
  });

  it("незакрытый — новый или в работе; отменённый и завершённый нет", () => {
    expect(isOpenRepair({ status: "new" })).toBe(true);
    expect(isOpenRepair({ status: "in_progress" })).toBe(true);
    expect(isOpenRepair({ status: "cancelled" })).toBe(false);
    expect(isOpenRepair({ status: "done" })).toBe(false);
  });
});
