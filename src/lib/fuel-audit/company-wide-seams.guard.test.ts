import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { runRules, type RuleContext, type RuleVehicle } from "./rules";
import { DEFAULT_AUDIT_SETTINGS } from "./audit-settings";
import { applyLabels, missingLabelIds, parseCompanyLabels } from "./company-labels";
import { existsSync } from "node:fs";
import * as companyCheck from "./company-check";
import { cardNumberElsewhere } from "./company-check";
import * as companyOverview from "./company-overview";
import { companyHasStatements, parseCompanyOverview } from "./company-overview";
import { vehicleOptionsFrom } from "./query";
import { resetNoticeOf } from "@/lib/fuel/reset-notice";

/**
 * Топливо по всей компании — стыки после 201 (ревью RC 0.46, блок A1).
 *
 * Решение владельца 28.09: выписку и счёт Hoyer получает ФИРМА, топливо по депо не делится,
 * депо — организации с parent_id. Заправки лежат там, куда загружена выписка, а машины,
 * водители и карты — в депо. Всё, что читалось «по своей локации», на таких строках молчало:
 * правила аудита, подписи, проверка «уже загружено», уникальность номера карты.
 *
 * С 230 (06.10) топливо одно на фирму и лежит в ГОЛОВЕ: «загружено в другой локации»,
 * «досчитать соседей» и «дочитать заправки машин из других локаций» больше не нужны — их
 * сторожа ниже заменены сторожами новой модели (один проход по голове, без веера по депо,
 * без двойного счёта). Стыки, что остались (подписи из депо, парк компании, номер карты
 * по компании), сторожатся как прежде.
 */

const read = (p: string) => readFileSync(p, "utf8");
const migDir = "supabase/migrations";
const m201 = readdirSync(migDir).find((f) => /_201_/.test(f));
const sql = m201 ? read(`${migDir}/${m201}`) : "";
const fnBody = (name: string) => {
  const start = sql.indexOf(`function public.${name}(`);
  return sql.slice(start, sql.indexOf(`revoke all on function public.${name}(`, start));
};
const between = (src: string, from: string, to: string) => {
  const a = src.indexOf(from);
  expect(a, from).toBeGreaterThanOrEqual(0);
  const b = src.indexOf(to, a + from.length);
  return src.slice(a, b < 0 ? undefined : b);
};

// ── S1: правила аудита видят машину депо на строке головной ──────────────────
const veh = (id: string, over: Partial<RuleVehicle> = {}): RuleVehicle => ({
  id, status: "active", fuelType: "diesel", tankLiters: 60, adblueTankLiters: null, batteryKwh: null,
  avgFuelConsumption: 10, avgKwhConsumption: null, avgAdblueConsumption: null, ...over,
});
const period = {
  from: "2026-09-01", to: "2026-09-15", half: "2026-09-H1",
  fromAt: "2026-08-31T22:00:00.000Z", toAt: "2026-09-15T22:00:00.000Z",
};
const baseCtx = (over: Partial<RuleContext>): RuleContext => ({
  period, transactions: [], vehicles: [], statusEvents: {}, handovers: [], holidays: new Map(), intervals: {}, tz: "Europe/Berlin",
  ...over,
});
const tx = {
  txKey: "k1", id: "t1", cardNumber: "700812", cardId: "c1", employeeId: "e1", vehicleId: "veh-depot",
  resolution: "resolved" as const, occurredAt: "2026-09-03T08:00:00Z", occurredLocal: "2026-09-03T10:00",
  liters: 90, product: "diesel" as const, priceId: "p1",
};

