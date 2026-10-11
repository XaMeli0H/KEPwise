import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * Гарды и порядок проверок читаем по исходнику (тот же приём, что в
 * fuel-invoices.guard.test.ts): поднимать Supabase в unit-тесте дороже, чем сверить, что
 * вход в действие закрыт, запись идёт в голову компании от имени вызывающего, а отказ не
 * молчит. Решения («можно ли закрыть», снимок расхождения, комментарий у жёсткой находки)
 * проверены поведением — в src/lib/fuel-audit/month-actions.test.ts.
 */
const read = (path: string) => readFileSync(path, "utf8");
const src = read("src/lib/actions/fuel-month.ts");
const journal = read("src/lib/fuel-audit/month-journal-server.ts");
const guard = read("src/lib/fuel-audit/fuel-edit-guard.ts");
const audit = read("src/lib/actions/fuel-audit.ts");

const ACTIONS = [
  "closeMonth", "reopenMonth", "excludeVehicles", "includeVehicle", "acceptHalf", "unacceptHalf", "addMonthOdometer",
] as const;

/** Тело функции: от объявления до её закрывающей скобки в начале строки. */
function body(source: string, fn: string, prefix = "export async function "): string {
  const start = source.indexOf(`${prefix}${fn}(`);
  expect(start, fn).toBeGreaterThanOrEqual(0);
  const end = source.indexOf("\n}\n", start);
  expect(end, fn).toBeGreaterThan(start);
  return source.slice(start, end);
}

/** Директива файла действий — строкой кода, а не упоминанием в комментарии. */
const USE_SERVER = /^"use server";/m;

/** Всё, что ходит в базу или пишет: до гарда ничего из этого стоять не должно. */
const DB_CALLS = [
  "createClient(", "createAdminClient(", "loadMonthViews(", "loadView(", "writeMonthEvents(", "isMonthClosedNow(",
  "recomputeFindings(", "reopenClosedMonths(", "fuelCompanyOrgIds(", "insertOdometerPoint(", ".from(", ".rpc(",
];

