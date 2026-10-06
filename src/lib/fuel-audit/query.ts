// src/lib/fuel-audit/query.ts — серверные выборки для аудита топлива. Растущие таблицы — только readAll.
//
// Грабля встраивания: у fuel_transactions ДВА внешних ключа на vehicles (vehicle_id и
// vehicle_override_id), поэтому `vehicles(...)` без подсказки PostgREST отвергает (PGRST201).
// Встраиваем по имени ключа.
//
// Топливо одно на фирму (230): каждая функция принимает id ЛЮБОЙ локации компании и сама
// приводит его к голове (`fuelHeadOf`) — там лежат выписки, заправки, станции, цены и итоги
// счетов. Вызывающие (экраны, выгрузки, пересчёт из других модулей) передают свою локацию и
// не обязаны помнить про голову: забытое приведение здесь дало бы пустой экран в депо.
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { authorNames } from "@/lib/auth/authors";
import { compareFleetNumbers } from "@/lib/fleet/sort";
import { addDays } from "./period";
import type { Period } from "./period";
import type { ResolveContext } from "./resolve";
import type { ReadinessTx } from "./readiness";
import { toNum, toNumOrNull } from "./recompute-diff";
import { withCompanyLabels } from "./company-labels";
import { fuelHeadOf } from "./fuel-org-server";
import type { FuelInvoice, FuelPrice, FuelStation, FuelStatement, FuelTransaction } from "@/types/database";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// doc_* (168) — не для показа в списке, а для итогов: `summarize` считает деньги
// строки, подтверждённой счётом, по документу, и без этих трёх колонок период со
// счётом не сошёлся бы ни в нетто, ни в брутто.
const TX_COLUMNS =
  "id, provider, occurred_at, occurred_local, liters, product, pump_amount_gross, net_amount, net_price, price_id, resolution, card_label_raw, card_number_raw, card_id, station_id, vehicle_id, employee_id, voided_at, void_reason, vehicle_override_id, override_note, doc_statement_id, doc_net_amount, doc_gross_amount, " +
  "station:fuel_stations!fuel_transactions_station_id_fkey(short_name, name_raw), " +
  "vehicle:vehicles!fuel_transactions_vehicle_id_fkey(fleet_number, plate_number), " +
  "employee:employees!fuel_transactions_employee_id_fkey(full_name)";

/**
 * Карточке заправки нужны ещё авторы правок и период цены, по которой посчитано нетто;
 * в список эти колонки не тянем. Период берём из самой цены, а не из половинки месяца:
 * цену заводят и на месяц, и на произвольный отрезок — придуманный период был бы ложью.
 */
const TX_CARD_COLUMNS =
  `${TX_COLUMNS}, voided_by, override_by, override_at, ` +
  "price:fuel_prices!fuel_transactions_price_id_fkey(valid_from, valid_to)";

export type TransactionListRow = Pick<
  FuelTransaction,
  | "id" | "provider" | "occurred_at" | "occurred_local" | "liters" | "product" | "pump_amount_gross" | "net_amount" | "net_price"
  | "price_id" | "resolution" | "card_label_raw" | "card_number_raw" | "card_id" | "station_id" | "vehicle_id" | "employee_id"
  | "voided_at" | "void_reason" | "vehicle_override_id" | "override_note"
  | "doc_statement_id" | "doc_net_amount" | "doc_gross_amount"
> & {
  station: { short_name: string; name_raw: string } | null;
  vehicle: { fleet_number: string; plate_number: string } | null;
  employee: { full_name: string } | null;
};

// Без select("*"): в payload страницы уходит только то, что показывают экраны (AGENTS.md).
// Вид источника и номер счёта (168) экрану нужны: без них журнал не отличит счёт от
// выписки — а у них разные откат, срок хранения и подпись строки.
const STATEMENT_COLUMNS =
  "id, provider, file_name, period_from, period_to, rows_total, rows_new, rows_known, uploaded_at, archive_path, " +
  "source_kind, invoice_no, invoice_date, doc_period_from, doc_period_to";
