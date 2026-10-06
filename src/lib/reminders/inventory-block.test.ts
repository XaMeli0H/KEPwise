import { describe, expect, it } from "vitest";
import { inventoryReminders } from "./inventory-block";
import { reminderDetail, reminderTitle } from "./detail";

const open = (id: string, startedAt: string) => ({ id, title: "Jahresinventur", started_at: startedAt });
const base = { openCounts: [], belowMin: [], today: "2026-10-20", canWrite: true };

describe("напоминание «пересчёт открыт дольше 7 дней»", () => {
  it("открыт 8 дней — жёлтая строка с ключом inventory-open-<id>", () => {
    const [r] = inventoryReminders({ ...base, openCounts: [open("c1", "2026-10-12T09:00:00Z")] });
    expect(r.key).toBe("inventory-open-c1");
    expect(r.category).toBe("inventory");
    expect(r.severity).toBe("yellow");
    expect(r.actionRequired).toBe(true);
    expect(r.href).toBe("/inventory/counts/c1");
  });

  it("открыт ровно 7 дней — строки нет", () => {
    expect(inventoryReminders({ ...base, openCounts: [open("c1", "2026-10-13T09:00:00Z")] })).toEqual([]);
  });

  it("день старта считается в поясе фирмы, а не по UTC", () => {
    // 12.10 23:30 UTC = 13.10 01:30 по Берлину → 7 дней к 20.10, строки ещё нет.
    expect(
      inventoryReminders({ ...base, timezone: "Europe/Berlin", openCounts: [open("c1", "2026-10-12T23:30:00Z")] }),
    ).toEqual([]);
    // Без пояса (UTC) тот же момент — 12.10, то есть 8 дней.
    expect(inventoryReminders({ ...base, timezone: "UTC", openCounts: [open("c1", "2026-10-12T23:30:00Z")] })).toHaveLength(1);
  });

  it("подпись называет число дней и блокировку прихода/расхода", () => {
    const [r] = inventoryReminders({ ...base, openCounts: [open("c1", "2026-10-10T09:00:00Z")] });
    expect(reminderTitle(r, "de")).toContain("Jahresinventur");
    expect(reminderTitle(r, "de")).toContain("10");
    expect(r.detailKey).toBe("remInvCountOpenDetail");
  });

  it("подписка только для чтения — «после оплаты», без призыва к действию", () => {
    const [r] = inventoryReminders({ ...base, canWrite: false, openCounts: [open("c1", "2026-10-10T09:00:00Z")] });
    expect(r.detailKey).toBe("remInvCountOpenPaid");
    expect(r.actionRequired).toBe(false);
    expect(reminderDetail(r, "de")).not.toBe("");
  });
});

describe("напоминание «меньше минимума»", () => {
  const loc = { locationId: "o1", locationLabel: "Depot Süd", items: ["Papier A4", "Handschuhe"], locked: false };

  it("одна строка на локацию, перечень внутри", () => {
    const rows = inventoryReminders({ ...base, belowMin: [loc, { ...loc, locationId: "o2", locationLabel: "Zentrale" }] });
    expect(rows.map((r) => r.key)).toEqual(["inventory-min-o1", "inventory-min-o2"]);
    expect(rows[0].severity).toBe("yellow");
    expect(rows[0].href).toBe("/inventory?low=1");
    expect(reminderTitle(rows[0], "de")).toContain("Depot Süd");
    expect(reminderDetail(rows[0], "de")).toContain("Papier A4, Handschuhe");
  });

  it("нет вещей под минимумом — строки нет", () => {
    expect(inventoryReminders({ ...base, belowMin: [{ ...loc, items: [] }] })).toEqual([]);
  });

  it("длинный перечень обрезается «и ещё N»", () => {
    const items = Array.from({ length: 9 }, (_, i) => `Artikel ${i + 1}`);
    const [r] = inventoryReminders({ ...base, belowMin: [{ ...loc, items }] });
    const text = reminderDetail(r, "de");
    expect(text).toContain("Artikel 6");
    expect(text).not.toContain("Artikel 7");
    expect(text).toContain("3");
  });

  it("вещи держит пересчёт — строка говорит про блокировку прихода", () => {
    const [free] = inventoryReminders({ ...base, belowMin: [loc] });
    const [locked] = inventoryReminders({ ...base, belowMin: [{ ...loc, locked: true }] });
    expect(free.detailKey).toBe("remInvBelowMinDetail");
    expect(locked.detailKey).toBe("remInvBelowMinLocked");
  });

  it("подписка только для чтения — «после оплаты», без призыва к действию", () => {
    const [r] = inventoryReminders({ ...base, canWrite: false, belowMin: [{ ...loc, locked: true }] });
    expect(r.detailKey).toBe("remInvBelowMinPaid");
    expect(r.actionRequired).toBe(false);
  });

  it("без названия локации заголовок не оканчивается двоеточием", () => {
    const [r] = inventoryReminders({ ...base, belowMin: [{ ...loc, locationLabel: "" }] });
    expect(reminderTitle(r, "de").trim().endsWith(":")).toBe(false);
  });
});
