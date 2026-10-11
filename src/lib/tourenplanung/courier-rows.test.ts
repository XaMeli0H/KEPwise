// Что из дней курьеров уходит в браузер экрану «День» (спек 2026-10-11-flex-courier-day-plan, § 3.6).
import { describe, expect, it } from "vitest";
import type { CourierDay, CourierState } from "./courier";
import { courierDayRows, monthCellKey } from "./courier-rows";
import type { CourierDayEntry, CourierDayKind } from "@/types/database";

const ORG = "org";
const DATE = "2026-10-15";

const entry = (kind: CourierDayKind, over: Partial<CourierDayEntry> = {}): CourierDayEntry => ({
  id: "e1",
  organization_id: ORG,
  origin_org_id: ORG,
  plan_date: DATE,
  employee_id: "f1",
  kind,
  tour_id: null,
  place_org_id: null,
  label: "",
  note: "",
  created_by: "user-1",
  created_at: "2026-10-11T10:00:00Z",
  removed_by: null,
  removed_at: null,
  ...over,
});
const day = (state: CourierState, e: CourierDayEntry | null, over: Partial<CourierDay> = {}): CourierDay => ({
  employee_id: "f1", name: "Ivanov", date: DATE, is_flex: true, state, entry: e, shadowed: false, note: e?.note ?? "", ...over,
});

const HIDDEN = "другое место";
// Локация из списка фирмы: подпись — её имя, не свободный текст.
const placed = day(
  { kind: "other_place", label: "Depot Köln", custom: false },
  entry("other_place", { place_org_id: "loc-2", label: "Depot Köln", note: "krank bis Fr" }),
);
const noteOnly = day({ kind: "unassigned" }, entry("note", { note: "ruft morgens an" }));