export type StatementRow = Pick<
  FuelStatement,
  | "id" | "provider" | "file_name" | "period_from" | "period_to" | "rows_total" | "rows_new" | "rows_known" | "uploaded_at" | "archive_path"
  | "source_kind" | "invoice_no" | "invoice_date" | "doc_period_from" | "doc_period_to"
>;

const STATION_COLUMNS = "id, provider, name_raw, short_name, address, postal_code, city, is_partner";
export type StationRow = Pick<FuelStation, "id" | "provider" | "name_raw" | "short_name" | "address" | "postal_code" | "city" | "is_partner">;

const PRICE_COLUMNS =
  "id, provider, product, valid_from, valid_to, station_id, net_price, note, " +
  "station:fuel_stations!fuel_prices_station_id_fkey(short_name, name_raw)";
export type PriceWithStation = Pick<FuelPrice, "id" | "provider" | "product" | "valid_from" | "valid_to" | "station_id" | "net_price" | "note">
  & { station: { short_name: string; name_raw: string } | null };

// `source` обязателен: итог из ЗАГРУЖЕННОГО счёта и итог, вписанный руками, — разные
// вещи, и убирать их надо по-разному (первый — только откатом документа, 168).
const INVOICE_COLUMNS = "id, provider, period_from, period_to, invoice_no, net_total, gross_total, note, source";
export type InvoiceRow = Pick<FuelInvoice, "id" | "provider" | "period_from" | "period_to" | "invoice_no" | "net_total" | "gross_total" | "note" | "source">;

/** numeric из PostgREST приходит числом, но защищаемся от строки: суммы не должны склеиваться. */
function normalizeTx(row: TransactionListRow): TransactionListRow {
  return {
    ...row,
    liters: toNum(row.liters),
    // Пусто — это пусто: у строки счёта цены на колонке нет вовсе (168), и `toNum`
    // превратил бы «нет значения» в честный ноль, который молча попал бы в сумму.
    pump_amount_gross: toNumOrNull(row.pump_amount_gross),
    net_amount: toNumOrNull(row.net_amount),
    net_price: toNumOrNull(row.net_price),
    doc_net_amount: toNumOrNull(row.doc_net_amount),
    doc_gross_amount: toNumOrNull(row.doc_gross_amount),
  };
}

function failed(what: string, error: { message: string } | null): void {
  if (error) throw new Error(`fuel-audit ${what}: ${error.message}`);
}

/** Клиент чтения: сессия пользователя или читатель выгрузки (сервисный ключ, см. export-db-server). */
export type FuelDb = Awaited<ReturnType<typeof createClient>>;

/**
 * Заправки за период чужим клиентом. Отдельно от `getTransactions`, потому что выгрузка
 * в «Отчётах» читает не сессией: право «Отчёты» без права модуля даёт сервисный ключ, и
 * клиента там выбирает `beginReportExport`, а не эта функция. Фильтр по организации
 * остаётся здесь — при сервисном ключе он единственная граница.
 */
export async function getTransactionsWith(db: FuelDb, orgId: string, period: Period): Promise<TransactionListRow[]> {
  const supabase = db;
  const head = await fuelHeadOf(orgId);
  const { data, error } = await readAll<TransactionListRow>((from, to) =>
    supabase.from("fuel_transactions").select(TX_COLUMNS).eq("organization_id", head)
      // Полуоткрытая граница вместо `<= "…T23:59"`: колонка сейчас с точностью до минуты, но
      // сравнение «меньше начала следующего дня» не зависит от этой точности — если в
      // occurred_local когда-нибудь появятся секунды, последняя минута суток не выпадет из
      // списка, итогов и сверки со счётом.
      .gte("occurred_local", `${period.from}T00:00`).lt("occurred_local", `${addDays(period.to, 1)}T00:00`)
      .order("occurred_at", { ascending: false }).order("id").range(from, to)
      .overrideTypes<TransactionListRow[], { merge: false }>(),
  );
  failed("transactions", error);
  // Машина и водитель из депо, где человек не состоит: встраивание RLS пустое — дочитываем
  // подписи компании (201).
  return (await withCompanyLabels(supabase, orgId, data)).map(normalizeTx);
}

