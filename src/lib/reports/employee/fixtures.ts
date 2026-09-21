// Данные для тестов построителей досье сотрудника. tr возвращает ключ (параметры —
// `key(a=1)`), date — календарный день: тесты сравнивают смысл, а не переводы и формат.
import { createPeople, DSGVO_DELETED_REASON, type PersonRow } from "@/lib/reports/people";
import { makeContext, type BuildContext } from "./context";
import type { EmployeeDossierData } from "./data";
import type { EmployeeDossierParams, EmployeeSectionId } from "./params";

export const fixturePeople: PersonRow[] = [
  { id: "emp", full_name: "George Radu", archive_reason: null },
  { id: "b", full_name: "Petru Ionescu", archive_reason: null },
  { id: "x", full_name: "Gelöschte Person", archive_reason: DSGVO_DELETED_REASON },
];

export function employeeFixture(over: Partial<EmployeeDossierData> = {}): EmployeeDossierData {
  return {
    employee: {
      id: "emp", organization_id: "org1", full_name: "George Radu", employee_code: "K-12",
      job_role: "driver", employment_type: "full_time", is_driver: true, is_active: true, is_flex: false,
      employed_since: "2025-03-01", internship_started_on: "2025-02-15", employed_until: null,
      termination_type: null, route_type: "via_depot", extra_km: null,
      archived_at: null, archive_reason: null, created_at: "2025-02-15T09:00:00Z",
    },
    rights: { incidents: true, sickLeave: true, personal: true },
    company: { id: "org1", name: "KEP Nord GmbH", timezone: "Europe/Berlin", vacationWeek: "mon_fri", federalState: "BE" },
    locationNames: new Map([["org1", "Berlin"], ["org2", "Hamburg"]]),
    people: fixturePeople,
    vehicles: [{ id: "veh", fleet_number: "K-001", plate_number: "B-KP 1001" }],
    cards: [{ id: "card", card_number: "7003", label: "Hoyer" }],
    currentVehicleIds: [],
    tours: [],
    leaves: [], sickLeaves: [], fines: [], accidents: [],
    assignments: [], handovers: [], cardHandovers: [], documents: [], briefings: [],
    ...over,
  };
}

export function paramsFixture(sections: EmployeeSectionId[] = [], over: Partial<EmployeeDossierParams> = {}): EmployeeDossierParams {
  return {
    employeeId: "emp",
    period: { from: null, to: null },
    locale: "ru",
    format: "pdf",
    showNames: false,
    sections,
    ...over,
  };
}

export function keyTr(key: string, params?: Record<string, string | number>): string {
  if (!params) return key;
  return `${key}(${Object.entries(params).map(([k, v]) => `${k}=${v}`).join(",")})`;
}

export function ctxFixture(showNames = false): BuildContext {
  const ctx = makeContext("ru", "Europe/Berlin", "2026-09-15", createPeople(fixturePeople, {
    showNames, driverWord: "Водитель", deletedWord: "сотрудник удалён", unknownWord: "—",
  }));
  return { ...ctx, tr: keyTr, date: (iso) => ctx.day(iso) ?? "—" };
}
