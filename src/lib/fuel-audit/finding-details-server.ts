// src/lib/fuel-audit/finding-details-server.ts — чтения для «Подробнее», «Указать машину» и
// кнопок карточки находки (спек 2026-10-06, часть B).
//
// ДВА КЛИЕНТА — НАМЕРЕННО.
//   • Данные топлива (находка, заправки, станции) — сессией человека и под `fuelOrgId`:
//     их держит RLS топлива, и обходить его незачем.
//   • Карты, журнал передач, машины, закрепления и имена сотрудников — служебным клиентом,
//     потому что живут в ДРУГИХ локациях компании (депо): выписку получает фирма, а карта и
//     машина стоят в депо, где человека может не быть. Готовой функции базы на «кто держал
//     карту и на чём ездил» нет: `fuel_resolve_context` отдаёт журнал только праву ЗАПИСИ и без
//     имён, а «Подробнее» — право просмотра.
//
// Служебный клиент обходит RLS, поэтому здесь три правила без исключений:
//   1. сначала гард (`requireFuelRead` — право «Топливо» или админ в текущей локации);
//   2. КАЖДЫЙ запрос служебным клиентом ограничен `organization_id in (локации компании)` —
//      компания берётся из сессии, а не от клиента;
//   3. uuid, пришедшие из строк заправок и находки, сами по себе ничего не открывают:
//      машина или карта чужой фирмы с тем же uuid под фильтр компании не попадёт.
import "server-only";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { readAll } from "@/lib/supabase/paged";
import { canEditModule, hasModuleAccess, isAdmin, type OrgSessionContext } from "@/lib/auth/session";
import type { SessionContext } from "@/types/database";
import { fuelOrgId } from "./fuel-org";
import { lineNet } from "./line-net";
import { stationLabel } from "./station-name";
import { addDays } from "./period";
import { vehicleOptionsFrom, type VehicleOptionRow } from "./query";
import { isUuid } from "./validate";
import {
  assignableIds,
  findingWindow,
  holdersForPeriod,
  holdingSegments,
  overlappingAssignments,
  overrideBatches,
  rowsOfFinding,
  a9RowSets,
  segmentWindow,
  type AssignmentRow,
  type FindingSubject,
  type HandoverRow,
  type HoldingSegment,
  type OverrideRow,
} from "./finding-details";
import type { FuelAuditFindingStatus, FuelProduct, VehicleStatus } from "@/types/database";
import { a9Kind, buildA9Journal, type A9Journal, type A9Kind } from "./a9-kind";
import { buildTimeline, timelineFocus, timelineRange, type TimelineEvent, type TimelineFocus, type TimelineInput } from "./finding-timeline";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** id в одном `.in(...)`: адрес PostgREST не резиновый. */
const IDS_PER_QUERY = 150;