describe("S1: построчные правила видят машину депо, правила периода — нет", () => {
  it("90 л в бак машины депо на 60 л — A2 hard в головной (раньше молчало: машины не было в выборке)", () => {
    const silent = runRules(baseCtx({ transactions: [tx] }), DEFAULT_AUDIT_SETTINGS);
    expect(silent.some((f) => f.rule === "A2" && f.severity === "hard")).toBe(false);
    const found = runRules(baseCtx({ transactions: [tx], transactionVehicles: [veh("veh-depot")] }), DEFAULT_AUDIT_SETTINGS);
    expect(found.some((f) => f.rule === "A2" && f.severity === "hard" && f.vehicleId === "veh-depot")).toBe(true);
  });

  it("машина депо в ремонте в момент заправки — A7", () => {
    const f = runRules(
      // Статус — по записанному событию до заправки, не по нынешнему (решение владельца 08.12).
      baseCtx({
        transactions: [tx],
        transactionVehicles: [veh("veh-depot", { status: "in_maintenance" })],
        statusEvents: { "veh-depot": [{ createdAt: "2026-09-02T08:00:00Z", previousStatus: "active", newStatus: "in_maintenance" }] },
      }),
      DEFAULT_AUDIT_SETTINGS,
    );
    expect(f.some((x) => x.rule === "A7" && x.vehicleId === "veh-depot")).toBe(true);
  });

  it("правила периода по машине «только из заправок» молчат — период считается по машинам прохода (без двойных N/K)", () => {
    // С 230 проход один на компанию, и машины всех локаций идут в `vehicles`; роль
    // `transactionVehicles` (только построчные правила) движок сохраняет.
    const iv = { from: "2026-09-01T00:00:00Z", to: "2026-09-14T00:00:00Z", km: -5, days: 13, byProduct: [] };
    const f = runRules(
      baseCtx({ transactionVehicles: [veh("veh-depot")], intervals: { "veh-depot": [iv] } as unknown as RuleContext["intervals"] }),
      DEFAULT_AUDIT_SETTINGS,
    );
    expect(f.filter((x) => ["P", "N", "A11", "K"].includes(x.rule))).toEqual([]);
    // Та же машина как машина ЛОКАЦИИ — P есть: молчание выше именно от роли, а не от данных.
    const own = runRules(
      baseCtx({ vehicles: [veh("veh-depot")], intervals: { "veh-depot": [iv] } as unknown as RuleContext["intervals"] }),
      DEFAULT_AUDIT_SETTINGS,
    );
    expect(own.some((x) => x.rule === "P")).toBe(true);
  });

  it("движок: машины и их данные — по локациям компании, топливо и находки — в голове (230)", () => {
    const src = read("src/lib/fuel-audit/findings-server.ts");
    const body = between(src, "export async function recomputeFindings(", "export async function recomputeFindingsQuietly(");
    // Вход — любая локация; проход один на компанию, под головой.
    expect(body).toContain("const head = await fuelHeadOf(orgId)");
    for (const table of ["vehicles", "vehicle_status_events", "vehicle_assignments", "vehicle_odometer_entries", "vehicle_handovers", "employees", "tour_settings"]) {
      const at = body.indexOf(`db.from("${table}")`);
      expect(at, table).toBeGreaterThanOrEqual(0);
      expect(body.slice(at, at + 400), table).toContain('.in("organization_id", companyIds)');
    }
    for (const table of ["fuel_transactions", "fuel_audit_findings", "fuel_audit_settings"]) {
      const at = body.indexOf(`db.from("${table}")`);
      expect(at, table).toBeGreaterThanOrEqual(0);
      expect(body.slice(at, at + 200), table).toContain('.eq("organization_id", head)');
    }
    // План пробега собирает чистая сборка: тур — машине, на которой ехал, плюс норма без тура.
    expect(body).toContain("buildPlanDays(");
    expect(body).not.toContain("driverDaysForVehicle(");
    // Запись находок — только голова; «заправок машин в других локациях» больше нет.
    expect(body).toContain('upsert(part, { onConflict: "organization_id,dedupe_key" })');
    expect(body).toContain("findingRow(head, f,");
    expect(body).not.toContain("fuelOfVehiclesElsewhere");
  });

  it("веера по соседним локациям нет: один проход по голове и есть вся компания (230)", () => {
    // До 230 после прохода досчитывались локации, чьи машины стоят в заправках, — один
    // уровень. Теперь это повтор той же работы: находки всей фирмы в голове.
    const src = read("src/lib/fuel-audit/findings-server.ts");
    const quiet = between(src, "export async function recomputeFindingsQuietly(", "\n}\n");
    expect(quiet).not.toContain("siblings");
    // Один вызов прохода; подсказка о документе и «закрытые не трогать» едут в нём же (§ 3.7).
    expect(quiet.match(/recomputeFindings\(/g)).toHaveLength(1);
    expect(quiet).toContain("await recomputeFindings(orgId, tz, { halves: opts.halves, reopenHint: opts.reopenHint, skipClosed: opts.skipClosed })");
    const recompute = read("src/lib/fuel-audit/recompute-server.ts");
    expect(recompute).not.toContain("recomputeSiblings");
    expect(recompute).toContain("fuelHeadOf(orgId)");
  });
});

// ── S3: предпросмотр счёта знает карты компании ─────────────────────────────
describe("S3: предпросмотр счёта Hoyer — карты компании, как у выписки и резолвера", () => {
  it("buildPlan счёта берёт loadCompanyCards, а не таблицу карт своей локации", () => {
    const src = read("src/lib/actions/fuel-invoices.ts");
    const plan = between(src, "async function buildPlan(", "/** Откат всего счёта");
    expect(plan).toContain("loadCompanyCards(fuelOrg)");
    expect(plan).not.toContain('from("fuel_cards")');
  });
});

// ── S7 / T1: подписи в головной ─────────────────────────────────────────────
describe("S7/T1: подписи машины, водителя и карты из депо", () => {
  it("пустое встраивание дочитывается, встроенное RLS не трогается", () => {
    const rows = [
      { vehicle_id: "v1", employee_id: "e1", vehicle: null, employee: null },
      { vehicle_id: "v2", employee_id: null, vehicle: { plate_number: "B-2" }, employee: null },
    ];
    expect(missingLabelIds(rows)).toEqual({ vehicles: ["v1"], employees: ["e1"] });
    const labels = parseCompanyLabels({
      // Функция отдаёт и fleet_number — подпись его не берёт (23.10).
      vehicles: [{ id: "v1", fleet_number: "12", plate_number: "S-12" }, { id: "v2", fleet_number: "X", plate_number: "X" }],
      employees: [{ id: "e1", full_name: "Anna", archive_reason: null }],
      cards: [],
    });
    const out = applyLabels(rows, labels);
    expect(out[0].vehicle).toEqual({ plate_number: "S-12" });
    expect(out[0].employee).toEqual({ full_name: "Anna" });
    expect(out[1].vehicle).toEqual({ plate_number: "B-2" });
  });

  it("мусорный ответ функции — пустые подписи, а не падение страницы", () => {
    expect(parseCompanyLabels(null).vehicles.size).toBe(0);
    expect(parseCompanyLabels({ vehicles: "x" }).vehicles.size).toBe(0);
  });

  it("список заправок, карточка заправки и её соседи — с подписями компании", () => {
    const q = read("src/lib/fuel-audit/query.ts");
    expect(between(q, "export async function getTransactionsWith(", "export async function getTransactions(")).toContain("withCompanyLabels(");
    const card = between(q, "export async function getTransactionCard(", "export async function getLastStatement(");
    expect(card.match(/withCompanyLabels\(/g)?.length).toBe(2);
    // «В этот день карта передана» — журнал карты едет с картой: функцией компании.
    expect(card).toContain('rpc("fuel_card_handover_on_day"');
    expect(card).not.toContain('from("fuel_card_handovers")');
  });

  it("находки аудита и выгрузка аудита дочитывают машины, карты и водителей депо", () => {
    const fq = read("src/lib/fuel-audit/findings-query.ts");
    expect(between(fq, "export async function getSubjectLabels(", "export async function getAuditSettings(")).toContain("companyLabels(");
    const ex = read("src/lib/fuel-audit/audit-export-server.ts");
    const load = between(ex, "export async function loadAuditExport(", "\n}\n");
    expect(load).toContain("companyLabels(db, orgId,");
    expect(load).toContain("employees: employeeIds.filter");
  });

  it("ручная привязка: список и проверка — парк компании, машина депо подписана локацией", () => {
    const q = read("src/lib/fuel-audit/query.ts");
    expect(between(q, "export async function getVehicleOptions(", "export type VehicleOptionRow")).toContain('rpc("fuel_company_vehicles"');
    const opts = vehicleOptionsFrom("main", [
      // Порядок — по госномеру (23.10, `comparePlates`): B-2 раньше B-10.
      { id: "b", plate_number: "S-12", organization_id: "sued", location: "Depot Süd" },
      { id: "a", plate_number: "B-10", organization_id: "main", location: "GLS" },
      { id: "c", plate_number: "B-2", organization_id: "main", location: "GLS" },
      // 230: ушла в архив в день заправки или позже — в списке, но после действующих.
      { id: "d", plate_number: "B-1", organization_id: "main", location: "GLS", is_archived: true },
    ]);
    expect(opts.map((o) => o.id)).toEqual(["c", "a", "d", "b"]);
    expect(opts[3].location).toBe("Depot Süd");
    expect(opts[0].location).toBeNull();
    expect(opts.map((o) => o.is_archived)).toEqual([false, false, true, false]);
    const act = read("src/lib/actions/fuel-transactions.ts");
    const override = between(act, "export async function overrideVehicle(", "export async function voidTransaction(");
    expect(override).toContain('rpc("fuel_company_vehicles"');
    expect(override).not.toContain('from("vehicles")');
  });
});

// ── E1 → 230: повторная загрузка ловится в голове ──────────────────────────
// До 230 выписка, уже загруженная в соседней локации, отказывала с её именем
// (`fuel_company_statement_check`). С 230 выписки всех локаций лежат в голове, и повтор из
// любого депо ловят отпечаток файла и номер счёта там же; «в локации …» не бывает.
describe("E1/230: выписка фирмы одна — повтор из любой локации ловится в голове", () => {
  it("сверки «в другой локации» больше нет: ни функции в коде, ни кода ошибки на экране", () => {
    expect("companyDuplicate" in companyCheck).toBe(false);
    expect("companyDuplicateFrom" in companyCheck).toBe(false);
    for (const file of ["src/lib/actions/fuel-statements.ts", "src/lib/actions/fuel-invoices.ts", "src/lib/fuel-audit/company-check.ts"]) {
      expect(read(file), file).not.toContain('rpc("fuel_company_statement_check"');
    }
    expect(read("src/components/fuel-audit/statement-import.tsx")).not.toContain("fuelStatementInOtherLocation");
  });

  it("выписка и счёт: проверка повтора — под головой, и в предпросмотре, и в загрузке — до плана", () => {
    for (const [file, previewFn, importFn] of [
      ["src/lib/actions/fuel-statements.ts", "export async function previewStatement(", "export async function importStatement("],
      ["src/lib/actions/fuel-invoices.ts", "export async function previewInvoice(", "export async function importInvoice("],
    ] as const) {
      const src = read(file);
      for (const fn of [previewFn, importFn]) {
        const body = between(src, fn, "\n}\n");
        expect(body, `${file} ${fn}`).toContain("const fuelOrg = fuelOrgId(session)");
        const dup = body.indexOf("alreadyLoaded(fuelOrg, file.sha)");
        expect(dup, `${file} ${fn}`).toBeGreaterThan(0);
        expect(dup, `${file} ${fn}`).toBeLessThan(body.indexOf("buildPlan(fuelOrg, parsed)"));
        expect(body, `${file} ${fn}`).not.toContain("companyGuard");
      }
    }
    // Номер счёта — тоже в голове: переизданный счёт из депо — тот же счёт фирмы.
    expect(read("src/lib/actions/fuel-invoices.ts")).toContain("invoiceNoLoaded(fuelOrg, parsed.invoiceNo)");
  });

  it("пустые «Заправки» не отсылают в другую локацию; карточка карты отличает «нет в выписках»", () => {
    expect("statementsElsewhere" in companyOverview).toBe(false);
    const o = parseCompanyOverview({ statements: [{ location: "KEP Pilot", self: false, last_at: "2026-09-20T10:00:00Z" }], reset: null });
    expect(companyHasStatements(o)).toBe(true);
    expect(companyHasStatements(parseCompanyOverview(null))).toBe(false);
    const page = read("src/app/(app)/fuel/transactions/page.tsx");
    expect(page).not.toContain("statementsElsewhere");
    expect(page).not.toContain('"fuelEmptyTransactionsElsewhere"');
    const cardPage = read("src/app/(app)/cards/registry/[id]/page.tsx");
    expect(cardPage).toContain("<CardRefuelsEmpty");
    expect(read("src/components/fuel-audit/card-refuels-empty.tsx")).toContain('"fcNoRefuelsInStatements"');
  });
});

// ── S6: номер карты уникален по компании ────────────────────────────────────
describe("S6: живую карту с номером из другой локации компании не завести", () => {
  const cards = [
    { organization_id: "sued", provider: "Hoyer", card_number: "700812", status: "active" },
    { organization_id: "sued", provider: "Hoyer", card_number: "700900", status: "archived" },
    { organization_id: "main", provider: "Hoyer", card_number: "700111", status: "active" },
  ];
  it("провайдер без учёта регистра, пробелы по краям, архивные и своя локация не в счёт", () => {
    expect(cardNumberElsewhere(cards, "main", "hoyer", " 700812 ")).toBe(true);
    expect(cardNumberElsewhere(cards, "main", "Hoyer", "700900")).toBe(false);
    expect(cardNumberElsewhere(cards, "main", "Hoyer", "700111")).toBe(false);
    expect(cardNumberElsewhere(cards, "main", "DKV", "700812")).toBe(false);
  });

  it("addCard и импорт карт отказывают по компании до вставки", () => {
    const cardsTs = read("src/lib/actions/cards.ts");
    const add = between(cardsTs, "export async function addCard(", "export async function updateCard(");
    const check = add.indexOf("cardNumberElsewhere(await loadCompanyCards(orgId)");
    expect(check).toBeGreaterThan(0);
    expect(check).toBeLessThan(add.indexOf('.from("fuel_cards")'));
    expect(add).toContain('"errCardNumberInOtherLocation"');
    const imp = read("src/lib/actions/import.ts");
    const section = between(imp, "async function importCardsSection(", "\n}\n");
    expect(section).toContain("loadCompanyCards(orgId)");
    expect(section.match(/cardNumberElsewhere\(companyCards,/g)?.length).toBe(2);
  });
});

describe("S6: номер становится живым не только заведением — та же проверка по компании", () => {
  const cardsTs = read("src/lib/actions/cards.ts");

  it("общий помощник читает карты компании и не пишет вслепую при сбое чтения", () => {
    const helper = between(read("src/lib/fuel-audit/company-check.ts"), "export async function companyCardNumberTaken(", "\n}\n");
    expect(helper).toContain("cardNumberElsewhere(await loadCompanyCards(orgId)");
    expect(helper).toContain("return undefined;");
  });

  it("updateCard: при смене номера или провайдера — отказ до записи", () => {
    const upd = between(cardsTs, "export async function updateCard(", "export async function setCardStatus(");
    const check = upd.indexOf("companyCardNumberTaken(");
    expect(check).toBeGreaterThan(0);
    expect(check).toBeLessThan(upd.indexOf(".update({"));
    expect(upd).toContain('"errCardNumberInOtherLocation"');
    expect(upd).toContain("taken === undefined");
  });

  it("setCardStatus: возврат из архива — отказ до записи", () => {
    const st = between(cardsTs, "export async function setCardStatus(", "\n}\n");
    const check = st.indexOf("companyCardNumberTaken(");
    expect(check).toBeGreaterThan(0);
    expect(check).toBeLessThan(st.indexOf(".update("));
    expect(st).toMatch(/current\.status === "archived" && status !== "archived"/);
    expect(st).toContain('"errCardNumberInOtherLocation"');
  });

  it("откат импорта: старый номер из снимка проверяется до возврата строки", () => {
    const src = read("src/lib/actions/import-archive.ts");
    const branch = between(src, "const touchesNumber = isCard", "const outcome = rowWrite(");
    const check = branch.indexOf("companyCardNumberTaken(");
    expect(check).toBeGreaterThan(0);
    expect(check).toBeLessThan(branch.indexOf(".update(restPatch)"));
    // В errors — ключ словаря целиком: экран переводит errors[0] через t().
    expect(branch).toContain('errors.push(taken ? "errCardNumberInOtherLocation" : "error")');
  });

  it("архивная карта в другой локации возврату не мешает, живая — мешает", () => {
    const company = [
      { organization_id: "depot", provider: "Hoyer", card_number: "700812", status: "archived" },
      { organization_id: "depot", provider: "Hoyer", card_number: "700813", status: "blocked" },
    ];
    expect(cardNumberElsewhere(company, "head", "Hoyer", "700812")).toBe(false);
    expect(cardNumberElsewhere(company, "head", "Hoyer", "700813")).toBe(true);
  });
});

// ── S11 → 230: обнуление — уровня компании ──────────────────────────────────
// До 230 после обнуления головной пересчитывались находки депо (они читали заправки его
// машин из головы). С 230 находки всей фирмы лежат в голове и снимаются вместе с её
// заправками — пересчитывать «соседей» нечего.
describe("S11/230: обнуление топлива — компания целиком, без пересчёта соседей", () => {
  it("resetFuelData снимает топливо головы и не зовёт пересчёт локаций", () => {
    const reset = between(read("src/lib/actions/platform.ts"), "export async function resetFuelData(", "\n}\n");
    expect(reset).toContain("fuelResetScope(admin, orgId)");
    expect(reset).toContain("wipe(table, head, extra)");
    expect(reset).not.toContain("recomputeCompanySiblingsQuietly");
  });
});

// ── S10: плашка «обнулено» — событие компании ───────────────────────────────
describe("S10: обнуление головной объяснено и в депо", () => {
  const now = new Date("2026-09-28T10:00:00Z");
  it("230: обнуление — всей фирмы, плашка без «в локации …» откуда бы ни смотрели", () => {
    // До 230 плашка называла локацию, где обнулили; теперь обнуляется общее топливо фирмы.
    expect(resetNoticeOf(parseCompanyOverview({ statements: [], reset: { at: "2026-09-27T10:00:00Z", location: "KEP Pilot", self: false } }), now))
      .toEqual({ at: "2026-09-27T10:00:00Z", location: null });
    expect(resetNoticeOf(parseCompanyOverview({ reset: { at: "2026-09-27T10:00:00Z", location: "Depot", self: true } }), now)?.location).toBeNull();
    expect(resetNoticeOf(parseCompanyOverview({ reset: { at: "2026-07-01T10:00:00Z", location: "GLS", self: false } }), now)).toBeNull();
  });

  it("плашка читает обзор компании, а не журнал своей локации", () => {
    const src = read("src/lib/fuel/reset-notice.ts");
    expect(src).toContain("getCompanyFuelOverview(orgId)");
    expect(src).not.toContain("readEntityEvents");
  });
});

// ── Миграция 201: новые чтения узкие ────────────────────────────────────────
describe("201: новые чтения по компании — definer, право «Топливо» здесь, граница компании", () => {
  const fns = ["fuel_company_labels", "fuel_card_handover_on_day", "fuel_company_vehicles", "fuel_company_statement_check", "fuel_company_overview"];

  it.each(fns)("%s: security definer, отказ без права, компания от локации вызова, закрыт от public/anon", (name) => {
    const fn = fnBody(name);
    expect(fn).toMatch(/security definer/);
    expect(fn).toMatch(/set search_path = public/);
    expect(fn).toContain("raise exception 'forbidden'");
    expect(fn).toMatch(/coalesce\(o\.parent_id, o\.id\)/);
    expect(sql).toMatch(new RegExp(`revoke all on function public\\.${name}\\([^)]*\\) from public, anon;`));
  });

  it("чтения — с правом «Топливо: просмотр», сверки и список машин — с правом записи", () => {
    for (const name of ["fuel_company_labels", "fuel_card_handover_on_day", "fuel_company_overview"]) {
      expect(fnBody(name), name).toContain("public.module_org_ids('fuel')");
      expect(fnBody(name), name).toContain("public.member_org_ids()");
    }
    for (const name of ["fuel_company_vehicles", "fuel_company_statement_check"]) {
      expect(fnBody(name), name).toContain("public.edit_org_ids('fuel')");
    }
  });

  it("подписи — только uuid, на которые ссылаются заправки или находки самой локации", () => {
    const fn = fnBody("fuel_company_labels");
    expect(fn).toContain("t.organization_id = p_org");
    expect(fn).toContain("f.organization_id = p_org");
    // Причина архива — только «удалён по DSGVO», остальные причины кадровые.
    expect(fn).toContain("case when e.archive_reason = 'DSGVO Art. 17'");
  });

  it("сверка загрузки отвечает про ДРУГИЕ локации и числом, строки не отдаёт", () => {
    const fn = fnBody("fuel_company_statement_check");
    expect(fn).toContain("s.organization_id <> p_org");
    expect(fn).toContain("t.organization_id <> p_org");
    expect(fn).not.toMatch(/jsonb_agg/);
  });

  it("З5: заправки карт без предела строк — только окном не длиннее квартала", () => {
    const fn = fnBody("fuel_card_refuels");
    expect(fn).toContain("raise exception 'bad_window'");
    expect(fn).toMatch(/p_limit is null and \(/);
  });
});

// ── Аналитика и «Расход по группам»: расход машины депо по выписке фирмы ─────

describe("Аналитика/группы: заправки машин депо — из головы, без двойного счёта (230)", () => {
  it("экран и выгрузка читают заправки фирмы в голове и не дочитывают «из других локаций»", () => {
    // До 230 свои строки складывались со строками функции `fuel_vehicle_refuels_elsewhere`.
    // С 230 функция отдаёт строки ИЗ ГОЛОВЫ — те же, что уже прочитаны: сложение удвоило бы
    // расход. Модуль-помощник удалён, и вернуть его вызов сторож не даст.
    expect(existsSync("src/lib/fuel-audit/company-fuel.ts")).toBe(false);
    for (const file of ["src/lib/fuel-audit/analytics-query.ts", "src/lib/fuel-audit/groups-export-server.ts"]) {
      const src = read(file);
      expect(src, file).not.toContain("vehicleRefuelsElsewhere(");
      expect(src, file).not.toContain('rpc("fuel_vehicle_refuels_elsewhere"');
      const at = src.indexOf('.from("fuel_transactions")');
      expect(at, file).toBeGreaterThan(0);
      expect(src.slice(at, at + 300), file).toContain('.eq("organization_id", head)');
    }
  });

  it("функция 201: только машины локации, только ДРУГИЕ локации компании, окно ограничено (история)", () => {
    const fn = fnBody("fuel_vehicle_refuels_elsewhere");
    expect(fn).toMatch(/security definer/);
    expect(fn).toContain("v.organization_id = p_org");
    expect(fn).toContain("t.organization_id <> p_org");
    expect(fn).toContain("o.id = v_company or o.parent_id = v_company");
    expect(fn).toContain("t.voided_at is null");
    expect(fn).toContain("interval '550 days'");
    expect(fn).toContain("public.module_org_ids('fuel')");
    expect(sql).toMatch(/revoke all on function public\.fuel_vehicle_refuels_elsewhere\([^)]*\) from public, anon;/);
  });

  it("находки: заправки машин депо — в том же проходе по голове, «где лежат его заправки» не ищем", () => {
    const src = read("src/lib/fuel-audit/findings-server.ts");
    expect(src).not.toContain("fuelElsewhere");
    expect(src).toContain("const head = await fuelHeadOf(orgId)");
  });
});
