import { describe, expect, it } from "vitest";
import { buildBoard, type BoardEmployee } from "./board";
import { lastFlexDriver } from "./flex-hint";
import { weekDays } from "./week";
import type { TourPlanEntry } from "@/types/database";

const MON = "2026-10-12";
const DAYS = weekDays(MON, "mon_fri");

const emp = (id: string, full_name: string): BoardEmployee => ({
  id, full_name, is_driver: true, is_flex: true, employed_since: "2024-01-01", internship_started_on: null,
  employed_until: null, archived_at: null,
});
const entry = (id: string, plan_date: string, employee_id: string): TourPlanEntry => ({
  id, organization_id: "o", plan_date, tour_id: "t1", employee_id, kind: "flex", with_employee_id: null,
  created_by: null, created_at: "", removed_by: null, removed_at: null,
});

// Тур без ответственного: в дни без записи клетка flex.
function board(entries: TourPlanEntry[], absences: { employee_id: string; starts_on: string; ends_on: string; reason: "vacation" }[] = []) {
  return buildBoard({
    days: DAYS,
    today: MON,
    tours: [{ id: "t1", tour_number: "101", zone: null, is_active: true, assigned_employee_id: null }],
    employees: [emp("k", "Kaya"), emp("p", "Popescu")],
    vehicles: [],
    absences,
    entries,
  });
}

describe("lastFlexDriver — «вчера ездил …» у flex-тура", () => {
  it("последний, кто ездил раньше в показанной неделе", () => {
    const b = board([entry("e1", DAYS[0], "k"), entry("e2", DAYS[1], "p")]);
    expect(lastFlexDriver(b, [], "t1", 3)).toBe("Popescu");
  });
  it("в неделе никого — берёт запись за три дня до неё, самую позднюю", () => {
    const b = board([]);
    const earlier = [entry("e0", "2026-10-09", "k"), entry("e00", "2026-10-10", "p")];
    expect(lastFlexDriver(b, earlier, "t1", 0)).toBe("Popescu");
  });
  it("никого не было — null", () => {
    expect(lastFlexDriver(board([]), [], "t1", 2)).toBeNull();
  });
});
