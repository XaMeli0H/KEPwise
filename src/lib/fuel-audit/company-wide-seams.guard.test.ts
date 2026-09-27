import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { runRules, type RuleContext, type RuleVehicle } from "./rules";
import { DEFAULT_AUDIT_SETTINGS } from "./audit-settings";
import { splitCompanyVehicles } from "./findings-server";
import { applyLabels, missingLabelIds, parseCompanyLabels } from "./company-labels";
import { cardNumberElsewhere, companyDuplicateFrom } from "./company-check";
import { companyHasStatements, parseCompanyOverview, statementsElsewhere } from "./company-overview";
import { vehicleOptionsFrom } from "./query";
import { resetNoticeOf } from "@/lib/fuel/reset-notice";
import { mergeRefuels, parseVehicleRefuels, windowSlices } from "./company-fuel";

/**
 * Топливо по всей компании — стыки после 201 (ревью RC 0.46, блок A1).
 *
 * Решение владельца 28.09: выписку и счёт Hoyer получает ФИРМА, топливо по депо не делится,
 * депо — организации с parent_id. Заправки лежат там, куда загружена выписка, а машины,
 * водители и карты — в депо. Всё, что читалось «по своей локации», на таких строках молчало:
 * правила аудита, подписи, проверка «уже загружено», уникальность номера карты.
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
      baseCtx({ transactions: [tx], transactionVehicles: [veh("veh-depot", { status: "in_maintenance" })] }),
      DEFAULT_AUDIT_SETTINGS,
    );
    expect(f.some((x) => x.rule === "A7" && x.vehicleId === "veh-depot")).toBe(true);
  });

  it("правила периода по машине депо в головной молчат — их считает прогон депо (без двойных N/K)", () => {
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

  it("машины компании делятся на свои и на машины депо, стоящие в заправках", () => {
    const rows = [
      { id: "a", organization_id: "main" },
      { id: "b", organization_id: "sued" },
      { id: "c", organization_id: "sued" },
    ];
    const { own, foreign } = splitCompanyVehicles(rows, "main", new Set(["b"]));
    expect(own.map((v) => v.id)).toEqual(["a"]);
    expect(foreign.map((v) => v.id)).toEqual(["b"]);
  });

  it("движок читает машины, одометр, закрепления, статусы и акты по компании, пишет только в свою", () => {
    const src = read("src/lib/fuel-audit/findings-server.ts");
    const body = between(src, "export async function recomputeFindings(", "export async function recomputeFindingsQuietly(");
    expect(body).toContain("const companyIds = await companyOrgIds(db, orgId)");
    for (const table of ["vehicles", "vehicle_status_events", "vehicle_assignments", "vehicle_odometer_entries", "vehicle_handovers", "employees"]) {
      const at = body.indexOf(`db.from("${table}")`);
      expect(at, table).toBeGreaterThanOrEqual(0);
      expect(body.slice(at, at + 400), table).toContain('.in("organization_id", companyIds)');
    }
    expect(body).toContain("transactionVehicles,");
    expect(body).toContain("fuelOfVehiclesElsewhere(db, otherIds, [...ownIds], window)");
    // Запись находок — только своя организация.
    expect(body).toContain('upsert(part, { onConflict: "organization_id,dedupe_key" })');
    expect(body).toContain("findingRow(orgId, f,");
  });

  it("после прохода досчитываются локации, чьи машины стоят в заправках, — один уровень", () => {
    const src = read("src/lib/fuel-audit/findings-server.ts");
    const quiet = between(src, "export async function recomputeFindingsQuietly(", "\n}\n");
    expect(quiet).toContain("result.siblings");
    expect(quiet).toContain("siblings: false");
  });
});

// ── S3: предпросмотр счёта знает карты компании ─────────────────────────────
describe("S3: предпросмотр счёта Hoyer — карты компании, как у выписки и резолвера", () => {
  it("buildPlan счёта берёт loadCompanyCards, а не таблицу карт своей локации", () => {
    const src = read("src/lib/actions/fuel-invoices.ts");
    const plan = between(src, "async function buildPlan(", "/** Откат всего счёта");
    expect(plan).toContain("loadCompanyCards(orgId)");
    expect(plan).not.toContain('from("fuel_cards")');
  });
});

// ── S7 / T1: подписи в головной ─────────────────────────────────────────────
describe("S7/T1: подписи машины, водителя и карты из депо", () => {
  it("пустое встраивание дочитывается, встроенное RLS не трогается", () => {
    const rows = [
      { vehicle_id: "v1", employee_id: "e1", vehicle: null, employee: null },
      { vehicle_id: "v2", employee_id: null, vehicle: { fleet_number: "2", plate_number: "B-2" }, employee: null },
    ];
    expect(missingLabelIds(rows)).toEqual({ vehicles: ["v1"], employees: ["e1"] });
    const labels = parseCompanyLabels({
      vehicles: [{ id: "v1", fleet_number: "12", plate_number: "S-12" }, { id: "v2", fleet_number: "X", plate_number: "X" }],
      employees: [{ id: "e1", full_name: "Anna", archive_reason: null }],
      cards: [],
    });
    const out = applyLabels(rows, labels);
    expect(out[0].vehicle).toEqual({ fleet_number: "12", plate_number: "S-12" });
    expect(out[0].employee).toEqual({ full_name: "Anna" });
    expect(out[1].vehicle).toEqual({ fleet_number: "2", plate_number: "B-2" });
  });

  it("мусорный ответ функции — пустые подписи, а не падение страницы", () => {
    expect(parseCompanyLabels(null).vehicles.size).toBe(0);
    expect(parseCompanyLabels({ vehicles: "x" }).vehicles.size).toBe(0);
  });

  it("список заправок, готовность, карточка заправки и её соседи — с подписями компании", () => {
    const q = read("src/lib/fuel-audit/query.ts");
    expect(between(q, "export async function getTransactionsWith(", "export async function getTransactions(")).toContain("withCompanyLabels(");
    expect(between(q, "export async function getResolutionRows(", "export type TransactionCardRow")).toContain("withCompanyLabels(");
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
      { id: "b", fleet_number: "12", plate_number: "S-12", organization_id: "sued", location: "Depot Süd" },
      { id: "a", fleet_number: "10", plate_number: "B-10", organization_id: "main", location: "GLS" },
      { id: "c", fleet_number: "2", plate_number: "B-2", organization_id: "main", location: "GLS" },
    ]);
    expect(opts.map((o) => o.id)).toEqual(["c", "a", "b"]);
    expect(opts[2].location).toBe("Depot Süd");
    expect(opts[0].location).toBeNull();
    const act = read("src/lib/actions/fuel-transactions.ts");
    const override = between(act, "export async function overrideVehicle(", "export async function voidTransaction(");
    expect(override).toContain('rpc("fuel_company_vehicles"');
    expect(override).not.toContain('from("vehicles")');
  });
});

// ── E1: повторная загрузка той же выписки в депо ─────────────────────────────
describe("E1: выписка фирмы, уже загруженная в другой локации, — отказ с её именем", () => {
  it("файл, номер счёта или строки в соседней локации — отказ; ничего — пропуск", () => {
    expect(companyDuplicateFrom({ file_location: "GLS Pilot", rows_elsewhere: 0 })).toEqual({ error: "fuelStatementInOtherLocation", location: "GLS Pilot" });
    expect(companyDuplicateFrom({ invoice_location: "GLS Pilot" })?.location).toBe("GLS Pilot");
    expect(companyDuplicateFrom({ rows_elsewhere: 3, rows_location: "GLS Pilot" })?.location).toBe("GLS Pilot");
    expect(companyDuplicateFrom({ rows_elsewhere: 0, rows_location: null })).toBeNull();
    expect(companyDuplicateFrom(null)).toBeNull();
  });

  it("выписка и счёт: проверка по компании и в предпросмотре, и в загрузке — до плана", () => {
    for (const [file, previewFn, importFn] of [
      ["src/lib/actions/fuel-statements.ts", "export async function previewStatement(", "export async function importStatement("],
      ["src/lib/actions/fuel-invoices.ts", "export async function previewInvoice(", "export async function importInvoice("],
    ] as const) {
      const src = read(file);
      for (const fn of [previewFn, importFn]) {
        const body = between(src, fn, "\n}\n");
        const guard = body.indexOf("companyGuard(orgId, file.sha, parsed)");
        expect(guard, `${file} ${fn}`).toBeGreaterThan(0);
        expect(guard, `${file} ${fn}`).toBeLessThan(body.indexOf("buildPlan(orgId, parsed)"));
      }
    }
  });

  it("пустые «Заправки» депо и карточка карты объясняют, где выписки фирмы", () => {
    const o = parseCompanyOverview({ statements: [{ location: "GLS Pilot", self: false, last_at: "2026-09-20T10:00:00Z" }], reset: null });
    expect(statementsElsewhere(o)).toBe("GLS Pilot");
    expect(companyHasStatements(o)).toBe(true);
    expect(statementsElsewhere(parseCompanyOverview({ statements: [{ location: "Depot", self: true, last_at: null }] }))).toBeNull();
    expect(companyHasStatements(parseCompanyOverview(null))).toBe(false);
    const page = read("src/app/(app)/fuel/transactions/page.tsx");
    expect(page).toContain("statementsElsewhere(company)");
    expect(page).toContain('"fuelEmptyTransactionsElsewhere"');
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
    expect(check).toBeLessThan(branch.indexOf(".update(patch)"));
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

// ── S11: обнуление топлива головной — находки депо пересчитаны ───────────────
describe("S11: после обнуления находки других локаций компании пересчитаны", () => {
  it("resetFuelData зовёт пересчёт локаций компании после сноса строк", () => {
    const reset = between(read("src/lib/actions/platform.ts"), "export async function resetFuelData(", "\n}\n");
    const call = reset.indexOf("recomputeCompanySiblingsQuietly(orgId");
    expect(call).toBeGreaterThan(0);
    expect(call).toBeGreaterThan(reset.indexOf("for (const [key, table, extra] of steps)"));
    expect(call).toBeLessThan(reset.indexOf("return { ok: true, counts: deleted }"));
  });

  it("помощник: все другие локации, полный проход, без удаления находок", () => {
    const helper = between(read("src/lib/fuel-audit/findings-server.ts"), "export async function recomputeCompanySiblingsQuietly(", "\n}\n");
    expect(helper).toContain("companyOrgIds(db, orgId)");
    expect(helper).toContain("filter((id) => id !== orgId)");
    // Без halves — полный проход: снесённые строки могли лежать в любой половине.
    expect(helper).toContain("{ siblings: false }");
    expect(helper).not.toContain("halves");
    expect(helper).not.toContain(".delete(");
  });
});

// ── S10: плашка «обнулено» — событие компании ───────────────────────────────
describe("S10: обнуление головной объяснено и в депо", () => {
  const now = new Date("2026-09-28T10:00:00Z");
  it("свежее обнуление другой локации — с её именем, своей — без", () => {
    expect(resetNoticeOf(parseCompanyOverview({ statements: [], reset: { at: "2026-09-27T10:00:00Z", location: "GLS Pilot", self: false } }), now))
      .toEqual({ at: "2026-09-27T10:00:00Z", location: "GLS Pilot" });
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

describe("Аналитика/группы: заправки машин локации из других локаций компании", () => {
  it("экран и выгрузка добавляют строки других локаций к своим — в интервалы расхода", () => {
    for (const [file, own] of [
      ["src/lib/fuel-audit/analytics-query.ts", "mergeRefuels(txs.data, elsewhere)"],
      ["src/lib/fuel-audit/groups-export-server.ts", "mergeRefuels(txRes.data, elsewhere)"],
    ] as const) {
      const src = read(file);
      expect(src, file).toContain("vehicleRefuelsElsewhere(");
      expect(src, file).toContain(own);
    }
  });

  it("длинный «свой период» режется на окна, которые функция примет", () => {
    const w = windowSlices("2025-01-01T00:00:00.000Z", "2026-09-01T00:00:00.000Z");
    expect(w.length).toBe(2);
    expect(w[0].from).toBe("2025-01-01T00:00:00.000Z");
    expect(w[w.length - 1].to).toBe("2026-09-01T00:00:00.000Z");
    expect(windowSlices("2026-02-01T00:00:00Z", "2026-01-01T00:00:00Z")).toEqual([]);
    expect(mergeRefuels([{ vehicle_id: "a", liters: 1, product: "diesel", occurred_at: "x" }], []).length).toBe(1);
    expect(() => parseVehicleRefuels(null)).toThrow();
  });

  it("функция: только машины локации, только ДРУГИЕ локации компании (без двойного счёта), окно ограничено", () => {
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

  it("находки: пересчёт в депо досчитывает и локацию, где лежат заправки его машин", () => {
    const src = read("src/lib/fuel-audit/findings-server.ts");
    expect(src).toContain("...fuelElsewhere.data.map((r) => r.organization_id)");
  });
});
