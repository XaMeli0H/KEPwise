import { describe, expect, it } from "vitest";
import { countIsStale, inventoryReminders } from "./inventory-block";
import { reminderDetail, reminderTitle } from "./detail";

const open = (id: string, startedAt: string, leader = true) => ({ id, title: "Jahresinventur", started_at: startedAt, leader });
const base = { openCounts: [], belowMin: null, today: "2026-10-20", canWrite: true };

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
    expect(countIsStale("2026-10-12T23:30:00Z", "2026-10-20", "Europe/Berlin")).toBe(false);
    expect(countIsStale("2026-10-12T23:30:00Z", "2026-10-20", "UTC")).toBe(true);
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

  it("строку видит только руководитель пересчёта: закрыть его может лишь он", () => {
    expect(inventoryReminders({ ...base, openCounts: [open("c1", "2026-10-10T09:00:00Z", false)] })).toEqual([]);
  });

  it("one row per company: открытый пересчёт фирмы — одна строка", () => {
    const rows = inventoryReminders({
      ...base,
      openCounts: [open("c1", "2026-10-10T09:00:00Z"), open("c2", "2026-10-01T09:00:00Z")],
    });
    expect(rows.map((r) => r.key)).toEqual(["inventory-open-c1"]);
  });
});

describe("напоминание «меньше минимума»", () => {
  const below = {
    groups: [
      { placeLabel: "Potsdam · Lager", items: ["Papier A4", "Handschuhe"] },
      { placeLabel: "Garage", items: ["Öl"] },
    ],
    locked: false,
  };

  it("one row per company: ключ без локации, в деталях — перечень по местам", () => {
    const rows = inventoryReminders({ ...base, belowMin: below });
    expect(rows.map((r) => r.key)).toEqual(["inventory-min"]);
    expect(rows[0].severity).toBe("yellow");
    expect(rows[0].href).toBe("/inventory?low=1");
    expect(reminderTitle(rows[0], "de")).toBe("Unter Mindestbestand");
    expect(reminderDetail(rows[0], "de")).toBe("Potsdam · Lager: Papier A4, Handschuhe; Garage: Öl");
  });

  it("нет вещей под минимумом — строки нет", () => {
    expect(inventoryReminders({ ...base, belowMin: { groups: [], locked: false } })).toEqual([]);
    expect(inventoryReminders({ ...base, belowMin: { groups: [{ placeLabel: "Lager", items: [] }], locked: false } })).toEqual([]);
  });

  it("длинный перечень обрезается «и ещё N» по всем местам", () => {
    const items = Array.from({ length: 4 }, (_, i) => `Artikel ${i + 1}`);
    const [r] = inventoryReminders({
      ...base,
      belowMin: { groups: [{ placeLabel: "Lager", items }, { placeLabel: "Büro", items: ["A", "B", "C", "D", "E"] }], locked: false },
    });
    const text = reminderDetail(r, "de");
    expect(text).toContain("Lager: Artikel 1, Artikel 2, Artikel 3, Artikel 4; Büro: A, B");
    expect(text).not.toContain("C");
    expect(text).toContain("3");
  });

  it("вещи держит пересчёт — строка говорит про блокировку прихода", () => {
    const [free] = inventoryReminders({ ...base, belowMin: below });
    const [locked] = inventoryReminders({ ...base, belowMin: { ...below, locked: true } });
    expect(free.detailKey).toBe("remInvBelowMinDetail");
    expect(locked.detailKey).toBe("remInvBelowMinLocked");
  });

  it("подписка только для чтения — «после оплаты», без призыва к действию", () => {
    const [r] = inventoryReminders({ ...base, canWrite: false, belowMin: { ...below, locked: true } });
    expect(r.detailKey).toBe("remInvBelowMinPaid");
    expect(r.actionRequired).toBe(false);
  });

  it("место без подписи — только названия, без двоеточия", () => {
    const [r] = inventoryReminders({ ...base, belowMin: { groups: [{ placeLabel: "", items: ["Papier"] }], locked: false } });
    expect(reminderDetail(r, "de")).toBe("Papier");
  });
});