function chunks<T>(list: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

function failed(what: string, error: { message: string } | null): void {
  if (error) throw new Error(`fuel-audit details ${what}: ${error.message}`);
}

// ── Гард и компания ──────────────────────────────────────────────────────────

/** Смотреть топливо: право «Топливо» (просмотр или изменение) или админ — как у экрана аудита. */
// Членства не требуем: наблюдатель платформы без сессии поддержки смотрит экран аудита
// целиком (тот же гейт у страницы), и «Подробнее» — такое же чтение.
export function canReadFuel(session: SessionContext | null): session is OrgSessionContext {
  return Boolean(session?.organization) && (isAdmin(session as SessionContext) || hasModuleAccess(session as SessionContext, "fuel"));
}

/** Гард чтения: без права — отказ кодом, а не пустой ответ, похожий на «ничего нет». */
/**
 * Отсутствия в хронологии — данные «Персонала»: право на топливо их не открывает. Без права
 * «Персонал» или «Отпуска» (и не админ) лента идёт без строк «не на работе».
 */
export function canSeeAbsences(session: OrgSessionContext): boolean {
  return isAdmin(session) || hasModuleAccess(session, "hr") || hasModuleAccess(session, "scheduling");
}

export function requireFuelRead(session: SessionContext | null): OrgSessionContext {
  if (!session?.organization) throw new ActionError("Unauthorized");
  if (!canReadFuel(session)) throw new ActionError("Forbidden");
  return session;
}

/** Локация компании для подписи: у основной без своего имени имени нет — подпишет экран. */
export type CompanyPlace = { id: string; name: string; isHead: boolean };

export type CompanyScope = {
  /** Служебный клиент — только для запросов с фильтром `orgIds`. */
  db: ReturnType<typeof createAdminClient>;
  orgIds: string[];
  places: Map<string, CompanyPlace>;
};

/**
 * Локации компании ТЕКУЩЕЙ сессии. Гард — первой строкой: служебный клиент не создаётся,
 * пока не доказано право смотреть топливо.
 */
export async function companyScope(session: SessionContext | null): Promise<CompanyScope> {
  const s = requireFuelRead(session);
  const companyId = s.company?.id ?? s.organization.id;
  // Идентификатор уходит в строку фильтра `or` — только настоящий uuid.
  if (!UUID_RE.test(companyId)) throw new ActionError("Forbidden");
  const db = createAdminClient();
  const { data, error } = await db.from("organizations").select("id, name, parent_id, location_name")
    .or(`id.eq.${companyId},parent_id.eq.${companyId}`);
  failed("company", error);
  const places = new Map<string, CompanyPlace>();
  for (const o of (data ?? []) as { id: string; name: string; parent_id: string | null; location_name: string | null }[]) {
    // Компания текущей сессии — и только она: строка, оказавшаяся под чужим parent_id, сюда не попадёт.
    if (o.id !== companyId && o.parent_id !== companyId) continue;
    places.set(o.id, { id: o.id, name: o.parent_id === null ? (o.location_name ?? "") : o.name, isHead: o.parent_id === null });
  }
  if (!places.has(s.organization.id)) throw new ActionError("Forbidden");
  return { db, orgIds: [...places.keys()], places };
}

// ── Где живёт объект находки (B2) ────────────────────────────────────────────

export type SubjectPlace = { orgId: string; place: CompanyPlace | null };
export type SubjectPlaces = { vehicles: Map<string, SubjectPlace>; cards: Map<string, SubjectPlace> };

/**
 * В какой локации компании числятся машины и карты находок. Ссылка в карточку автопарка и в
 * карточку карты — только на объект ТЕКУЩЕЙ локации: страница чужого депо ответит отказом
 * или «не найдено» (её RLS видит только свою локацию). Для остальных экран пишет «в локации …».
 */
export async function companySubjectPlaces(
  session: SessionContext | null,
  vehicleIds: readonly (string | null | undefined)[],
  cardIds: readonly (string | null | undefined)[],
): Promise<SubjectPlaces> {
  const vehicles = [...new Set(vehicleIds.filter((id): id is string => isUuid(id)))];
  const cards = [...new Set(cardIds.filter((id): id is string => isUuid(id)))];
  const out: SubjectPlaces = { vehicles: new Map(), cards: new Map() };
  if (vehicles.length === 0 && cards.length === 0) return out;
  const scope = await companyScope(session);
  for (const part of chunks(vehicles, IDS_PER_QUERY)) {
    const { data, error } = await scope.db.from("vehicles").select("id, organization_id")
      .in("id", part).in("organization_id", scope.orgIds);
    failed("vehicle places", error);
    for (const v of data ?? []) out.vehicles.set(v.id, { orgId: v.organization_id, place: scope.places.get(v.organization_id) ?? null });
  }
  for (const part of chunks(cards, IDS_PER_QUERY)) {
    const { data, error } = await scope.db.from("fuel_cards").select("id, organization_id")
      .in("id", part).in("organization_id", scope.orgIds);
    failed("card places", error);
    for (const c of data ?? []) out.cards.set(c.id, { orgId: c.organization_id, place: scope.places.get(c.organization_id) ?? null });
  }
  return out;
}

// ── Находка и её заправки ────────────────────────────────────────────────────

export type DetailFinding = FindingSubject & { id: string; status: FuelAuditFindingStatus; resolved_gone: boolean };

const FINDING_COLUMNS =
  "id, rule, subject_kind, transaction_id, vehicle_id, card_id, period_from, period_to, details, status, resolved_gone";

/** Строка пачки привязки: плюс держатель и момент — по ним узнаётся вид A9. */
type BatchRow = OverrideRow & { employee_id: string | null; occurred_at: string };
type TxRow = OverrideRow & {
  occurred_at: string;
  liters: number | string;
  product: FuelProduct;
  pump_amount_gross: number | string | null;
  net_amount: number | string | null;
  doc_statement_id: string | null;
  doc_net_amount: number | string | null;
  doc_gross_amount: number | string | null;
  employee_id: string | null;
  voided_at: string | null;
  station: { short_name: string; name_raw: string } | null;
};

const TX_COLUMNS =
  "id, occurred_at, occurred_local, liters, product, pump_amount_gross, net_amount, doc_statement_id, doc_net_amount, " +
  "doc_gross_amount, card_id, card_number_raw, vehicle_id, employee_id, resolution, vehicle_override_id, override_by, " +
  "override_at, override_note, voided_at, station:fuel_stations!fuel_transactions_station_id_fkey(short_name, name_raw)";

/** Находка по id — только своя (общее топливо фирмы под `fuelOrgId`, RLS сессии). */
export async function readFinding(session: OrgSessionContext, findingId: string): Promise<DetailFinding | null> {
  if (!isUuid(findingId)) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.from("fuel_audit_findings").select(FINDING_COLUMNS)
    .eq("id", findingId).eq("organization_id", fuelOrgId(session)).maybeSingle();
  failed("finding", error);
  return (data as DetailFinding | null) ?? null;
}

/**
 * Заправки находки. Окно и карта/машина — в запросе, правило «какие строки её» — в чистой
 * `rowsOfFinding` (её же зовёт «Указать машину»: список «без машины» и то, к чему привязка
 * применится, обязаны совпадать строка в строку).
 */
export async function readFindingRows(session: OrgSessionContext, f: DetailFinding): Promise<TxRow[]> {
  return (await readFindingRowSets(session, f)).own;
}

/** Строка заправки с видом A9 (у прочих правил вида нет). */
export type ShownTxRow = TxRow & { a9Kind: A9Kind | null };

/**
 * Две выборки находки. `own` — строки, к которым применяются действия («Указать машину»,
 * отмена), `shown` — что видит человек. У A9 показываем ВСЕ непривязанные заправки карты за
 * полумесяц с пометкой вида: находки, посчитанные до 08.12, вида не знают, и отсев по виду
 * молча опустошал блок и хронологию (Sigma, 09.12, решение №625). Если своих строк вида не
 * осталось (находка старая или журнал карты поправили задним числом), `own` — все строки карты:
 * иначе «Указать машину» пропала бы у находки, которая на экране висит.
 */
export async function readFindingRowSets(session: OrgSessionContext, f: DetailFinding): Promise<{ own: TxRow[]; shown: ShownTxRow[] }> {
  const data = await readFindingWindowRows(session, f);
  if (f.rule !== "A9" || f.subject_kind === "transaction") {
    const own = f.subject_kind === "transaction" ? data : rowsOfFinding(f, data);
    return { own, shown: own.map((r) => ({ ...r, a9Kind: null })) };
  }
  const journal = await a9JournalFor(await companyScope(session), data);
  return a9RowSets(f, data, a9KindOf(journal));
}

async function readFindingWindowRows(session: OrgSessionContext, f: DetailFinding): Promise<TxRow[]> {
  const supabase = await createClient();
  const orgId = fuelOrgId(session);
  if (f.subject_kind === "transaction") {
    if (!f.transaction_id) return [];
    const { data, error } = await supabase.from("fuel_transactions").select(TX_COLUMNS)
      .eq("organization_id", orgId).eq("id", f.transaction_id).maybeSingle();
    failed("transaction", error);
    return data ? [data as unknown as TxRow] : [];
  }
  const window = findingWindow(f);
  if (!window) return [];
  const card = typeof f.details?.card === "string" || typeof f.details?.card === "number" ? String(f.details.card) : "";
  if (f.subject_kind === "vehicle_period" ? !f.vehicle_id : !card && !f.card_id) return [];
  // Номер из выписки, а не card_id: у «карты не в учёте» (A9) card_id пуст по определению.
  const [column, value] =
    f.subject_kind === "vehicle_period" ? ["vehicle_id", f.vehicle_id as string]
      : card ? ["card_number_raw", card]
      : ["card_id", f.card_id as string];
  const { data, error } = await readAll<TxRow>((from, to) =>
    supabase.from("fuel_transactions").select(TX_COLUMNS)
      .eq("organization_id", orgId).is("voided_at", null).eq(column, value)
      .gte("occurred_local", `${window.from}T00:00`).lt("occurred_local", `${addDays(window.to, 1)}T00:00`)
      .order("occurred_at").order("id").range(from, to).overrideTypes<TxRow[], { merge: false }>());
  failed("rows", error);
  return data;
}

// ── «Подробнее» ──────────────────────────────────────────────────────────────

/** Машина для показа; `location` — имя ДРУГОЙ локации компании, своя — null. */
export type VehicleView = { id: string; plate: string; location: string | null; here: boolean };

export type RefuelView = {
  id: string;
  occurredAt: string;
  station: string;
  liters: number;
  product: FuelProduct;
  gross: number | null;
  net: number | null;
  vehicle: VehicleView | null;
  voided: boolean;
  /** Ручная привязка: заметка как в базе (ключ `audit:assigned` подписывает экран). */
  overrideNote: string | null;
  /** Вид заправки A9 («до журнала», «FLEX», настоящая); у прочих правил — null. */
  a9Kind: A9Kind | null;
};

/** Машина держателя с границами закрепления (моменты): «до 25.09» объясняет «без машины» в заправке. */
export type HeldVehicleView = VehicleView & { from: string | null; until: string | null };
export type PersonView = { name: string; from: string | null; until: string | null; vehicles: HeldVehicleView[] };
export type DriverView = { name: string; from: string | null; until: string | null };

export type FindingDetailsView = {
  window: { from: string; to: string } | null;
  refuels: RefuelView[];
  card: { number: string; known: boolean; location: string | null; here: boolean } | null;
  holders: { during: PersonView[]; before: PersonView | null; after: PersonView | null } | null;
  drivers: DriverView[] | null;
  /** «Указать машину»: только праву записи и только если есть строки без машины. */
  assign: { ids: string[]; vehicles: VehicleOptionRow[] } | null;
  /**
   * «Не та машина» у заправки, на которой машина уже стоит (спек 2026-10-11, § 3.6): парк
   * компании на дату заправки без её нынешней машины. Только праву записи и только у
   * находки по одной живой заправке с машиной; иначе null.
   */
  reassign: { vehicles: VehicleOptionRow[] } | null;
  /**
   * Хронология событий машины и людей вокруг окна находки (`finding-timeline.ts`); без окна —
   * null; "failed" — не загрузилась (блок говорит об этом, а не исчезает молча).
   */
  timeline: TimelineEvent[] | "failed" | null;
  /** Какой набор событий показан — по виду нарушения; лента подписывает, на что смотреть. */
  timelineFocus: TimelineFocus;
};

const num = (v: number | string | null): number | null => (v === null || v === undefined ? null : Number(v));

async function vehicleViews(scope: CompanyScope, here: string, ids: readonly string[]): Promise<Map<string, VehicleView>> {
  const out = new Map<string, VehicleView>();
  for (const part of chunks([...new Set(ids)], IDS_PER_QUERY)) {
    const { data, error } = await scope.db.from("vehicles").select("id, plate_number, organization_id")
      .in("id", part).in("organization_id", scope.orgIds);
    failed("vehicles", error);
    for (const v of data ?? []) {
      const place = scope.places.get(v.organization_id);
      out.set(v.id, {
        id: v.id,
        plate: v.plate_number,
        here: v.organization_id === here,
        location: v.organization_id === here ? null : (place?.name ?? ""),
      });
    }
  }
  return out;
}

async function employeeNames(scope: CompanyScope, ids: readonly string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const part of chunks([...new Set(ids)], IDS_PER_QUERY)) {
    const { data, error } = await scope.db.from("employees").select("id, full_name")
      .in("id", part).in("organization_id", scope.orgIds);
    failed("employees", error);
    for (const e of data ?? []) out.set(e.id, e.full_name);
  }
  return out;
}