/** Заправки за период сессией пользователя — обычный путь экранов (RLS). */
export async function getTransactions(orgId: string, period: Period): Promise<TransactionListRow[]> {
  return getTransactionsWith(await createClient(), orgId, period);
}

/**
 * Привязки заправок периода — вход готовности аудита (`readiness.ts`). Пять полей вместо
 * двадцати: рамке «период разобрать нельзя» нужны только причина непривязки и имя объекта,
 * за которым её чинят. Полный `getTransactions` здесь был бы лишним весом в payload
 * страницы аудита, где заправок как таковых не показывают.
 *
 * Аннулированные строки не берём — их не видит и движок находок («этой строки не было»,
 * решение 15), иначе рамка считала бы пробелы, которых в находках нет.
 */
export async function getResolutionRows(orgId: string, period: Period): Promise<ReadinessTx[]> {
  const supabase = await createClient();
  const head = await fuelHeadOf(orgId);
  const { data, error } = await readAll<ReadinessTx>((from, to) =>
    supabase
      .from("fuel_transactions")
      .select("resolution, card_number_raw, card_id, employee_id, employee:employees!fuel_transactions_employee_id_fkey(full_name)")
      .eq("organization_id", head)
      .is("voided_at", null)
      .gte("occurred_local", `${period.from}T00:00`)
      .lt("occurred_local", `${addDays(period.to, 1)}T00:00`)
      .order("occurred_at")
      .order("id")
      .range(from, to)
      .overrideTypes<ReadinessTx[], { merge: false }>(),
  );
  failed("resolutions", error);
  // Держатель карты из депо: без подписи рамка сказала бы «—», а не кого чинить (201).
  return withCompanyLabels(supabase, orgId, data);
}

export type TransactionCardRow = TransactionListRow &
  Pick<FuelTransaction, "voided_by" | "override_by" | "override_at"> & {
    price: { valid_from: string; valid_to: string } | null;
  };

export type TransactionCard = {
  tx: TransactionCardRow;
  neighbours: TransactionListRow[];
  handoverOnDay: boolean;
  /** Имена авторов аннулирования и ручной привязки: «кто» без второго запроса на странице. */
  voidedByName: string | null;
  overrideByName: string | null;
};

export async function getTransactionCard(orgId: string, id: string): Promise<TransactionCard | null> {
  // Мусорный id из адреса — «не найдено», а не ошибка PostgREST (22P02) и падение страницы.
  if (!UUID_RE.test(id)) return null;
  const supabase = await createClient();
  const head = await fuelHeadOf(orgId);
  // Дженерик не пишем у maybeSingle: сторож unbounded-select узнаёт границу по `maybeSingle(`.
  const { data: raw, error } = await supabase.from("fuel_transactions").select(TX_CARD_COLUMNS)
    .eq("organization_id", head).eq("id", id).maybeSingle();
  failed("transaction", error);
  if (!raw) return null;
  const [card] = await withCompanyLabels(supabase, orgId, [raw as unknown as TransactionCardRow]);
  const tx = { ...card, ...normalizeTx(card) };
  const [before, after, handover] = await Promise.all([
    supabase.from("fuel_transactions").select(TX_COLUMNS).eq("organization_id", head).eq("provider", tx.provider).eq("card_number_raw", tx.card_number_raw)
      .lt("occurred_at", tx.occurred_at).order("occurred_at", { ascending: false }).limit(3)
      .overrideTypes<TransactionListRow[], { merge: false }>(),
    supabase.from("fuel_transactions").select(TX_COLUMNS).eq("organization_id", head).eq("provider", tx.provider).eq("card_number_raw", tx.card_number_raw)
      .gt("occurred_at", tx.occurred_at).order("occurred_at").limit(3)
      .overrideTypes<TransactionListRow[], { merge: false }>(),
    // Любая запись журнала карты в этот день — выдача ИЛИ возврат (ревью задачи 5). Журнал
    // едет с картой (198): после переноса он в депо, и таблицей его отсюда не видно —
    // спрашиваем функцией 201 по журналу всей компании, ответ только «да/нет».
    tx.card_id
      ? supabase.rpc("fuel_card_handover_on_day", { p_org: orgId, p_tx: tx.id })
      : Promise.resolve({ data: false, error: null }),
  ]);
  failed("neighbours before", before.error);
  failed("neighbours after", after.error);
  failed("handover on day", handover.error);
  const neighbours = (await withCompanyLabels(supabase, orgId, [...(before.data ?? []).slice().reverse(), ...(after.data ?? [])]))
    .map(normalizeTx);
  const names = await authorNames(supabase, [tx.voided_by, tx.override_by]);
  return {
    tx,
    neighbours,
    handoverOnDay: handover.data === true,
    voidedByName: tx.voided_by ? (names.get(tx.voided_by) ?? null) : null,
    overrideByName: tx.override_by ? (names.get(tx.override_by) ?? null) : null,
  };
}

