// scripts/seed-fuel-months.ts — аудит топлива по месяцам в сиде пилота (спек § 6 «Сид»).
//
// Зачем: экран /fuel/audit показывает месяц в одном из восьми состояний, и каждое должно быть
// видно после `npm run db:reset` + сид, иначе QA и владелец проверяют только то, что случайно
// оказалось в данных. Раскладка по месяцам — `PILOT_MONTH_PLAN` (src/lib/fuel-audit/seed-months.ts),
// тест рядом гоняет её через настоящие правила статуса.
//
//   месяц           состояние         как получено
//   ──────────────  ────────────────  ──────────────────────────────────────────────────────────
//   сегодня − 8, 7  до начала аудита  выписка с заправками, без счетов
//   сегодня − 6     проверено         обе половины со счётом ровно в ноль, находки решены,
//                                     `closed` от обычного сотрудника с правом «Топливо: запись»
//   сегодня − 5     открыт снова      то же и после `closed` — системное `reopened`/`new_invoice`
//   сегодня − 4     готов             всё чисто, месяц не закрывали
//   сегодня − 3     нет заправок      ничего (ни выписки, ни счёта, ни находок)
//   сегодня − 2     в работе          счета есть, но вторая половина не сходится на 6,40 €;
//                                     открытые hard (A2) и soft (A3)
//   сегодня − 1     ждёт счёт         хвост на каждом шаге: вторая половина без счёта; карта без
//                                     держателя (A9); машина с заправкой и без единого показания;
//                                     открытые hard (A2) и soft (A3)
//   сегодня         идёт месяц        календарь
//
// Находки не вставляются руками: это тот же `recomputeFindings`, что после загрузки выписки.
// Руками пишутся только РЕШЕНИЯ по находкам «чистых» месяцев (статус ok / violation с заметкой)
// и события журнала месяца — служебным ключом, поэтому системное `reopened` вставляется прямо.
//
// Новые `fuel_entries` не создаются. Разнородные строки вставляются отдельными запросами:
// PostgREST в пакете подставляет NULL там, где в строке нет ключа (AGENTS.md).
import type { SupabaseClient } from "@supabase/supabase-js";
import { createHash, randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { addDays } from "../src/lib/fuel-audit/period";
import { findingMonth, monthHalves, type MonthCloseDetails, type MonthKey } from "../src/lib/fuel-audit/month";
import { localToUtcIso } from "../src/lib/fuel-audit/normalize";
import { pilotAuditStart, pilotMonths, weekdayWithin, type SeedMonth } from "../src/lib/fuel-audit/seed-months";

const TZ = "Europe/Berlin";
const PROVIDER = "hoyer";
const ACTOR_EMAIL = "eval@kepwise.local"; // обычный сотрудник: «Топливо: запись», не владелец
const UNBOUND_CARD = "7008 4412 0008"; // активная карта без держателя (блок карт в seed-pilot.ts)
const BARE_PLATE = "B-IMP 0001"; // машина из импорта: без показаний пробега (блок обхода одометра)
const CHUNK = 200;

const round2 = (n: number) => Math.round(n * 100) / 100;
const pad = (n: number) => String(n).padStart(2, "0");

/** Сегодня в поясе фирмы: «sv-SE» печатает ровно ГГГГ-ММ-ДД. */
function todayBerlin(): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: TZ }).format(new Date());
}

type FleetUnit = { cardId: string; cardNumber: string; holderId: string; vehicleId: string };

type FillMode = "bound" | "unbound" | "override";
type Fill = {
  month: MonthKey;
  half: 1 | 2;
  day: string;
  time: string;
  unit: FleetUnit;
  liters: number;
  mode: FillMode;
  /** Для `override`: машина, на которую человек указал заправку. */
  overrideVehicleId?: string;
  /** Для `unbound`: карта без держателя. */
  card?: { id: string; number: string };
};

type TxRow = Record<string, unknown> & { occurred_local: string; liters: number };

async function must<T>(p: PromiseLike<{ data: T; error: { message: string } | null }>, what: string): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(`fuel months seed: ${what}: ${error.message}`);
  return data;
}

async function insertChunks(supabase: SupabaseClient, table: string, rows: Record<string, unknown>[]) {
  for (let i = 0; i < rows.length; i += CHUNK) {
    const { error } = await supabase.from(table).insert(rows.slice(i, i + CHUNK));
    if (error) throw new Error(`fuel months seed: insert ${table}: ${error.message}`);
  }
}