/** Строка заправки, по которой узнаётся вид A9: карта, держатель, момент. */
type A9TxRow = { card_id: string | null; employee_id: string | null; occurred_at: string; occurred_local: string };

/**
 * Журнал видов A9 для строк находки — те же три источника, что у прохода аудита
 * (`findings-server.ts`): первая живая передача карты, первое закрепление водителя, FLEX.
 * Нужен, чтобы находка показывала и привязывала только строки своего вида (№601, №602).
 */
export async function a9JournalFor(scope: CompanyScope, rows: readonly A9TxRow[]): Promise<A9Journal> {
  const cardIds = [...new Set(rows.map((r) => r.card_id).filter((x): x is string => Boolean(x)))];
  const employeeIds = [...new Set(rows.map((r) => r.employee_id).filter((x): x is string => Boolean(x)))];
  const cards: { card_id: string; occurred_on: string }[] = [];
  for (const part of chunks(cardIds, IDS_PER_QUERY)) {
    const { data, error } = await readAll<{ card_id: string; occurred_on: string }>((from, to) =>
      scope.db.from("fuel_card_handovers").select("card_id, occurred_on")
        .in("organization_id", scope.orgIds).is("voided_at", null).in("card_id", part)
        .order("card_id").order("occurred_on").order("id").range(from, to));
    failed("a9 card start", error);
    cards.push(...data);
  }
  const flex: string[] = [];
  for (const part of chunks(employeeIds, IDS_PER_QUERY)) {
    const { data, error } = await scope.db.from("employees").select("id")
      .in("organization_id", scope.orgIds).in("id", part).eq("is_flex", true);
    failed("a9 flex", error);
    flex.push(...((data ?? []) as { id: string }[]).map((e) => e.id));
  }
  const assignments = employeeIds.length ? await assignmentsWhere(scope, "employee_id", employeeIds) : [];
  return buildA9Journal(cards, assignments, flex);
}