/**
 * Последняя выписка — для подписи экрана импорта. Читаем одну строку, а не весь журнал:
 * выписок со временем сотни, а нужна из них ровно одна.
 */
export async function getLastStatement(orgId: string): Promise<StatementRow | null> {
  const supabase = await createClient();
  const head = await fuelHeadOf(orgId);
  const { data, error } = await supabase.from("fuel_statements").select(STATEMENT_COLUMNS)
    .eq("organization_id", head).order("uploaded_at", { ascending: false }).limit(1).maybeSingle();
  failed("last statement", error);
  return (data as StatementRow | null) ?? null;
}

/**
 * Неархивные машины КОМПАНИИ для ручной привязки (201): топливо общее на фирму, а машина
 * может стоять в любом депо. Читаем функцией `fuel_company_vehicles` (право записи «Топливо»
 * в компании): таблица машин депо отсюда по RLS не видна. `orgId` — ТЕКУЩАЯ локация, а не
 * голова: своя локация — первой, у машин других локаций — имя локации, иначе две «№ 12»
 * разных депо не различить. `on` — день заправки (230): машина, ушедшая в архив в этот день
 * или позже, тоже в списке — сентябрь сверяют в октябре, машину к тому времени могли вернуть.
 */
export async function getVehicleOptions(orgId: string, on?: string | null): Promise<VehicleOptionRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("fuel_company_vehicles", on ? { p_org: orgId, p_on: on } : { p_org: orgId });
  failed("vehicles", error);
  return vehicleOptionsFrom(orgId, data);
}

/**
 * `is_archived` — машина уже в архиве, но ушла туда в день заправки или позже (230, `p_on`):
 * выбор её показывает с пометкой, чтобы «вернули в октябре» не читалось как ошибка списка.
 */
export type VehicleOptionRow = { id: string; fleet_number: string; plate_number: string; location: string | null; is_archived: boolean };

/**
 * Ответ `fuel_company_vehicles` → список формы. Номер парка в базе — текст, и порядок БД даёт
 * «1, 10, 11, 2»: в выпадающем списке из сорока машин свою не найти, сортируем по-человечески.
 * Своя локация первой, внутри локации архивные — после действующих.
 */
export function vehicleOptionsFrom(orgId: string, raw: unknown): VehicleOptionRow[] {
  const rows = Array.isArray(raw)
    ? (raw as { id: string; fleet_number: string; plate_number: string; organization_id: string; location: string | null; is_archived?: boolean | null }[])
    : [];
  return rows
    .map((v) => ({
      id: v.id,
      fleet_number: v.fleet_number,
      plate_number: v.plate_number,
      location: v.organization_id === orgId ? null : (v.location ?? ""),
      is_archived: v.is_archived === true,
    }))
    .sort((a, b) => Number(a.location !== null) - Number(b.location !== null) ||
      (a.location ?? "").localeCompare(b.location ?? "") ||
      Number(a.is_archived) - Number(b.is_archived) ||
      compareFleetNumbers(a.fleet_number, b.fleet_number));
}