/** Страницы по 1000: PostgREST молча обрезает длиннее (AGENTS.md). */
async function readPaged<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>, what: string): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await page(from, from + 999);
    if (error) throw new Error(`fuel months seed: read ${what}: ${error.message}`);
    out.push(...(data ?? []));
    if ((data ?? []).length < 1000) return out;
  }
}

let hooksReady = false;
/**
 * Модули приложения тянут «server-only» и next/headers — подменяем только эти два пакета, как
 * это делает `npm run qa:demo`. Нужен Node ≥ 22.15 (registerHooks); без него пересчёт находок
 * из сида невозможен — лучше громкая ошибка, чем сид без находок, выглядящий целым.
 */
async function ensureServerStubs() {
  if (hooksReady) return;
  const nodeModule = await import("node:module");
  type ResolveResult = { url: string; shortCircuit?: boolean; format?: string };
  type ResolveHook = (specifier: string, context: unknown, next: (s: string, c: unknown) => ResolveResult) => ResolveResult;
  const { registerHooks } = nodeModule as unknown as { registerHooks?: (hooks: { resolve: ResolveHook }) => void };
  if (typeof registerHooks !== "function") {
    throw new Error("fuel months seed: нужен Node >= 22.15 (module.registerHooks) для пересчёта находок из сида");
  }
  const stubs: Record<string, string> = {
    "server-only": pathToFileURL(resolve(process.cwd(), "scripts/qa-demo/server-only.cjs")).href,
    "next/headers": pathToFileURL(resolve(process.cwd(), "scripts/qa-demo/next-headers.cjs")).href,
  };
  registerHooks({
    resolve(specifier, context, next) {
      const stub = stubs[specifier];
      if (stub) return { url: stub, shortCircuit: true, format: "commonjs" };
      return next(specifier, context);
    },
  });
  hooksReady = true;
}