/** Вид строки по журналу — тот же `a9Kind`, что у движка. */
export function a9KindOf(journal: A9Journal): (r: A9TxRow) => A9Kind {
  return (r) => a9Kind({ cardId: r.card_id, employeeId: r.employee_id, occurredAt: r.occurred_at, occurredLocal: r.occurred_local }, journal);
}

async function assignmentsWhere(scope: CompanyScope, column: "employee_id" | "vehicle_id", ids: readonly string[]): Promise<AssignmentRow[]> {
  const out: AssignmentRow[] = [];
  for (const part of chunks([...new Set(ids)], IDS_PER_QUERY)) {
    const { data, error } = await readAll<AssignmentRow>((from, to) =>
      scope.db.from("vehicle_assignments").select("employee_id, vehicle_id, assigned_at, released_at, start_known")
        .in("organization_id", scope.orgIds).in(column, part)
        .order("assigned_at").order("id").range(from, to));
    failed("assignments", error);
    out.push(...data);
  }
  return out;
}

/**
 * Парк компании для «Указать машину» на дату самой ранней заправки: плюс машины, ушедшие в
 * архив ПОСЛЕ неё (решение прогулки 4: сентябрь сверяют в октябре, машину к тому времени могли
 * вернуть). Право функции — запись «Топливо» в ЛОКАЦИИ человека, поэтому p_org — она.
 */
export async function companyFleetOn(session: OrgSessionContext, on: string | null): Promise<VehicleOptionRow[]> {
  const supabase = await createClient();
  const here = session.organization.id;
  // p_on (230): плюс машины, ушедшие в архив в день заправки или позже. Без даты — живой парк.
  const { data, error } = await supabase.rpc("fuel_company_vehicles", { p_org: here, p_on: on });
  failed("fleet", error);
  return vehicleOptionsFrom(here, data);
}