/** Журналу выписок нужен ещё автор загрузки; экрану импорта он не нужен, там колонок меньше. */
const STATEMENT_LIST_COLUMNS = `${STATEMENT_COLUMNS}, uploaded_by`;
export type StatementListRow = StatementRow & Pick<FuelStatement, "uploaded_by">;

/**
 * Журнал выписок с именами тех, кто их загрузил. Имена — одним запросом на весь список
 * (`authorNames`), а не по запросу на строку: «кто загрузил» нужен в каждой строке, и
 * запрос на строку превратил бы журнал из десятка выписок в десяток обращений к базе.
 */
export async function getStatements(orgId: string): Promise<{ rows: StatementListRow[]; uploaders: Map<string, string> }> {
  const supabase = await createClient();
  const head = await fuelHeadOf(orgId);
  const { data, error } = await readAll<StatementListRow>((from, to) =>
    supabase.from("fuel_statements").select(STATEMENT_LIST_COLUMNS).eq("organization_id", head)
      .order("uploaded_at", { ascending: false }).order("id").range(from, to));
  failed("statements", error);
  const uploaders = await authorNames(supabase, data.map((s) => s.uploaded_by));
  return { rows: data, uploaders };
}

/**
 * Станции фирмы для списков и выбора. Дубли, слитые в другую станцию (231, `merged_into`),
 * не показываем: их name_raw — только псевдоним для следующих загрузок, заправок и цен на
 * них нет, и в выборе цены «вторая Wildau» снова развела бы цены по дублям.
 */
export async function getStations(orgId: string): Promise<StationRow[]> {
  const supabase = await createClient();
  const head = await fuelHeadOf(orgId);
  const { data, error } = await readAll<StationRow>((from, to) =>
    supabase.from("fuel_stations").select(STATION_COLUMNS).eq("organization_id", head).is("merged_into", null)
      .order("name_raw").order("id").range(from, to));
  failed("stations", error);
  return data;
}

export async function getPrices(orgId: string): Promise<PriceWithStation[]> {
  const supabase = await createClient();
  const head = await fuelHeadOf(orgId);
  const { data, error } = await readAll<PriceWithStation>((from, to) =>
    supabase.from("fuel_prices").select(PRICE_COLUMNS)
      .eq("organization_id", head)
      .order("valid_from", { ascending: false }).order("station_id", { nullsFirst: true }).order("id").range(from, to)
      .overrideTypes<PriceWithStation[], { merge: false }>());
  failed("prices", error);
  return data.map((p) => ({ ...p, net_price: toNum(p.net_price) }));
}

export async function getInvoice(orgId: string, provider: string, from: string, to: string): Promise<InvoiceRow | null> {
  const supabase = await createClient();
  const head = await fuelHeadOf(orgId);
  const { data, error } = await supabase.from("fuel_invoices").select(INVOICE_COLUMNS).eq("organization_id", head)
    .eq("provider", provider).eq("period_from", from).eq("period_to", to).maybeSingle();
  failed("invoice", error);
  if (!data) return null;
  const inv = data as unknown as InvoiceRow;
  return { ...inv, net_total: toNum(inv.net_total), gross_total: toNumOrNull(inv.gross_total) };
}