describe("fuel-month: гарды", () => {
  it("файл — server actions, наружу только семь действий", () => {
    expect(src).toMatch(USE_SERVER);
    const exported = [...src.matchAll(/\nexport (?:async function|function|const|type) (\w+)/g)].map((m) => m[1]);
    expect(exported.sort()).toEqual([...ACTIONS].sort());
  });

  it("каждое действие требует право записи в топливо ДО первого обращения к базе", () => {
    for (const fn of ACTIONS) {
      const b = body(src, fn);
      const at = b.indexOf("await requireFuelEdit()");
      expect(at, fn).toBeGreaterThan(0);
      for (const call of DB_CALLS) {
        const first = b.indexOf(call);
        if (first !== -1) expect(first, `${fn}: ${call}`).toBeGreaterThan(at);
      }
    }
  });

  it("гард — общий: право «Топливо: запись» вместе с биллингом, отказ называет «Все локации»", () => {
    expect(src).toContain('import { requireFuelEdit } from "@/lib/fuel-audit/fuel-edit-guard"');
    expect(src).not.toContain("async function requireFuelEdit");
    expect(guard).not.toMatch(USE_SERVER);
    expect(guard).toContain("hasOrgContext(session)");
    expect(guard).toContain('canEditModule(session, "fuel")');
    expect(guard).toContain("throw refuseEdit(session)");
    // Тем же гардом закрыты и решения у находки.
    expect(audit).toContain('import { requireFuelEdit } from "@/lib/fuel-audit/fuel-edit-guard"');
    expect(audit).not.toContain("async function requireFuelEdit");
  });

  it("месяц и его данные — головы компании: действия месяца идут через fuelOrgId(session)", () => {
    // `reopenMonth` ходит в базу только через вход журнала — он приводит сессию к голове сам.
    for (const fn of ACTIONS.filter((a) => a !== "reopenMonth")) expect(body(src, fn), fn).toContain("fuelOrgId(session)");
    const reopen = body(src, "reopenMonth");
    expect(reopen).toContain("isMonthClosedNow(session, month)");
    expect(reopen).toContain("writeMonthEvents(session,");
    expect(reopen).not.toContain("createAdminClient(");
    expect(journal.match(/fuelOrgId\(session\)/g)?.length).toBeGreaterThanOrEqual(2);
    // Сотрудник депо, не состоящий в головной, закрывает месяц: id локации в журнал не идёт.
    expect(src).not.toMatch(/organization_id:\s*session\.organization\.id/);
  });

  it("в журнал пишет только общий вход — клиентом сессии, в голову, от имени вызывающего", () => {
    expect(src).not.toContain('from("fuel_audit_month_events")');
    expect(journal).not.toContain("createAdminClient");
    expect(journal).not.toMatch(USE_SERVER);
    expect(journal).toContain("const orgId = fuelOrgId(session)");
    expect(journal).toContain("organization_id: orgId");
    expect(journal).toContain("actor_id: session.userId");
    // Время события ставит база, человек его не присылает.
    expect(journal).not.toContain("created_at:");
    // Отказ без строк не выдаётся за успех.
    expect(journal).toContain('.insert(rows).select("id")');
    expect(journal).toContain("!== rows.length");
    // Правок и удалений у журнала нет.
    expect(journal).not.toMatch(/\.(update|delete|upsert)\(/);
    expect(src).not.toMatch(/\.(update|delete|upsert)\(/);
  });

  it("человек пишет только ручные коды причины", () => {
    const codes = [...`${src}\n${audit}`.matchAll(/reasonCode:\s*"(\w+)"/g)].map((m) => m[1]);
    for (const code of codes) expect(["manual", "verdict_returned"]).toContain(code);
    expect(journal).toContain('reasonCode?: "manual" | "verdict_returned"');
  });

  it("closeMonth: синхронный пересчёт двух половин ДО записи, неготовый месяц — отказ кодом", () => {
    const b = body(src, "closeMonth");
    const recompute = b.indexOf("await recomputeFindings(");
    const write = b.indexOf("writeMonthEvents(");
    expect(recompute).toBeGreaterThan(0);
    expect(write).toBeGreaterThan(recompute);
    expect(b).toContain("monthHalfKeys(month)");
    // Месяц перечитывается ПОСЛЕ пересчёта: готовность решают свежие находки.
    expect(b.lastIndexOf("loadView(")).toBeGreaterThan(recompute);
    expect(b.lastIndexOf("closeRefusal(")).toBeGreaterThan(recompute);
    expect(b).toContain("throw new ActionError(refusal)");
    expect(b).toContain('kind: "closed"');
    expect(b).toContain("details: closeDetails(view)");
    // Сбой пересчёта закрытие останавливает: «закрыт» по вчерашним находкам хуже отказа.
    expect(b).toContain("failed > 0");
  });

  it("причина обязательна там, где человек берёт решение на себя", () => {
    for (const fn of ["reopenMonth", "excludeVehicles", "acceptHalf"]) {
      const b = body(src, fn);
      expect(b, fn).toContain("cleanReason(reason)");
      expect(b, fn).toContain('"fuelReasonRequired"');
    }
  });

  it("excludeVehicles: не больше пачки, только машины месяца, номер — в событие", () => {
    const b = body(src, "excludeVehicles");
    expect(b).toContain("EXCLUDE_MAX");
    expect(b).toContain("view.input.vehicles");
    expect(b).toContain("plate");
    expect(b).toContain('kind: "vehicle_excluded"');
  });

  it("acceptHalf пишет снимок расхождения, а не то, что прислал клиент", () => {
    const b = body(src, "acceptHalf");
    expect(b).toContain("halfSnapshot(view, half)");
    expect(b).toContain("details: snapshot");
    expect(b).toMatch(/half !== 1 && half !== 2/);
  });

  it("отмена пометки в закрытом месяце зовёт проверку «открыть снова»", () => {
    for (const fn of ["includeVehicle", "unacceptHalf"]) expect(body(src, fn), fn).toContain("reopenIfClosed(");
    expect(src).toContain("reopenClosedMonths(");
  });

  it("addMonthOdometer: машина — компании вызывающего, точка — в организацию машины", () => {
    const b = body(src, "addMonthOdometer");
    const company = b.indexOf("fuelCompanyOrgIds(fuelOrgId(session))");
    const vehicle = b.indexOf('.in("organization_id", companyIds)');
    const insert = b.indexOf("insertOdometerPoint(");
    expect(company).toBeGreaterThan(0);
    expect(vehicle).toBeGreaterThan(company);
    expect(insert).toBeGreaterThan(vehicle);
    expect(b).toContain("orgId: vehicle.organization_id");
    expect(b).toContain("recordedBy: session.userId");
    expect(b).toContain('source: "manual"');
    expect(b).toContain('"odoNotGrowing"');
    // Момент — сейчас: задним числом показание не ставится (§ 3.5, шаг 3).
    expect(b).not.toContain("recordedAt");
    expect(b.indexOf("await recomputeFindings(")).toBeGreaterThan(insert);
  });

  it("коды ошибок — через ActionError и словарь, сырой текст базы — в лог", () => {
    expect(src).not.toContain("throw new Error(");
    expect(src).not.toMatch(/error:\s*\w+\.message/);
    expect(src).toContain("console.error");
  });

  it("даты — в поясе фирмы, не UTC", () => {
    expect(src).not.toContain("toISOString().slice(0, 10)");
    expect(src).toContain("todayIn(");
  });
});

describe("fuel-audit: три решения у находки", () => {
  const b = body(audit, "setFindingStatus");

  it("старые значения больше не пишутся", () => {
    expect(audit).not.toMatch(/const STATUSES/);
    expect(b).toContain("isVerdict(status)");
    expect(b).toContain('"findingVerdictNotAllowed"');
    expect(b).not.toContain('"explained"');
    expect(b).not.toContain('"checked"');
  });

  it("комментарий и «не та машина» решает общее правило по severity и виду находки из БАЗЫ", () => {
    expect(b).toMatch(/select\("[^"]*severity[^"]*subject_kind/);
    expect(b).toContain("verdictRefusal(");
    expect(b).toContain("severity: before.severity");
    expect(b).toContain("subjectKind: before.subject_kind");
    // Проверка — до записи статуса.
    expect(b.indexOf("verdictRefusal(")).toBeLessThan(b.indexOf(".update("));
  });

  it("возврат решения в закрытом месяце пишет reopened от имени человека — после записи статуса", () => {
    const update = b.indexOf(".update(");
    const reopen = b.indexOf("reopenAfterVerdictReturn(");
    expect(reopen).toBeGreaterThan(update);
    expect(b).toContain("if (isVerdictReturn(before.status");
    const helper = body(audit, "reopenAfterVerdictReturn", "async function ");
    expect(helper).toContain("findingMonth(");
    expect(helper).toContain("isMonthClosedNow(");
    expect(helper).toContain('kind: "reopened"');
    expect(helper).toContain('reasonCode: "verdict_returned"');
    expect(helper.indexOf("isMonthClosedNow(")).toBeLessThan(helper.indexOf("writeMonthEvents("));
  });

  it("подпись под решением — из сессии", () => {
    expect(b).toContain("status_by: session.userId");
    expect(b).toContain('.select("id")');
  });

  it("действия шагов 2 и 4 дожидаются пересчёта затронутой половины", () => {
    // «Указать машину», отмена привязки и привязка с карточки заправки пишут через одну
    // сердцевину — она ждёт пересчёт, а не запускает его вдогонку (§ 3.8).
    const core = read("src/lib/fuel-audit/override-server.ts");
    expect(core).toMatch(/await recomputeFindingsQuietly\(orgId, tz, "fuel-transactions: override"/);
    const quiet = read("src/lib/fuel-audit/findings-server.ts");
    const fn = quiet.slice(quiet.indexOf("export async function recomputeFindingsQuietly("));
    expect(fn).toContain("await recomputeFindings(");
    for (const name of ["assignFindingVehicle", "undoFindingAssignment"]) {
      expect(body(audit, name), name).toContain("await writeVehicleOverride(");
    }
    expect(body(read("src/lib/actions/fuel-transactions.ts"), "overrideVehicle")).toContain("await writeVehicleOverride(");
  });
});