function personFrom(
  seg: HoldingSegment,
  names: Map<string, string>,
  assignments: readonly AssignmentRow[],
  vehicles: Map<string, VehicleView>,
  window: { from: string; to: string },
  tz: string,
): PersonView {
  const w = segmentWindow(seg, tz, window);
  const held: HeldVehicleView[] = [];
  for (const a of overlappingAssignments(assignments, { employeeId: seg.employeeId }, w.fromAt, w.toAt)) {
    const v = vehicles.get(a.vehicle_id);
    if (v) held.push({ ...v, from: a.start_known ? a.assigned_at : null, until: a.released_at });
  }
  return { name: names.get(seg.employeeId) ?? "", from: seg.from, until: seg.until, vehicles: held };
}

/** Всё для блока «Подробнее» одной находки. Ничего не пишет. */
export async function loadFindingDetails(session: SessionContext | null, findingId: string): Promise<FindingDetailsView | null> {
  const s = requireFuelRead(session);
  const f = await readFinding(s, findingId);
  if (!f) return null;
  const tz = s.organization.timezone;
  const here = s.organization.id;
  const [{ own, shown: rows }, scope] = await Promise.all([readFindingRowSets(s, f), companyScope(s)]);

  const tx = f.subject_kind === "transaction" ? rows[0] : undefined;
  const window = findingWindow(f, tx ? tx.occurred_local.slice(0, 10) : null);
  const cardId = f.card_id ?? tx?.card_id ?? null;
  const cardNumber = typeof f.details?.card === "string" ? f.details.card : (tx?.card_number_raw ?? "");
  // Блок водителей машины — у находок по машине; у построчной без карты — тоже (больше
  // спросить не у кого). У находок с картой ответ даёт держатель карты и его машина.
  const vehicleId = f.subject_kind === "vehicle_period" || (!cardId && !cardNumber) ? (f.vehicle_id ?? tx?.vehicle_id ?? null) : null;

  const [cardRow, handovers, vehicleAsg] = await Promise.all([
    cardId
      ? scope.db.from("fuel_cards").select("id, card_number, organization_id")
          .eq("id", cardId).in("organization_id", scope.orgIds).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    cardId
      ? readAll<HandoverRow>((from, to) =>
          scope.db.from("fuel_card_handovers").select("action, employee_id, occurred_on, created_at")
            .eq("card_id", cardId).is("voided_at", null).in("organization_id", scope.orgIds)
            .order("occurred_on").order("created_at").order("id").range(from, to))
      : Promise.resolve({ data: [] as HandoverRow[], error: null }),
    vehicleId && window ? assignmentsWhere(scope, "vehicle_id", [vehicleId]) : Promise.resolve([] as AssignmentRow[]),
  ]);
  failed("card", cardRow.error);
  failed("handovers", handovers.error);
  const card = cardRow.data as { id: string; card_number: string; organization_id: string } | null;

  const segments = card ? holdingSegments(handovers.data) : [];
  const holders = card && window ? holdersForPeriod(segments, window.from, window.to) : null;
  const shown = holders ? [...holders.during, holders.before, holders.after].filter((x): x is HoldingSegment => Boolean(x)) : [];
  const holderAsg = shown.length ? await assignmentsWhere(scope, "employee_id", shown.map((x) => x.employeeId)) : [];
  // Окно периода моментами: полночь начала и полночь после конца — в поясе организации.
  const periodAt = window ? segmentWindow({ from: null, until: null }, tz, window) : null;
  const driverAsg = vehicleId && periodAt ? overlappingAssignments(vehicleAsg, { vehicleId }, periodAt.fromAt, periodAt.toAt) : [];

  const [vehicles, names] = await Promise.all([
    vehicleViews(scope, here, [
      ...rows.map((r) => r.vehicle_id).filter((id): id is string => Boolean(id)),
      ...holderAsg.map((a) => a.vehicle_id),
    ]),
    employeeNames(scope, [...shown.map((x) => x.employeeId), ...driverAsg.map((a) => a.employee_id)]),
  ]);

  // «Тот момент» у держателя до периода — его последний день, у держателя после — первый:
  // машина, на которой он ездил три месяца назад, к этим полумесяцам отношения не имеет.
  const person = (seg: HoldingSegment, edge: "during" | "before" | "after") => {
    const at = edge === "before" && seg.until ? addDays(seg.until, -1) : edge === "after" && seg.from ? seg.from : null;
    return personFrom(seg, names, holderAsg, vehicles, at ? { from: at, to: at } : (window as { from: string; to: string }), tz);
  };

  const refuels: RefuelView[] = rows.map((r) => ({
    id: r.id,
    occurredAt: r.occurred_at,
    station: stationLabel(r.station),
    liters: Number(r.liters),
    product: r.product,
    // У строки счёта цены на колонке нет (168) — тогда брутто документа.
    gross: num(r.pump_amount_gross) ?? num(r.doc_gross_amount),
    net: lineNet({ net_amount: num(r.net_amount), doc_statement_id: r.doc_statement_id, doc_net_amount: num(r.doc_net_amount) }),
    vehicle: r.vehicle_id ? (vehicles.get(r.vehicle_id) ?? null) : null,
    voided: Boolean(r.voided_at),
    overrideNote: r.vehicle_override_id ? r.override_note : null,
    a9Kind: r.a9Kind,
  }));

  const ids = assignableIds(own.filter((r) => !r.voided_at));
  let assign: FindingDetailsView["assign"] = null;
  if (ids.length > 0 && canEditModule(s, "fuel")) {
    const earliest = rows.filter((r) => ids.includes(r.id)).map((r) => r.occurred_local.slice(0, 10)).sort()[0] ?? null;
    assign = { ids, vehicles: await companyFleetOn(s, earliest) };
  }

  // Перепривязка — у находки по одной заправке, когда машина у неё уже есть (иначе это `assign`).
  let reassign: FindingDetailsView["reassign"] = null;
  if (tx && !tx.voided_at && tx.vehicle_id && canEditModule(s, "fuel")) {
    const fleet = await companyFleetOn(s, tx.occurred_local.slice(0, 10));
    reassign = { vehicles: fleet.filter((v) => v.id !== tx.vehicle_id) };
  }

  const focus = timelineFocus(f.rule, typeof f.details?.reason === "string" ? f.details.reason : null);
  return {
    window,
    refuels,
    card: cardId || cardNumber
      ? {
          number: card?.card_number ?? cardNumber,
          known: Boolean(card),
          here: card?.organization_id === here,
          location: card && card.organization_id !== here ? (scope.places.get(card.organization_id)?.name ?? "") : null,
        }
      : null,
    holders: holders
      ? {
          during: holders.during.map((x) => person(x, "during")),
          before: holders.before ? person(holders.before, "before") : null,
          after: holders.after ? person(holders.after, "after") : null,
        }
      : null,
    drivers: vehicleId && window
      ? driverAsg.map((a) => ({
          name: names.get(a.employee_id) ?? "",
          from: a.start_known ? a.assigned_at : null,
          until: a.released_at,
        }))
      : null,
    assign,
    reassign,
    timelineFocus: focus,
    timeline: window
      ? await safeTimeline(() => loadTimeline(scope, tz, window, rows, {
          vehicleIds: [
            f.vehicle_id, tx?.vehicle_id ?? null, ...rows.map((r) => r.vehicle_id),
            ...shown.flatMap((x) => personFrom(x, names, holderAsg, vehicles, window, tz).vehicles.map((v) => v.id)),
          ],
          peopleIds: [...shown.map((x) => x.employeeId), ...driverAsg.map((a) => a.employee_id), tx?.employee_id ?? null],
          cardHandovers: handovers.data,
          focus,
          absences: canSeeAbsences(s),
          // Концы отрезка пробега у «одометр не сходится» — моменты точек журнала.
          causeAt: f.rule === "P" ? [f.details?.from, f.details?.to].filter((x): x is string => typeof x === "string") : [],
        }))
      : null,
  };
}