describe("courierDayRows", () => {
  it("без hideNotes заметка дня, заметка записи и запись «только заметка» проходят как есть", () => {
    const [a, b] = courierDayRows([placed, noteOnly], ORG, false, HIDDEN);
    expect(a.note).toBe("krank bis Fr");
    expect(a.entry).toEqual({ kind: "other_place", tour_id: null, place_org_id: "loc-2", label: "Depot Köln", note: "krank bis Fr" });
    expect(b.note).toBe("ruft morgens an");
    expect(b.entry).toEqual({ kind: "note", tour_id: null, place_org_id: null, label: "", note: "ruft morgens an" });
  });

  it("hideNotes: заметка дня пуста, заметка записи пуста, запись «только заметка» — null", () => {
    const [a, b] = courierDayRows([placed, noteOnly], ORG, true, HIDDEN);
    expect(a.note).toBe("");
    expect(a.entry).toEqual({ kind: "other_place", tour_id: null, place_org_id: "loc-2", label: "Depot Köln", note: "" });
    expect(b.note).toBe("");
    expect(b.entry).toBeNull();
    // Текста заметки нет нигде в том, что уйдёт в браузер.
    expect(JSON.stringify([a, b])).not.toMatch(/krank|ruft/);
  });

  it("в браузер уходят только поля экрана: ни id строки, ни авторов", () => {
    const [a] = courierDayRows([placed], ORG, false, HIDDEN);
    expect(Object.keys(a).sort()).toEqual(["date", "employee_id", "entry", "is_flex", "name", "note", "shadowed", "state"]);
    expect(Object.keys(a.entry ?? {}).sort()).toEqual(["kind", "label", "note", "place_org_id", "tour_id"]);
  });

  it("own_depot с чужим place_org_id — other_place; со своим — остаётся own_depot", () => {
    const moved = day({ kind: "other_place", label: "Depot Nord", custom: false }, entry("own_depot", { place_org_id: "old-org", label: "Depot Nord" }));
    const own = day({ kind: "own_depot" }, entry("own_depot", { place_org_id: ORG, label: "Depot Süd" }));
    const [a, b] = courierDayRows([moved, own], ORG, false, HIDDEN);
    expect(a.entry).toMatchObject({ kind: "other_place", place_org_id: "old-org", label: "Depot Nord" });
    expect(b.entry).toMatchObject({ kind: "own_depot", place_org_id: ORG });
  });

  it("день без записи — entry null; состояние и перекрытие переносятся без изменений", () => {
    const drives = day({ kind: "drives", tours: [{ tour_id: "t7", tour_number: "07" }] }, entry("frei"), { shadowed: true });
    const [a, b] = courierDayRows([day({ kind: "unassigned" }, null), drives], ORG, false, HIDDEN);
    expect(a.entry).toBeNull();
    expect(b.state).toEqual({ kind: "drives", tours: [{ tour_id: "t7", tour_number: "07" }] });
    expect(b.shadowed).toBe(true);
  });

  describe("место, вписанное руками, — тот же свободный текст, что заметка", () => {
    const typed = day(
      { kind: "other_place", label: "Arzt / krank zu Hause", custom: true },
      entry("other_place", { place_org_id: null, label: "Arzt / krank zu Hause" }),
    );
    // Вписанное место перекрыто туром: подпись живёт только в записи («ещё стоит: …»).
    const shadowed = day(
      { kind: "drives", tours: [{ tour_id: "t7", tour_number: "07" }] },
      entry("other_place", { place_org_id: null, label: "Zahnarzt" }),
      { shadowed: true },
    );
    const help = day(
      { kind: "tour_help", tour_id: "t7", tour_number: "6405", no_driver: false },
      entry("tour_help", { tour_id: "t7", label: "6405" }),
    );

    it("hideNotes: подпись заменена нейтральной и в состоянии, и в записи; текста нет нигде", () => {
      const [a, b] = courierDayRows([typed, shadowed], ORG, true, HIDDEN);
      expect(a.state).toEqual({ kind: "other_place", label: HIDDEN, custom: true });
      expect(a.entry).toMatchObject({ kind: "other_place", place_org_id: null, label: HIDDEN });
      expect(b.entry).toMatchObject({ kind: "other_place", label: HIDDEN });
      expect(JSON.stringify([a, b])).not.toMatch(/Arzt|krank|Zahnarzt/);
    });

    it("hideNotes: локация из списка фирмы и номер тура не тронуты", () => {
      const [a, b] = courierDayRows([placed, help], ORG, true, HIDDEN);
      expect(a.state).toEqual({ kind: "other_place", label: "Depot Köln", custom: false });
      expect(a.entry).toMatchObject({ label: "Depot Köln" });
      expect(b.state).toMatchObject({ kind: "tour_help", tour_number: "6405" });
      expect(b.entry).toMatchObject({ kind: "tour_help", label: "6405" });
    });

    it("без hideNotes вписанное название доходит как есть", () => {
      const [a, b] = courierDayRows([typed, shadowed], ORG, false, HIDDEN);
      expect(a.state).toEqual({ kind: "other_place", label: "Arzt / krank zu Hause", custom: true });
      expect(a.entry).toMatchObject({ label: "Arzt / krank zu Hause" });
      expect(b.entry).toMatchObject({ label: "Zahnarzt" });
    });

    it("исходные дни не меняются: тот же массив потом идёт в месячный лист", () => {
      courierDayRows([typed], ORG, true, HIDDEN);
      expect(typed.state).toEqual({ kind: "other_place", label: "Arzt / krank zu Hause", custom: true });
      expect(typed.entry?.label).toBe("Arzt / krank zu Hause");
    });
  });

  describe("не-FLEX, попавший в список только из-за записи «только заметка»", () => {
    // Braun — не FLEX: в днях он из-за заметки во вторник; у остальных дней недели записи нет.
    const braun = (date: string, e: CourierDayEntry | null) =>
      day({ kind: "unassigned" }, e, { employee_id: "braun", name: "Braun", date, is_flex: false });
    const week = [braun("2026-10-13", entry("note", { employee_id: "braun", plan_date: "2026-10-13", note: "krank bis Fr" })), braun("2026-10-14", null)];
    // Meyer — тоже не FLEX, но у него назначение: строка остаётся и без заметки.
    const meyer = day({ kind: "frei" }, entry("frei", { employee_id: "meyer", note: "Arzt" }), { employee_id: "meyer", name: "Meyer", is_flex: false });

    it("hideNotes: строк Braun нет вовсе — ни имени, ни пустой строки; назначенный не-FLEX и FLEX остаются", () => {
      const rows = courierDayRows([...week, meyer, day({ kind: "unassigned" }, null)], ORG, true, HIDDEN);
      expect(rows.map((r) => r.name)).toEqual(["Meyer", "Ivanov"]);
      expect(JSON.stringify(rows)).not.toMatch(/Braun|krank|Arzt/);
    });

    it("без hideNotes строки Braun на месте: заметку есть кому показать и снять", () => {
      const rows = courierDayRows([...week, meyer], ORG, false, HIDDEN);
      expect(rows.map((r) => r.name)).toEqual(["Braun", "Braun", "Meyer"]);
    });
  });
});

describe("monthCellKey", () => {
  it("«сотрудник|дата»: однофамильцы и соседние дни не сталкиваются", () => {
    expect(monthCellKey("e1", "2026-10-05")).toBe("e1|2026-10-05");
    expect(new Set([monthCellKey("e1", "2026-10-05"), monthCellKey("e2", "2026-10-05"), monthCellKey("e1", "2026-10-06")]).size).toBe(3);
  });
  it("модуль ключа не клиентский: серверная таблица зовёт функцию, а экспорт \"use client\" вызвать не смогла бы", async () => {
    const { readFileSync } = await import("node:fs");
    // Директива — отдельной строкой (в комментариях слова о ней встречаются).
    expect(readFileSync("src/lib/tourenplanung/courier-rows.ts", "utf8")).not.toMatch(/^\s*["']use client["'];?\s*$/m);
  });
});