/**
 * Карты, передачи и закрепления держателей — по ВСЕЙ компании локации (201), а не только
 * по ней самой. Выписку Hoyer получает фирма, и заправки лежат там, куда её загрузили; карта
 * же могла переехать в другое депо (198). Контекст одной локации после переноса давал её
 * заправкам «карта не в учёте».
 *
 * Читаем функцией `fuel_resolve_context`, а не таблицами: RLS отдаёт карты и журналы только
 * тех локаций, где человек состоит, а грузящий выписку фирмы в депо может не состоять. Функция
 * пускает только право записи «Топливо» в `orgId` (или сервисный ключ фонового пересчёта) и
 * отдаёт лишь uuid, номера и даты — всё, что нужно привязке, и ничего для показа. Одним jsonb:
 * набор строк PostgREST обрезал бы на 1000 молча. Цены — общие на фирму, из головы (230).
 *
 * `home` — локация, из которой зовут (а не голова): при двух ЖИВЫХ картах с одним номером
 * в разных локациях резолвер берёт карту этой локации (см. `pickCard`). Такое бывает только
 * при ошибке ввода — с 201 завести или вернуть из архива второй живой номер в компании
 * нельзя (`cardNumberElsewhere`).
 */
export async function loadResolveContext(
  orgId: string,
  tz: string,
  /** Клиент вызывающего пересчёта (см. recomputeTransactions); по умолчанию — сессия пользователя. */
  client?: Awaited<ReturnType<typeof createClient>>,
): Promise<ResolveContext> {
  const supabase = client ?? await createClient();
  const head = await fuelHeadOf(orgId);
  const [company, prices] = await Promise.all([
    supabase.rpc("fuel_resolve_context", { p_org: orgId }),
    readAll<ResolveContext["prices"][number]>((from, to) =>
      supabase.from("fuel_prices").select("id, provider, product, valid_from, valid_to, station_id, net_price").eq("organization_id", head).order("id").range(from, to)),
  ]);
  // Неполный контекст дал бы «нет держателя» там, где он есть, и тихо переписал бы привязки.
  failed("context company", company.error);
  failed("context prices", prices.error);
  const ctx = parseCompanyContext(company.data);
  return {
    ...ctx,
    prices: prices.data.map((p) => ({ ...p, net_price: toNum(p.net_price) })),
    home: orgId,
    tz,
  };
}

/**
 * `handovers` — журнал передач ЭТОЙ карты, как его видит резолвер. Нужен плану импорта:
 * «карта без держателя» решается на дату заправки, а не по держателю сейчас (05.10 —
 * карта вернулась на базу 01.10, и счёт за 16–30.09 ложно называл её картой без держателя).
 */
export type CompanyCard = ResolveContext["cards"][number] & {
  current_holder_id: string | null;
  handovers: ResolveContext["handovers"];
};

/** Ответ `fuel_resolve_context` → поля контекста. Не тот вид — отказ, а не пустой контекст. */
export function parseCompanyContext(raw: unknown): {
  cards: Omit<CompanyCard, "handovers">[]; handovers: ResolveContext["handovers"]; assignments: ResolveContext["assignments"];
} {
  const obj = raw as { cards?: unknown; handovers?: unknown; assignments?: unknown } | null;
  if (!obj || !Array.isArray(obj.cards) || !Array.isArray(obj.handovers) || !Array.isArray(obj.assignments)) {
    throw new Error("fuel-audit context company: unexpected shape");
  }
  return {
    cards: obj.cards as Omit<CompanyCard, "handovers">[],
    handovers: obj.handovers as ResolveContext["handovers"],
    assignments: obj.assignments as ResolveContext["assignments"],
  };
}

/**
 * Карты всей компании — для плана импорта (какие номера выписки знакомы). Та же функция и те
 * же права, что у резолвера: план и привязка обязаны узнавать одни и те же карты.
 */
export async function loadCompanyCards(orgId: string): Promise<CompanyCard[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("fuel_resolve_context", { p_org: orgId });
  failed("company cards", error);
  const ctx = parseCompanyContext(data);
  const byCard = new Map<string, ResolveContext["handovers"]>();
  for (const h of ctx.handovers) byCard.set(h.card_id, [...(byCard.get(h.card_id) ?? []), h]);
  return ctx.cards.map((c) => ({ ...c, handovers: byCard.get(c.id) ?? [] }));
}