type RepairRow = {
  vehicle_id: string;
  description: string;
  recorded_at: string;
  started_at: string | null;
  finished_at: string | null;
  cancelled_at: string | null;
  closed_by_handover_id: string | null;
};

/**
 * Ремонт → шаги для хронологии. Читаем сами ремонты, а не журнал этапов: у журнала нет
 * `organization_id`, а служебный клиент здесь ходит только с фильтром по локациям компании.
 * Ремонт, заведённый сразу «в работе», — одна строка, а не «новый» и «в работе» подряд.
 */
function repairSteps(r: RepairRow): TimelineInput["repairs"] {
  const title = r.description.trim().replace(/\s+/g, " ");
  const short = title.length > 60 ? `${title.slice(0, 59)}…` : title;
  const out: TimelineInput["repairs"] = [];
  // Ремонт часто записывают задним числом: работу начали 08-го, в программу внесли 09-го.
  // Строка «Новый» после «В работе» путает — тогда хватает одной «В работе» с датой начала.
  const startedFirst = r.started_at !== null && Date.parse(r.started_at) < Date.parse(r.recorded_at) + 60_000;
  if (!startedFirst) out.push({ vehicle_id: r.vehicle_id, to_stage: "new", reason: "", created_at: r.recorded_at, title: short });
  if (r.started_at) out.push({ vehicle_id: r.vehicle_id, to_stage: "in_progress", reason: "", created_at: r.started_at, title: short });
  if (r.finished_at) out.push({ vehicle_id: r.vehicle_id, to_stage: "done", reason: r.closed_by_handover_id ? "handover" : "", created_at: r.finished_at, title: short });
  if (r.cancelled_at) out.push({ vehicle_id: r.vehicle_id, to_stage: "cancelled", reason: "", created_at: r.cancelled_at, title: short });
  return out;
}

/** Машин в хронологии не больше: иначе список превращается в журнал парка. */
const TIMELINE_VEHICLES = 4;

/**
 * Хронология — подсказка, а не суть находки: её сбой не должен прятать заправки и
 * держателей. Ошибку пишем в лог, а человеку блок говорит «не удалось загрузить» —
 * пустое место выглядело бы как «событий не было».
 */
async function safeTimeline(load: () => Promise<TimelineEvent[]>): Promise<TimelineEvent[] | "failed"> {
  try {
    return await load();
  } catch (e) {
    console.error("fuel-audit timeline", e);
    return "failed";
  }
}

