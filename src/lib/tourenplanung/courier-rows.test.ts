// Что из дней курьеров уходит в браузер экрану «День» (спек 2026-10-11-flex-courier-day-plan, § 3.6).
import { describe, expect, it } from "vitest";
import type { CourierDay, CourierState } from "./courier";
import { courierDayRows } from "./courier-rows";
import type { CourierDayEntry, CourierDayKind } from "@/types/database";

const ORG = "org";
const DATE = "2026-10-15";

const entry = (kind: CourierDayKind, over: Partial<CourierDayEntry> = {}): CourierDayEntry => ({
  id: "e1",
  organization_id: ORG,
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

const placed = day({ kind: "other_place", label: "Depot Köln" }, entry("other_place", { label: "Depot Köln", note: "krank bis Fr" }));
const noteOnly = day({ kind: "unassigned" }, entry("note", { note: "ruft morgens an" }));

describe("courierDayRows", () => {
  it("без hideNotes заметка дня, заметка записи и запись «только заметка» проходят как есть", () => {
    const [a, b] = courierDayRows([placed, noteOnly], ORG, false);
    expect(a.note).toBe("krank bis Fr");
    expect(a.entry).toEqual({ kind: "other_place", tour_id: null, place_org_id: null, label: "Depot Köln", note: "krank bis Fr" });
    expect(b.note).toBe("ruft morgens an");
    expect(b.entry).toEqual({ kind: "note", tour_id: null, place_org_id: null, label: "", note: "ruft morgens an" });
  });

  it("hideNotes: заметка дня пуста, заметка записи пуста, запись «только заметка» — null", () => {
    const [a, b] = courierDayRows([placed, noteOnly], ORG, true);
    expect(a.note).toBe("");
    expect(a.entry).toEqual({ kind: "other_place", tour_id: null, place_org_id: null, label: "Depot Köln", note: "" });
    expect(b.note).toBe("");
    expect(b.entry).toBeNull();
    // Текста заметки нет нигде в том, что уйдёт в браузер.
    expect(JSON.stringify([a, b])).not.toMatch(/krank|ruft/);
  });

  it("в браузер уходят только поля экрана: ни id строки, ни авторов", () => {
    const [a] = courierDayRows([placed], ORG, false);
    expect(Object.keys(a).sort()).toEqual(["date", "employee_id", "entry", "is_flex", "name", "note", "shadowed", "state"]);
    expect(Object.keys(a.entry ?? {}).sort()).toEqual(["kind", "label", "note", "place_org_id", "tour_id"]);
  });

  it("own_depot с чужим place_org_id — other_place; со своим — остаётся own_depot", () => {
    const moved = day({ kind: "other_place", label: "Depot Nord" }, entry("own_depot", { place_org_id: "old-org", label: "Depot Nord" }));
    const own = day({ kind: "own_depot" }, entry("own_depot", { place_org_id: ORG, label: "Depot Süd" }));
    const [a, b] = courierDayRows([moved, own], ORG, false);
    expect(a.entry).toMatchObject({ kind: "other_place", place_org_id: "old-org", label: "Depot Nord" });
    expect(b.entry).toMatchObject({ kind: "own_depot", place_org_id: ORG });
  });

  it("день без записи — entry null; состояние и перекрытие переносятся без изменений", () => {
    const drives = day({ kind: "drives", tours: [{ tour_id: "t7", tour_number: "07" }] }, entry("frei"), { shadowed: true });
    const [a, b] = courierDayRows([day({ kind: "unassigned" }, null), drives], ORG, false);
    expect(a.entry).toBeNull();
    expect(b.state).toEqual({ kind: "drives", tours: [{ tour_id: "t7", tour_number: "07" }] });
    expect(b.shadowed).toBe(true);
  });
});
