// @vitest-environment node
// Дни курьеров FLEX в засеве демо-фирмы. Этот блок `seedDemoCompany` исполняет ночной
// сброс публичного демо на проде (`reset.ts`), а его `insert` бросает на любом отказе
// базы: строка, которую не примет триггер 245, роняет весь сброс. До первого сброса
// блок не исполнялся ни разу — здесь он идёт в фейковую базу, а вставленное сверяется
// с правилами миграции (`courier-rows-check.ts`).
import { describe, expect, it, vi } from "vitest";

vi.mock("sharp", () => ({
  default: () => ({
    png: () => ({ toBuffer: async () => Buffer.from("") }),
    jpeg: () => ({ toBuffer: async () => Buffer.from("") }),
  }),
}));

const { seedDemoCompany } = await import("./seed");
const { fakeAdmin } = await import("./fake-admin");
const { courierRowViolations } = await import("./courier-rows-check");

const IDS = {
  companyId: "c0000000-0000-4000-8000-000000000001",
  depotId: "d0000000-0000-4000-8000-000000000002",
  hiddenDepotId: "d0000000-0000-4000-8000-000000000005",
  visitorUserId: "u0000000-0000-4000-8000-000000000003",
  ownerUserId: "u0000000-0000-4000-8000-000000000004",
};
const companyOf = (orgId: string) => (Object.values(IDS).slice(0, 3).includes(orgId) ? IDS.companyId : null);

async function seedAt(nowIso: string) {
  const { admin, tables, batches } = fakeAdmin();
  await seedDemoCompany(admin as never, { ...IDS, now: new Date(nowIso) });
  return { tables, batches: batches.get("courier_day_entries") ?? [] };
}

// Будни, понедельник после выходных, первое число (прошлый месяц — целиком) и стык лет.
const MOMENTS = ["2026-10-14T10:00:00Z", "2026-10-12T05:00:00Z", "2026-11-01T10:00:00Z", "2027-01-04T10:00:00Z"];

describe("демо: дни курьеров FLEX проходят правила миграции 245", () => {
  it.each(MOMENTS)("засев %s — ни одной строки, которую база отвергла бы", async (now) => {
    const { tables, batches } = await seedAt(now);
    const rows = batches.flat();
    // Блок вообще исполнился и дал все виды: пустой список правилам не противоречит.
    expect(rows.length).toBeGreaterThan(20);
    expect(new Set(rows.map((r) => r.kind))).toEqual(new Set(["tour_help", "own_depot", "other_place", "frei", "note"]));
    // И «другое место» обоих видов: локация фирмы из списка и название, вписанное руками.
    const places = rows.filter((r) => r.kind === "other_place");
    expect(places.some((r) => r.place_org_id)).toBe(true);
    expect(places.some((r) => !r.place_org_id)).toBe(true);

    expect(
      courierRowViolations(batches, { tours: tables.get("tours") ?? [], employees: tables.get("employees") ?? [], companyOf }),
    ).toEqual([]);
  }, 30_000);

  it("курьеры — только FLEX головной локации; в день отпуска назначения нет, только заметка", async () => {
    const { tables, batches } = await seedAt(MOMENTS[0]);
    const employees = new Map((tables.get("employees") ?? []).map((e) => [e.id as string, e]));
    const rows = batches.flat();
    for (const r of rows) {
      expect(employees.get(r.employee_id as string)?.is_flex).toBe(true);
      expect(r.organization_id).toBe(IDS.companyId);
    }
    const leaves = (tables.get("leaves") ?? []).filter((l) => l.status === "approved");
    const onLeave = (r: Record<string, unknown>) =>
      leaves.some((l) => l.employee_id === r.employee_id && (l.starts_on as string) <= (r.plan_date as string) && (r.plan_date as string) <= (l.ends_on as string));
    expect(rows.filter((r) => onLeave(r) && r.kind !== "note")).toEqual([]);
  }, 30_000);
});

describe("проверка правил сама ловит нарушения (контроль теста)", () => {
  const ORG = IDS.companyId;
  const ctx = {
    tours: [{ id: "t1", organization_id: ORG }, { id: "t-depot", organization_id: IDS.depotId }],
    employees: [{ id: "e1", organization_id: ORG }, { id: "e-depot", organization_id: IDS.depotId }],
    companyOf,
  };
  const row = (over: Record<string, unknown>) => ({ organization_id: ORG, plan_date: "2026-10-12", employee_id: "e1", note: "", label: "", ...over });

  it("чистые строки — пусто", () => {
    expect(
      courierRowViolations(
        [
          [row({ kind: "tour_help", tour_id: "t1", label: "T1" })],
          [row({ kind: "other_place", place_org_id: IDS.depotId, label: "Potsdam", plan_date: "2026-10-13" })],
          [row({ kind: "other_place", label: "Depot Köln", plan_date: "2026-10-14" })],
          [row({ kind: "note", note: "Schlüssel", plan_date: "2026-10-15" })],
        ],
        ctx,
      ),
    ).toEqual([]);
  });

  it.each([
    ["вид вне списка", [[row({ kind: "drives" })]]],
    ["тур не из этой локации", [[row({ kind: "tour_help", tour_id: "t-depot", label: "P1" })]]],
    ["нет подписи тура", [[row({ kind: "tour_help", tour_id: "t1", label: " " })]]],
    ["нет подписи своего депо", [[row({ kind: "own_depot", label: "" })]]],
    ["нет подписи места", [[row({ kind: "other_place", label: "" })]]],
    ["подпись длиннее 60", [[row({ kind: "other_place", label: "x".repeat(61) })]]],
    ["своя же локация", [[row({ kind: "other_place", place_org_id: ORG, label: "Berlin" })]]],
    ["локация другой компании", [[row({ kind: "other_place", place_org_id: "alien", label: "Fremd" })]]],
    ["«только заметка» без текста", [[row({ kind: "note", note: "  " })]]],
    ["заметка длиннее 500", [[row({ kind: "frei", note: "x".repeat(501) })]]],
    ["сотрудник не из этой локации", [[row({ kind: "frei", employee_id: "e-depot" })]]],
    ["вторая живая строка", [[row({ kind: "frei" })], [row({ kind: "own_depot", label: "Berlin" })]]],
    ["разные наборы ключей", [[row({ kind: "frei" }), row({ kind: "tour_help", tour_id: "t1", label: "T1", plan_date: "2026-10-13", extra: 1 })]]],
  ])("%s", (what, batches) => {
    expect(courierRowViolations(batches as never, ctx).join("\n")).toContain(what);
  });
});