/**
 * Данные хронологии. Статусы и акты — вся история машины до конца хронологии: «машина в
 * ремонте с сентября» и акт выдачи между тем и заправкой решают, есть ли пробел в данных.
 * Отпуска и больничные читаются только у людей находки и показываются без причины.
 */
async function loadTimeline(
  scope: CompanyScope,
  tz: string,
  window: { from: string; to: string },
  rows: readonly TxRow[],
  who: {
    vehicleIds: (string | null)[];
    peopleIds: (string | null)[];
    cardHandovers: HandoverRow[];
    focus: TimelineFocus;
    causeAt: string[];
    /** Отпуска и больничные — только тому, кто видит их и в «Персонале» или «Отпусках». */
    absences: boolean;
  },
): Promise<TimelineEvent[]> {
  const range = timelineRange(window, tz);
  const vehicleIds = [...new Set(who.vehicleIds.filter((id): id is string => Boolean(id)))].slice(0, TIMELINE_VEHICLES);
  const none = <T,>() => Promise.resolve({ data: [] as T[], error: null });
  type Reading = NonNullable<TimelineInput["readings"]>[number];
  const [statuses, handovers, repairs, assignments, readings] = await Promise.all([
    vehicleIds.length
      ? readAll<TimelineInput["statuses"][number]>((from, to) =>
          scope.db.from("vehicle_status_events").select("vehicle_id, previous_status, new_status, created_at")
            .in("organization_id", scope.orgIds).in("vehicle_id", vehicleIds).lt("created_at", range.toAt)
            .order("created_at").order("id").range(from, to))
      : none<TimelineInput["statuses"][number]>(),
    vehicleIds.length
      ? readAll<TimelineInput["handovers"][number]>((from, to) =>
          scope.db.from("vehicle_handovers").select("vehicle_id, submitted_at, from_employee_id, to_employee_id")
            .in("organization_id", scope.orgIds).in("vehicle_id", vehicleIds)
            .eq("status", "submitted").not("submitted_at", "is", null).lt("submitted_at", range.toAt)
            .order("submitted_at").order("id").range(from, to))
      : none<TimelineInput["handovers"][number]>(),
    vehicleIds.length
      ? readAll<RepairRow>((from, to) =>
          scope.db.from("repairs").select("vehicle_id, description, recorded_at, started_at, finished_at, cancelled_at, closed_by_handover_id")
            .in("organization_id", scope.orgIds).in("vehicle_id", vehicleIds).lt("recorded_at", range.toAt)
            .order("recorded_at").order("id").range(from, to))
      : none<RepairRow>(),
    vehicleIds.length ? assignmentsWhere(scope, "vehicle_id", vehicleIds) : Promise.resolve([] as AssignmentRow[]),
    // Показания пробега — только находкам о пробеге: остальным они были бы шумом.
    vehicleIds.length && who.focus === "odometer"
      ? readAll<Reading>((from, to) =>
          scope.db.from("vehicle_odometer_entries").select("vehicle_id, odometer, recorded_at")
            .in("organization_id", scope.orgIds).in("vehicle_id", vehicleIds).is("voided_at", null)
            .gte("recorded_at", range.fromAt).lt("recorded_at", range.toAt)
            .order("recorded_at").order("id").range(from, to))
      : none<Reading>(),
  ]);
  failed("timeline statuses", statuses.error);
  failed("timeline readings", readings.error);
  failed("timeline handovers", handovers.error);
  failed("timeline repairs", repairs.error);

  // Люди: из находки плюс водители этих машин в хронологии.
  const inRange = overlappingAssignments(assignments, {}, range.fromAt, range.toAt);
  const people = !who.absences ? [] : [...new Set([
    ...who.peopleIds.filter((id): id is string => Boolean(id)),
    ...inRange.map((a) => a.employee_id),
  ])];
  const [leaves, sick] = await Promise.all([
    people.length
      ? readAll<{ employee_id: string; starts_on: string; ends_on: string }>((from, to) =>
          scope.db.from("leaves").select("employee_id, starts_on, ends_on")
            .in("organization_id", scope.orgIds).in("employee_id", people).eq("status", "approved")
            .lte("starts_on", range.to).gte("ends_on", range.from)
            .order("starts_on").order("id").range(from, to))
      : none<{ employee_id: string; starts_on: string; ends_on: string }>(),
    people.length
      ? readAll<{ employee_id: string; starts_on: string; ends_on: string | null }>((from, to) =>
          scope.db.from("sick_leaves").select("employee_id, starts_on, ends_on")
            .in("organization_id", scope.orgIds).in("employee_id", people)
            .lte("starts_on", range.to).or(`ends_on.is.null,ends_on.gte.${range.from}`)
            .order("starts_on").order("id").range(from, to))
      : none<{ employee_id: string; starts_on: string; ends_on: string | null }>(),
  ]);
  failed("timeline leaves", leaves.error);
  failed("timeline sick leaves", sick.error);

  const [plates, names] = await Promise.all([
    vehicleViews(scope, "", vehicleIds),
    employeeNames(scope, [
      ...people,
      ...handovers.data.flatMap((h) => [h.from_employee_id, h.to_employee_id]),
      ...assignments.map((a) => a.employee_id),
      ...who.cardHandovers.map((c) => c.employee_id),
    ].filter((id): id is string => Boolean(id))),
  ]);

  return buildTimeline({
    tz,
    window,
    plates: new Map([...plates].map(([id, v]) => [id, v.plate])),
    names,
    refuels: rows
      .filter((r) => !r.voided_at)
      .map((r) => ({ occurred_at: r.occurred_at, vehicle_id: r.vehicle_id, liters: Number(r.liters), product: r.product, station: stationLabel(r.station) })),
    statuses: statuses.data as { vehicle_id: string; previous_status: VehicleStatus | null; new_status: VehicleStatus; created_at: string }[],
    handovers: handovers.data,
    repairs: repairs.data.flatMap(repairSteps),
    assignments: assignments.filter((a) => vehicleIds.includes(a.vehicle_id)),
    cardHandovers: who.cardHandovers,
    absences: [...leaves.data, ...sick.data],
    readings: readings.data,
    focus: who.focus,
    causeAt: who.causeAt,
  });
}