export async function seedFuelMonths(
  supabase: SupabaseClient,
  orgId: string,
  userIdByEmail: ReadonlyMap<string, string>,
) {
  const today = todayBerlin();
  const months = pilotMonths(today);
  const auditStart = pilotAuditStart(today);

  // Повторный запуск на той же базе: журнал месяцев пишется последним — он есть, значит засеяно.
  const { count: seeded } = await supabase
    .from("fuel_audit_month_events")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", orgId);
  if (seeded) {
    console.log("Fuel months already seeded");
    return;
  }
  // Журнала нет, а выписки сида есть — прошлый запуск оборвался посередине: повторная вставка
  // упала бы на уникальном file_sha256. Говорим прямо, что делать.
  const { count: partial } = await supabase
    .from("fuel_statements")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", orgId)
    .or("file_name.like.Hoyer_Umsatzliste_%,file_name.like.Hoyer_Rechnung_SEED-%");
  if (partial) {
    throw new Error("fuel months seed: найден частичный засев месяцев топлива (выписки есть, журнала нет) — выполни db:reset");
  }

  const { data: ownerRow } = await supabase
    .from("organization_members")
    .select("user_id")
    .eq("organization_id", orgId)
    .eq("is_owner", true)
    .maybeSingle();
  const ownerId = ownerRow?.user_id as string | undefined;
  const actorId = userIdByEmail.get(ACTOR_EMAIL);
  if (!ownerId) throw new Error("fuel months seed: owner not found");
  // Без запасного «владелец»: «закрыл обычный сотрудник» молча стало бы «закрыл владелец».
  if (!actorId) throw new Error(`fuel months seed: пользователь ${ACTOR_EMAIL} не найден — месяцы закрывает обычный сотрудник`);

  // ── Кто заправляется: три карты с держателями и их дизельные машины с баком ──
  const cards = await must(
    supabase.from("fuel_cards").select("id, card_number, current_holder_id")
      .eq("organization_id", orgId).eq("status", "active").not("current_holder_id", "is", null)
      .order("card_number"),
    "cards",
  );
  const vehicles = await must(
    supabase.from("vehicles").select("id, plate_number, assigned_employee_id, fuel_type, tank_liters")
      .eq("organization_id", orgId).eq("is_archived", false).order("fleet_number").limit(200),
    "vehicles",
  );
  const fleet: FleetUnit[] = [];
  for (const c of cards ?? []) {
    const v = (vehicles ?? []).find((x) =>
      x.assigned_employee_id === c.current_holder_id && x.fuel_type === "diesel" && x.tank_liters != null);
    if (v) fleet.push({ cardId: c.id as string, cardNumber: c.card_number as string, holderId: c.current_holder_id as string, vehicleId: v.id as string });
    if (fleet.length === 3) break;
  }
  if (fleet.length < 3) {
    throw new Error(`fuel months seed: нужны 3 карты с держателем и дизельной машиной с баком, найдено ${fleet.length}`);
  }
  const unbound = await must(
    supabase.from("fuel_cards").select("id, card_number").eq("organization_id", orgId)
      .eq("card_number", UNBOUND_CARD).is("current_holder_id", null).maybeSingle(),
    "unbound card",
  );
  if (!unbound) throw new Error(`fuel months seed: карта без держателя ${UNBOUND_CARD} не найдена`);

  // Машина без единого показания: заправка на неё — хвост шага «Пробег».
  const bare = (vehicles ?? []).find((v) => v.plate_number === BARE_PLATE);
  let bareVehicleId: string | null = null;
  if (bare) {
    const { count } = await supabase.from("vehicle_odometer_entries")
      .select("id", { count: "exact", head: true }).eq("vehicle_id", bare.id as string);
    if (!count) bareVehicleId = bare.id as string;
  }
  if (!bareVehicleId) console.warn(`fuel months seed: ${BARE_PLATE} не найдена или с показаниями — на шаге «Пробег» хвоста не будет`);

  // ── Станции (те же, что в блоке заправок seed-pilot.ts; upsert по ключу выписки) ──
  const { error: stErr } = await supabase.from("fuel_stations").upsert([
    { organization_id: orgId, provider: PROVIDER, name_raw: "Hoyer Automatenstation - Am Golfplatz, 14979 Großbeeren", short_name: "Großbeeren", address: "Am Golfplatz", postal_code: "14979", city: "Großbeeren", is_partner: false },
    { organization_id: orgId, provider: PROVIDER, name_raw: "Sprint Tankstelle (AP) - Chausseestr. 1, 15745 Wildau", short_name: "Wildau", address: "Chausseestr. 1", postal_code: "15745", city: "Wildau", is_partner: true },
  ], { onConflict: "organization_id,provider,name_raw" });
  if (stErr) throw new Error(`fuel months seed: stations: ${stErr.message}`);
  const stations = await must(
    supabase.from("fuel_stations").select("id, short_name").eq("organization_id", orgId).eq("provider", PROVIDER).order("short_name"),
    "stations",
  );
  const stationIds = (stations ?? []).map((s) => s.id as string);
  if (stationIds.length === 0) throw new Error("fuel months seed: нет станций");

  // ── Настройки аудита: начало и «счета сверяем» ──
  const { error: setErr } = await supabase.from("fuel_audit_settings").upsert(
    { organization_id: orgId, audit_start_month: `${auditStart}-01`, reconcile_invoices: true },
    { onConflict: "organization_id" },
  );
  if (setErr) throw new Error(`fuel months seed: settings: ${setErr.message}`);

  // ── Заправки по месяцам ──
  const fills: Fill[] = [];
  const fleetCount = (m: SeedMonth) => (m.plan === "before_start" ? 2 : 3);
  for (const m of months) {
    if (m.plan === "empty") continue;
    for (const half of [1, 2] as const) {
      const range = monthHalves(m.month)[half - 1];
      for (let i = 0; i < fleetCount(m); i++) {
        for (let k = 0; k < 2; k++) {
          const want = addDays(range.from, 1 + i * 2 + k * 5);
          fills.push({
            month: m.month, half,
            day: weekdayWithin(range.from, range.to, want),
            time: `${pad(7 + i)}:${pad(10 + k * 25)}`,
            unit: fleet[i],
            liters: Math.round((44 + i * 3.5 + k * 2.5 + (m.back % 4) * 0.7) * 10) / 10,
            mode: "bound",
          });
        }
      }
    }
    const at = (half: 1 | 2, offset: number) => {
      const range = monthHalves(m.month)[half - 1];
      return weekdayWithin(range.from, range.to, addDays(range.from, offset));
    };
    if (m.plan === "in_work") {
      // Первая половина (счёт сходится): долив ниже порога — soft A3, залито больше бака — hard A2.
      fills.push({ month: m.month, half: 1, day: at(1, 12), time: "12:05", unit: fleet[2], liters: 9, mode: "bound" });
      fills.push({ month: m.month, half: 1, day: at(1, 13), time: "12:40", unit: fleet[1], liters: 150, mode: "bound" });
    }
    if (m.plan === "waiting_invoice") {
      // Вторая половина (счёта ещё нет): те же два случая + заправки по карте без держателя (A9)
      // + заправка на машину без показаний, указанная человеком.
      fills.push({ month: m.month, half: 2, day: at(2, 12), time: "12:05", unit: fleet[2], liters: 9, mode: "bound" });
      fills.push({ month: m.month, half: 2, day: at(2, 13), time: "12:40", unit: fleet[1], liters: 150, mode: "bound" });
      for (let n = 0; n < 2; n++) {
        fills.push({
          month: m.month, half: 2, day: at(2, 4 + n), time: `13:${pad(10 + n * 20)}`, unit: fleet[0],
          liters: 41.5 + n * 3, mode: "unbound", card: { id: unbound.id as string, number: unbound.card_number as string },
        });
      }
      if (bareVehicleId) {
        fills.push({
          month: m.month, half: 2, day: at(2, 9), time: "14:20", unit: fleet[0], liters: 38.4,
          mode: "override", overrideVehicleId: bareVehicleId,
        });
      }
    }
  }

  // ── Строки: выписки месяца, счета половин, заправки ──
  const nowIso = new Date().toISOString();
  const statementRows: Record<string, unknown>[] = [];
  const txRows: TxRow[] = [];
  const invoiceRows: Record<string, unknown>[] = [];
  const partRows: Record<string, unknown>[] = [];
  const lateInvoiceNo = new Map<MonthKey, string>();
  const sha = (...parts: string[]) => createHash("sha256").update(`kepwise-seed-months:${parts.join(":")}`).digest("hex");
  let unitPriceSeq = 0;

  for (const m of months) {
    const monthFills = fills.filter((f) => f.month === m.month);
    if (monthFills.length === 0) continue;
    const stmtId = randomUUID();
    const days = monthFills.map((f) => f.day).sort();
    statementRows.push({
      id: stmtId, organization_id: orgId, provider: PROVIDER,
      file_name: `Hoyer_Umsatzliste_${m.month}.xlsx`, file_sha256: sha(orgId, "umsatz", m.month),
      archive_path: null, period_from: days[0], period_to: days[days.length - 1],
      rows_total: monthFills.length, rows_new: monthFills.length, rows_known: 0,
      uploaded_by: ownerId, uploaded_at: localToUtcIso(`${addDays(monthHalves(m.month)[1].to, 2)}T08:30`, TZ),
      source_kind: "umsatzliste_xlsx", invoice_no: "", invoice_date: null, doc_period_from: null, doc_period_to: null,
    });

    // Какие половины закрыты счётом и сходится ли он.
    const invoiced = (half: 1 | 2): "match" | "mismatch" | null => {
      switch (m.plan) {
        case "closed": case "reopened": case "ready": return "match";
        case "in_work": return half === 1 ? "match" : "mismatch";
        case "waiting_invoice": return half === 1 ? "match" : null;
        default: return null;
      }
    };

    const halfRows = new Map<1 | 2, TxRow[]>([[1, []], [2, []]]);
    for (const f of monthFills.sort((a, b) => (a.day + a.time).localeCompare(b.day + b.time))) {
      const local = `${f.day}T${f.time}`;
      const mode = f.mode;
      const card = mode === "unbound" ? f.card! : { id: f.unit.cardId, number: f.unit.cardNumber };
      const vehicleId = mode === "bound" ? f.unit.vehicleId : mode === "override" ? f.overrideVehicleId! : null;
      const row: TxRow = {
        organization_id: orgId, statement_id: stmtId, provider: PROVIDER,
        card_number_raw: card.number, card_label_raw: `SEED ${card.number.slice(-4)}`,
        occurred_local: local, occurred_at: localToUtcIso(local, TZ),
        liters: f.liters, product: "diesel", product_raw: "Diesel",
        pump_amount_gross: round2(f.liters * 1.95),
        station_id: stationIds[unitPriceSeq++ % stationIds.length],
        card_id: card.id,
        employee_id: mode === "unbound" ? null : f.unit.holderId,
        vehicle_id: vehicleId,
        resolution: mode === "unbound" ? "no_holder" : mode === "override" ? "override" : "resolved",
        resolved_at: nowIso,
        vehicle_override_id: mode === "override" ? f.overrideVehicleId! : null,
        override_note: mode === "override" ? "Seed: Fahrzeug von Hand zugeordnet" : "",
        override_by: mode === "override" ? actorId : null,
        override_at: mode === "override" ? nowIso : null,
        price_id: null, net_price: null, net_amount: null,
        voided_at: null, voided_by: null, void_reason: "",
        doc_statement_id: null, doc_net_price: null, doc_net_amount: null, doc_gross_amount: null, doc_vat_rate: null,
      };
      halfRows.get(f.half)!.push(row);
      txRows.push(row);
    }

    for (const half of [1, 2] as const) {
      const kind = invoiced(half);
      const rows = halfRows.get(half)!;
      if (!kind || rows.length === 0) continue;
      const range = monthHalves(m.month)[half - 1];
      const invoiceNo = `SEED-${m.month.replace("-", "")}-${half}`;
      if (half === 2) lateInvoiceNo.set(m.month, invoiceNo);
      const docId = randomUUID();
      const price = round2(1.69 + (m.back % 5) * 0.012);
      let net = 0;
      let gross = 0;
      let liters = 0;
      for (const r of rows) {
        const lineNet = round2(r.liters * price);
        const lineGross = round2(lineNet * 1.19);
        Object.assign(r, {
          doc_statement_id: docId, doc_net_price: price, doc_net_amount: lineNet,
          doc_gross_amount: lineGross, doc_vat_rate: 19,
        });
        net = round2(net + lineNet);
        gross = round2(gross + lineGross);
        liters = round2(liters + r.liters);
      }
      // «Не сходится»: счёт больше наших строк на 6,40 € нетто — дальше допуска в пару центов.
      if (kind === "mismatch") {
        net = round2(net + 6.4);
        gross = round2(gross + round2(6.4 * 1.19));
      }
      const invoiceDate = addDays(range.to, 3);
      statementRows.push({
        id: docId, organization_id: orgId, provider: PROVIDER,
        file_name: `Hoyer_Rechnung_${invoiceNo}.pdf`, file_sha256: sha(orgId, "invoice", invoiceNo),
        archive_path: null, period_from: range.from, period_to: range.to,
        rows_total: rows.length, rows_new: 0, rows_known: rows.length,
        uploaded_by: ownerId, uploaded_at: localToUtcIso(`${invoiceDate}T09:15`, TZ),
        source_kind: "invoice_pdf", invoice_no: invoiceNo, invoice_date: invoiceDate,
        doc_period_from: range.from, doc_period_to: range.to,
      });
      const invoiceId = randomUUID();
      const totals = { net_total: net, gross_total: gross, fee_total: 0, liters_by_product: { diesel: liters } };
      invoiceRows.push({
        id: invoiceId, organization_id: orgId, provider: PROVIDER,
        period_from: range.from, period_to: range.to, invoice_no: invoiceNo, note: "",
        created_by: ownerId, statement_id: docId, source: "invoice_pdf", ...totals,
      });
      partRows.push({ organization_id: orgId, invoice_id: invoiceId, statement_id: docId, invoice_no: invoiceNo, ...totals });
    }
  }

  await insertChunks(supabase, "fuel_statements", statementRows);
  await insertChunks(supabase, "fuel_transactions", txRows);
  await insertChunks(supabase, "fuel_invoices", invoiceRows);
  await insertChunks(supabase, "fuel_invoice_parts", partRows);
  console.log(
    "Fuel months:", months.length, "months planned;", txRows.length, "fuel transactions,",
    statementRows.length, "documents,", invoiceRows.length, "invoices",
  );

  // ── Находки — тем же пересчётом, что после загрузки выписки (по всей истории фирмы) ──
  await ensureServerStubs();
  const { recomputeFindings } = await import("../src/lib/fuel-audit/findings-server");
  const result = await recomputeFindings(orgId, TZ);
  if (result.failed > 0) throw new Error(`fuel months seed: recompute failed rows: ${result.failed}`);
  console.log("Fuel findings recomputed:", JSON.stringify(result));

  // ── Решения по находкам «чистых» месяцев: закрытый месяц не бывает с открытыми хвостами ──
  const cleanMonths = new Set(months.filter((m) => ["closed", "reopened", "ready"].includes(m.plan)).map((m) => m.month));
  const txLocal = new Map(
    (await readPaged<{ id: string; occurred_local: string }>(
      (from, to) => supabase.from("fuel_transactions").select("id, occurred_local")
        .eq("organization_id", orgId).order("id").range(from, to),
      "transactions",
    )).map((t) => [t.id, t.occurred_local]),
  );
  const open = await readPaged<{
    id: string; subject_kind: "transaction" | "vehicle_period" | "card_period";
    transaction_id: string | null; period_from: string | null; details: Record<string, string | number>;
  }>(
    (from, to) => supabase.from("fuel_audit_findings")
      .select("id, subject_kind, transaction_id, period_from, details")
      .eq("organization_id", orgId).eq("status", "open").eq("resolved_gone", false)
      .order("id").range(from, to),
    "findings",
  );
  const byMonth = new Map<MonthKey, string[]>();
  for (const f of open) {
    const month = findingMonth(f, f.transaction_id ? txLocal.get(f.transaction_id) ?? null : null);
    if (!month || !cleanMonths.has(month)) continue;
    byMonth.set(month, [...(byMonth.get(month) ?? []), f.id]);
  }
  let decided = 0;
  const decideAt = new Date().toISOString();
  for (const [month, ids] of [...byMonth].sort()) {
    // Одну находку месяца «открытый» месяц «reopened» оставляет как нарушение с заметкой — чтобы
    // на экране были оба решения, а не только «в порядке».
    const violationId = month === months.find((m) => m.plan === "reopened")?.month && ids.length > 1 ? ids[0] : null;
    for (const [status, note, group] of [
      ["violation", "Mit dem Fahrer besprochen, Verstoß vermerkt", ids.filter((id) => id === violationId)],
      ["ok", "Geprüft, in Ordnung", ids.filter((id) => id !== violationId)],
    ] as const) {
      for (let i = 0; i < group.length; i += CHUNK) {
        const part = group.slice(i, i + CHUNK);
        const { data, error } = await supabase.from("fuel_audit_findings")
          .update({ status, note, status_by: actorId, status_at: decideAt })
          .in("id", part).select("id");
        if (error) throw new Error(`fuel months seed: decide findings: ${error.message}`);
        if ((data ?? []).length !== part.length) throw new Error("fuel months seed: часть решений по находкам не записалась (RLS / ключ)");
        decided += part.length;
      }
    }
  }
  console.log("Fuel findings decided in clean months:", decided);

  // ── Журнал месяца: по одной вставке, в хронологическом порядке (время ставит триггер) ──
  const insertEvent = async (row: Record<string, unknown>) => {
    const { error } = await supabase.from("fuel_audit_month_events").insert({ organization_id: orgId, ...row });
    if (error) throw new Error(`fuel months seed: month event: ${error.message}`);
  };
  // Итог закрытия: ключи — по спеку § 3.3 («сколько машин вне аудита, у скольких расход не
  // посчитан, сколько половин принято»); чистые месяцы закрыты без исключений и принятий.
  const closedDetails: MonthCloseDetails = { excluded: 0, no_consumption: 0, accepted_halves: 0 };
  const closedMonth = months.find((m) => m.plan === "closed")!;
  const reopenedMonth = months.find((m) => m.plan === "reopened")!;
  await insertEvent({ month: `${closedMonth.month}-01`, kind: "closed", reason_code: "manual", reason: "", details: closedDetails, actor_id: actorId });
  await insertEvent({ month: `${reopenedMonth.month}-01`, kind: "closed", reason_code: "manual", reason: "", details: closedDetails, actor_id: actorId });
  await insertEvent({
    month: `${reopenedMonth.month}-01`, kind: "reopened", reason_code: "new_invoice", reason: "",
    details: { doc_no: lateInvoiceNo.get(reopenedMonth.month) ?? "SEED" }, actor_id: null,
  });
  console.log("Fuel month events: closed", closedMonth.month, "· closed + reopened (new_invoice)", reopenedMonth.month);

  // ── Другие фирмы ──
  // «Demo Nord»: ни одной выписки — заглушка «заправок ещё нет», настроек нет вовсе.
  // «GLS Pilot Ost» (связанная фирма): «счета не сверяем».
  const { data: ost } = await supabase.from("organizations").select("id").eq("name", "GLS Pilot Ost").is("parent_id", null).maybeSingle();
  if (ost) {
    const { error } = await supabase.from("fuel_audit_settings").upsert(
      { organization_id: ost.id as string, audit_start_month: `${auditStart}-01`, reconcile_invoices: false },
      { onConflict: "organization_id" },
    );
    if (error) throw new Error(`fuel months seed: Ost settings: ${error.message}`);
    console.log("GLS Pilot Ost: reconcile_invoices = false");
  } else {
    console.warn("fuel months seed: «GLS Pilot Ost» не найдена — фирма со «счета не сверяем» не засеяна");
  }
}
