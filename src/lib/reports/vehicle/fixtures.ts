// Данные для тестов построителей досье. tr возвращает ключ (параметры — `key(a=1)`),
// date — календарный день: тесты сравнивают смысл, а не переводы и формат.
import { createPeople, DSGVO_DELETED_REASON, type PersonRow } from "@/lib/reports/people";
import { makeContext, type BuildContext } from "./context";
import type { VehicleDossierData } from "./data";

export const fixturePeople: PersonRow[] = [
  { id: "a", full_name: "Anna Nowak", archive_reason: null },
  { id: "b", full_name: "Petru Ionescu", archive_reason: null },
  { id: "x", full_name: "Gelöschte Person", archive_reason: DSGVO_DELETED_REASON },
];

export function dossierFixture(over: Partial<VehicleDossierData> = {}): VehicleDossierData {
  return {
    vehicle: {
      id: "veh", organization_id: "org1", fleet_number: "K-001", plate_number: "B-KP 1001", make: "Mercedes-Benz",
      model: "Sprinter", year: 2021, vin: "WDB9066331S000001", current_odometer: 84000, status: "active",
      fuel_type: "diesel", assigned_employee_id: null, is_archived: false, archived_at: null, created_at: "2025-01-01T09:00:00Z",
    },
    company: { id: "org1", name: "KEP Nord GmbH", timezone: "Europe/Berlin" },
    locationNames: new Map([["org1", "Berlin"], ["org2", "Hamburg"]]),
    people: fixturePeople,
    assignments: [], handovers: [], handoverSignatures: [], handoverPhotos: [], handoverHashes: [],
    inspections: [], marks: [], completions: [], damageSignatures: [], damageRepairs: [], damageHashes: [],
    odometer: [], repairs: [], repairParts: [], servicePlanItems: [], servicePoints: [], fuel: [], fuelBefore: null,
    documents: [], policies: [], checks: [], statusEvents: [], moves: [], importRolledBack: false,
    incidentsAllowed: false, accidents: [], fines: [],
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