// ── Пачки «Указать машину» на карточках списка ───────────────────────────────

/** Пачка для строки «Машина указана: … · Отменить»; признаки пачки уходят в отмену как есть. */
export type BatchView = { by: string; at: string; note: string; vehicleId: string; plate: string; count: number };

/**
 * Пачки ручной привязки по находкам списка. Одна выборка на страницу, а не по запросу на
 * карточку: ручных привязок за период — единицы, находок — сотни. Показываются и у находки в
 * «Больше не актуально» (решение прогулки 4): именно туда A9 уходит после привязки, и отмена
 * должна быть там, где человек её ищет.
 */
export async function loadAuditBatches(
  session: SessionContext | null,
  findings: readonly (FindingSubject & { id: string })[],
): Promise<Map<string, BatchView[]>> {
  const s = requireFuelRead(session);
  const out = new Map<string, BatchView[]>();
  const cardFindings = findings.filter((f) => f.subject_kind === "card_period" && f.period_from && f.period_to);
  const txIds = [...new Set(findings.filter((f) => f.subject_kind === "transaction" && f.transaction_id).map((f) => f.transaction_id as string))];
  if (cardFindings.length === 0 && txIds.length === 0) return out;

  const supabase = await createClient();
  const orgId = fuelOrgId(s);
  const cols = "id, product, card_id, card_number_raw, vehicle_id, employee_id, resolution, occurred_at, occurred_local, vehicle_override_id, override_by, override_at, override_note";
  const rows: BatchRow[] = [];
  if (cardFindings.length) {
    const from = cardFindings.map((f) => f.period_from as string).sort()[0];
    const to = cardFindings.map((f) => f.period_to as string).sort().at(-1) as string;
    const { data, error } = await readAll<BatchRow>((a, b) =>
      supabase.from("fuel_transactions").select(cols).eq("organization_id", orgId).is("voided_at", null)
        .not("vehicle_override_id", "is", null)
        .gte("occurred_local", `${from}T00:00`).lt("occurred_local", `${addDays(to, 1)}T00:00`)
        .order("id").range(a, b).overrideTypes<BatchRow[], { merge: false }>());
    failed("batches", error);
    rows.push(...data);
  }
  for (const part of chunks(txIds, IDS_PER_QUERY)) {
    const { data, error } = await readAll<BatchRow>((a, b) =>
      supabase.from("fuel_transactions").select(cols).eq("organization_id", orgId).is("voided_at", null)
        .not("vehicle_override_id", "is", null).in("id", part)
        .order("id").range(a, b).overrideTypes<BatchRow[], { merge: false }>());
    failed("batches tx", error);
    rows.push(...data);
  }
  if (rows.length === 0) return out;
  // Строка попадает в обе выборки, если у неё есть и находка по карте, и своя находка по
  // заправке (выходной день, ночь): без этого пачка из двух заправок показывалась как «4».
  const unique = [...new Map(rows.map((r) => [r.id, r])).values()];

  // Только у находок по карте и по заправке — там «Указать машину» и делается. Находка по
  // машине (перерасход, перепробег) получила бы чужую строку отмены: привязка добавила ей
  // заправку, но отменять её оттуда — не тот разговор.
  const scope = await companyScope(s);
  // Вид A9 — по тому же журналу, что у прохода: отмена привязки остаётся при своей находке.
  const kindOf = findings.some((f) => f.rule === "A9") ? a9KindOf(await a9JournalFor(scope, unique)) : undefined;
  const perFinding = findings
    .filter((f) => f.subject_kind === "card_period" || f.subject_kind === "transaction")
    .map((f) => [f.id, overrideBatches(rowsOfFinding(f, unique, kindOf))] as const)
    .filter(([, b]) => b.length > 0);
  if (perFinding.length === 0) return out;
  const plates = await vehicleViews(scope, s.organization.id, perFinding.flatMap(([, b]) => b.map((x) => x.vehicleId)));
  for (const [id, batches] of perFinding) {
    out.set(id, batches.map((b) => ({
      by: b.by, at: b.at, note: b.note, vehicleId: b.vehicleId,
      plate: plates.get(b.vehicleId)?.plate ?? "",
      count: b.txIds.length,
    })));
  }
  return out;
}
