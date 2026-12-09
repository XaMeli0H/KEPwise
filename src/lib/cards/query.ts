// I/O-слой топливных карт: реестр и карточка карты одним заходом.
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { authorNames } from "@/lib/auth/authors";
import { fuelCompanyOrgIds, fuelHeadOf } from "@/lib/fuel-audit/fuel-org-server";
import { getAuditSettings } from "@/lib/fuel-audit/findings-query";
import { mainProductOf, monthlyFuelByVehicle, type MonthlyTx } from "@/lib/fuel-audit/monthly-fuel";
import { addDays } from "@/lib/fuel-audit/period";
import { localToUtcIso } from "@/lib/fuel-audit/normalize";
import type { OdoPoint } from "@/lib/fuel-audit/consumption";
import {
  cardConsumptionVerdict,
  cardHealth,
  monthRange,
  cardRowsOfMonth,
  vehicleOfCardMonth,
  type CardHealth,
  type CardNormSource,
} from "./logic";
import type {
  FuelCard,
  FuelCardHandover,
  FuelCardMove,
  FuelCardPinAccess,
  FuelProduct,
  FuelTransaction,
  VehicleFuelType,
} from "@/types/database";
import { cardMetricsApply, cardProduct, cardUnitKeys } from "./units";
import { CARD_HISTORY_PREVIEW, mergeCardHistory, type CardHistoryEvent } from "./history";
import { cardMoveTargets, holderAfterVoid, voidBlocker, type FuelMembership, type VoidBlock } from "./corrections";
import type { FuelUnitKeys } from "@/lib/fuel/units";
import { logReadError } from "@/lib/auth/read-denied";

export type DriverOption = {
  id: string;
  full_name: string;
  /** Локация сотрудника (вид фирмы, 05.11): мастер выдачи переносит карту к нему. */
  orgId?: string;
  /** Подпись локации в строке списка; нет — без подписи (одна локация). */
  place?: string | null;
};

export type CardRow = FuelCard & {
  holderName: string | null;
  health: CardHealth;
  /** Машина, по которой судится расход карты за выбранный месяц. */
  plateNumber: string | null;
  /** Факт л/100 км за ВЫБРАННЫЙ месяц; null — за этот месяц данных нет. */
  actualConsumption: number | null;
  /**
   * Норма, с которой сравнивается факт: своя у карты, иначе норма машины (как в аудите топлива).
   * `normSource` — откуда она, экран это подписывает.
   */
  norm: number | null;
  normSource: CardNormSource | null;
  /** Отклонение факта от нормы, % (округлено) — для бейджа. */
  overspendPct: number | null;
  /** Перерасход тем же порогом, что правило нормы в аудите топлива (решение 32). */
  overspend: boolean;
  /**
   * Литры (или кВт·ч) по САМОЙ карте за ВЫБРАННЫЙ месяц — счётчик месячного лимита.
   * Считается по заправкам из выписок (151), по продукту карты: лимит поставлен на
   * карту, и расход машины держателя, которым его считали до выписок, отвечал на
   * другой вопрос. Ни одной выписки — счётчик пустой, и это честно.
   */
  spentInMonth: number;
  /** Единицы карты: электро — кВт·ч, остальное — литры. */
  unit: FuelUnitKeys;
  /** Есть ли смысл в лимите и норме: AdBlue — нет; электро — только у электромобиля. */
  metricsApply: boolean;
};

type VehicleLite = {
  id: string;
  plate_number: string;
  fuel_type: VehicleFuelType;
  assigned_employee_id: string | null;
  avg_fuel_consumption: number | string | null;
  avg_kwh_consumption: number | string | null;
};

/** Запас вокруг месяца для чтения заправок и точек пробега: интервал между точками длиннее месяца. */
const CONSUMPTION_MARGIN_DAYS = 62;

/** Предыдущий месяц «YYYY-MM». */
function prevMonth(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

export async function getCards(
  /**
   * Локации, чьи карты в реестре (05.11): в «Hauptstandort» — все депо с правом «Топливо»
   * (`cardReadOrgIds`), иначе одна активная. Первая — головная или активная: от неё берутся
   * настройки аудита и голова топлива (они одни на фирму).
   */
  orgIds: string[],
  today: string,
  /** Месяц «YYYY-MM», за который показываем цифры; undefined — текущий. */
  month: string | undefined,
  /**
   * Пояс фирмы: границы месяца для расхода считаются в нём. Обязателен: с умолчанием
   * «Берлин» забытый аргумент молча резал бы месяц чужим поясом.
   */
  tz: string,
): Promise<{ cards: CardRow[]; months: string[]; month: string; consumptionMonth: string }> {
  const supabase = await createClient();
  const selected = month ?? today.slice(0, 7);
  const isCurrent = selected === today.slice(0, 7);
  const bounds = monthBounds(selected);
  // Расход — за завершённый месяц по заправкам (спек § 5): выбранный, если он уже закончился,
  // иначе последний завершённый. Незаконченный месяц даёт половину пробега и ложный «перерасход».
  const currentMonth = today.slice(0, 7);
  const factMonth = selected < currentMonth ? selected : prevMonth(currentMonth);
  const factBounds = monthBounds(factMonth);
  const factFrom = addDays(`${factMonth}-01`, -CONSUMPTION_MARGIN_DAYS);
  const factTo = addDays(factBounds.toExclusive.slice(0, 10), CONSUMPTION_MARGIN_DAYS);
  const orgId = orgIds[0];
  const head = await fuelHeadOf(orgId);
  const companyIds = await fuelCompanyOrgIds(head);
  const [{ data: cards }, { data: employees }, { data: vehicles }, auditSettings, factTxs, factPoints, spent, firstTx] = await Promise.all([
    supabase
      .from("fuel_cards")
      .select("*")
      .in("organization_id", orgIds)
      .order("status")
      .order("card_number"),
    // Имена держателей — вместе с архивными: держатель, уволенный без возврата карты,
    // иначе показывался «На базе» при непустом current_holder_id.
    supabase.from("employees").select("id, full_name").in("organization_id", orgIds),
    // Машины — тоже с архивными: в прошлом месяце карта могла ездить на списанной.
    supabase
      .from("vehicles")
      .select("id, plate_number, fuel_type, assigned_employee_id, is_archived, avg_fuel_consumption, avg_kwh_consumption")
      .in("organization_id", orgIds),
    // Порог перерасхода — один на фирму (строка головы), тот же, что у правила «выше нормы».
    getAuditSettings(orgId),
    // Заправки с машиной вокруг месяца расхода — из общего топлива фирмы (голова, 230), одной
    // выборкой на все машины реестра; аннулированные вне. Страницами: PostgREST режет на 1000.
    readAll<FactTxRow>((from, to) =>
      supabase
        .from("fuel_transactions")
        .select("vehicle_id, card_id, occurred_local, occurred_at, liters, product, net_amount")
        .eq("organization_id", head)
        .is("voided_at", null)
        .not("vehicle_id", "is", null)
        .gte("occurred_local", `${factFrom}T00:00`)
        .lt("occurred_local", `${factTo}T00:00`)
        .order("occurred_local")
        .order("id")
        .range(from, to),
    ),
    // Точки пробега в том же окне — по локациям КОМПАНИИ, как их читает аудит (точки машины,
    // переехавшей между депо, лежат в журнале прежней локации). Читает сессия человека: RLS
    // «odometer select» (157) отдаёт только локации, где он состоит с правом «Топливо» или
    // «Автопарк», — у сотрудника одной локации расход по-прежнему считается по её точкам.
    // Точка ДО окна (±62 дня) не дочитывается: у машины с обходом реже раза в два месяца
    // первый интервал окна теряется, и расход месяца остаётся пустым.
    readAll<FactOdoRow>((from, to) =>
      supabase
        .from("vehicle_odometer_entries")
        .select("vehicle_id, odometer, recorded_at, source")
        .in("organization_id", companyIds)
        .is("voided_at", null)
        .gte("recorded_at", localToUtcIso(`${factFrom}T00:00`, tz))
        .lt("recorded_at", localToUtcIso(`${factTo}T00:00`, tz))
        .order("recorded_at")
        .order("id")
        .range(from, to),
    ),
    // Заправки самих карт за выбранный месяц — счётчик лимита и машина месяца. Календарь
    // берём из occurred_local (текст «YYYY-MM-DDTHH:MM»), как на экране «Заправки»:
    // полночь по Берлину не равна полуночи UTC. Аннулированные вне сумм (решение 15).
    // Из общего топлива фирмы (230, голова): карта живёт в депо, заправки — в голове.
    cardRefuelsOf(supabase, orgIds, { from: bounds.from, to: bounds.toExclusive, liveOnly: true }),
    // Начало переключателя месяцев — самая ранняя заправка и самая ранняя месячная
    // строка. Одна строка каждая: раньше ради списка месяцев читались ВСЕ заправки
    // фирмы за всю историю, страницами по 500 последовательно.
    cardRefuelsOf(supabase, orgIds, { limit: 1, ascending: true }).then((r) => ({
      // По одной самой ранней на локацию — берём самую раннюю из них.
      data: r.data.length
        ? { occurred_local: r.data.map((x) => x.occurred_local).sort()[0] }
        : null,
      error: r.error,
    })),
  ]);
  // Неполный список занизил бы счётчик лимита — молчать нельзя.
  // Отказ платформенному наблюдателю без сеанса поддержки — ожидаем (read-denied.ts).
  await Promise.all([
    spent.error && logReadError("[cards] month refuels:", spent.error),
    firstTx.error && logReadError("[cards] first refuel month:", firstTx.error),
    factTxs.error && logReadError("[cards] consumption refuels:", factTxs.error),
    factPoints.error && logReadError("[cards] consumption odometer:", factPoints.error),
  ]);
  const thresholdPct = auditSettings.settings.normTolerancePercent;
  const names = new Map((employees ?? []).map((e) => [e.id as string, e.full_name as string]));
  const vehicleList = (vehicles ?? []) as (VehicleLite & { is_archived: boolean })[];
  const vehicleById = new Map(vehicleList.map((v) => [v.id, v]));
  // Карта у водителя, а расход считается по машине — связываем через закрепление.
  const vehicleByDriver = new Map(
    vehicleList.filter((v) => v.assigned_employee_id && !v.is_archived).map((v) => [v.assigned_employee_id as string, v]),
  );
  // Переключатель месяцев: сплошной ряд от самого раннего месяца с данными до текущего.
  // Текущий месяц всегда в списке, даже если заправок ещё нет: с него начинается новый
  // лимит, и его пустая полоса — валидное состояние.
  const starts = [
    firstTx.data ? String(firstTx.data.occurred_local).slice(0, 7) : null,
    selected,
    today.slice(0, 7),
  ].filter((m): m is string => !!m);
  const earliest = starts.reduce((min, m) => (m < min ? m : min));
  const latest = selected > today.slice(0, 7) ? selected : today.slice(0, 7);
  const months = monthRange(earliest, latest);
  // Расход машин реестра за месяц расхода: заправки и точки раскладываем по машинам один раз.
  const txByVehicle = new Map<string, MonthlyTx[]>();
  for (const t of factTxs.data) {
    if (!t.vehicle_id || !vehicleById.has(t.vehicle_id)) continue;
    const list = txByVehicle.get(t.vehicle_id) ?? [];
    list.push({ occurred_local: t.occurred_local, occurred_at: t.occurred_at, liters: Number(t.liters), product: t.product, net_amount: t.net_amount == null ? null : Number(t.net_amount) });
    txByVehicle.set(t.vehicle_id, list);
  }
  const pointsByVehicle = new Map<string, OdoPoint[]>();
  for (const p of factPoints.data) {
    const list = pointsByVehicle.get(p.vehicle_id) ?? [];
    list.push({ recordedAt: p.recorded_at, odometer: Number(p.odometer), source: p.source });
    pointsByVehicle.set(p.vehicle_id, list);
  }
  const per100Of = (v: VehicleLite): number | null => {
    const main = mainProductOf(v.fuel_type);
    if (!main) return null;
    const rows = monthlyFuelByVehicle(txByVehicle.get(v.id) ?? [], pointsByVehicle.get(v.id) ?? [], [], main, tz);
    return rows.find((r) => r.month === factMonth && r.product === main)?.per100 ?? null;
  };
  // Литры по карте и продукту: дизель и AdBlue по одной карте не складываются (решение 1).
  const spentByCard = new Map<string, Map<string, number>>();
  const rowsByCard = new Map<string, { vehicle_id: string | null; liters: number | string; product: FuelProduct }[]>();
  for (const r of spent.data) {
    if (!r.card_id) continue;
    const perProduct = spentByCard.get(r.card_id) ?? new Map<string, number>();
    perProduct.set(r.product, (perProduct.get(r.product) ?? 0) + Number(r.liters));
    spentByCard.set(r.card_id, perProduct);
    const list = rowsByCard.get(r.card_id) ?? [];
    list.push(r);
    rowsByCard.set(r.card_id, list);
  }
  return {
    cards: ((cards ?? []) as FuelCard[]).map((c) => {
      // Машина — по заправкам самой карты (привязка «на момент») за МЕСЯЦ РАСХОДА: расход
      // рядом с ней посчитан за него. У прошлого месяца это выбранный месяц; у текущего —
      // последний завершённый (заправки текущего месяца дали бы машину, на которую водитель
      // пересел вчера, под расходом прежней). Нет заправок — для ТЕКУЩЕГО месяца берём машину
      // держателя сейчас; для прошлого — не гадаем.
      const product = cardProduct(c.fuel_type);
      const monthVehicleId = vehicleOfCardMonth(
        factMonth === selected
          ? (rowsByCard.get(c.id) ?? []).filter((r) => r.product === product)
          : cardRowsOfMonth(factTxs.data, c.id, factMonth, product),
      );
      const vehicle =
        (monthVehicleId ? vehicleById.get(monthVehicleId) : undefined) ??
        (isCurrent && c.current_holder_id ? vehicleByDriver.get(c.current_holder_id) : undefined);
      const metricsApply = cardMetricsApply(c.fuel_type, vehicle?.fuel_type ?? null);
      const per100 = vehicle && metricsApply ? per100Of(vehicle) : null;
      const vehicleNorm = vehicle && metricsApply
        ? Number(vehicle.fuel_type === "electric" ? vehicle.avg_kwh_consumption : vehicle.avg_fuel_consumption) || null
        : null;
      const cardNorm = c.consumption_norm == null ? null : Number(c.consumption_norm);
      const verdict = cardConsumptionVerdict(
        per100,
        cardNorm,
        vehicleNorm,
        thresholdPct,
      );
      return {
        ...c,
        consumption_norm: cardNorm,
        monthly_limit_liters:
          c.monthly_limit_liters == null ? null : Number(c.monthly_limit_liters),
        holderName: c.current_holder_id ? (names.get(c.current_holder_id) ?? null) : null,
        health: cardHealth(c.status, c.valid_until, today),
        plateNumber: vehicle?.plate_number ?? null,
        actualConsumption: per100,
        norm: verdict.norm,
        normSource: verdict.source,
        overspendPct: verdict.pct,
        overspend: verdict.over,
        spentInMonth: roundTenth(spentByCard.get(c.id)?.get(product) ?? 0),
        unit: cardUnitKeys(c.fuel_type),
        metricsApply,
      };
    }),
    months,
    month: selected,
    // Месяц, за который посчитан расход: у текущего (незаконченного) месяца он другой —
    // строка карты подписывает это, иначе «+12 %» читается как расход выбранного месяца.
    consumptionMonth: factMonth,
  };
}

type FactTxRow = {
  vehicle_id: string | null;
  card_id: string | null;
  occurred_local: string;
  occurred_at: string;
  liters: number | string;
  product: FuelProduct;
  net_amount: number | string | null;
};
type FactOdoRow = { vehicle_id: string; odometer: number | string; recorded_at: string; source: string };

/** Заправка самой карты для её карточки (спек § 7, экран 7). */
export type CardRefuel = Pick<
  FuelTransaction,
  "id" | "occurred_at" | "occurred_local" | "liters" | "product" | "net_amount" | "price_id" | "voided_at"
  | "doc_statement_id" | "doc_net_amount"
> & {
  station: { short_name: string; name_raw: string } | null;
  vehicle: { plate_number: string } | null;
  /**
   * Карточку заправки можно открыть отсюда. До 230 заправка карты депо могла лежать в
   * головной локации и открывалась только там; с 230 топливо одно на фирму, и функция
   * отдаёт `true` всегда. Поле оставлено, пока экран карты (`cards/registry/[id]`) не
   * перестанет на него смотреть.
   */
  here: boolean;
};

/**
 * Заправки КАРТ локации `orgId` — из общего топлива фирмы (функция 201/230 `fuel_card_refuels`).
 *
 * Почему функцией. Карты остаются в локациях (`orgId` — локация карты, а не голова), а их
 * заправки с 230 лежат в голове компании. Функция берёт карты именно этой локации и читает их
 * строки из головы — одним jsonb: набор строк PostgREST резал бы на 1000.
 *
 * Права — уровня компании (230): «Топливо» хотя бы в одной её локации. Отдаются строки только
 * карт `orgId` и только колонки карточки; остальные заправки фирмы сюда не попадают.
 */
export async function companyCardRefuels(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  opts: { cardId?: string; from?: string; to?: string; liveOnly?: boolean; limit?: number; ascending?: boolean },
): Promise<{ data: CompanyCardRefuel[]; error: { message: string } | null }> {
  const { data, error } = await supabase.rpc("fuel_card_refuels", {
    p_org: orgId,
    p_card: opts.cardId ?? null,
    p_from: opts.from ?? null,
    p_to: opts.to ?? null,
    p_live_only: opts.liveOnly ?? false,
    p_limit: opts.limit ?? null,
    p_ascending: opts.ascending ?? false,
  });
  if (error) return { data: [], error };
  return { data: Array.isArray(data) ? (data as CompanyCardRefuel[]) : [], error: null };
}

export type CompanyCardRefuel = CardRefuel & Pick<FuelTransaction, "card_id" | "vehicle_id">;

/**
 * Заправки карт НЕСКОЛЬКИХ локаций (реестр «Hauptstandort», 05.11): функция 201/230 берёт карты
 * одной локации, поэтому зовём её по каждой и складываем. Первый отказ — в `error`.
 */
async function cardRefuelsOf(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgIds: string[],
  opts: Parameters<typeof companyCardRefuels>[2],
): Promise<{ data: CompanyCardRefuel[]; error: { message: string } | null }> {
  const parts = await Promise.all(orgIds.map((id) => companyCardRefuels(supabase, id, opts)));
  return { data: parts.flatMap((p) => p.data), error: parts.find((p) => p.error)?.error ?? null };
}

/**
 * Сколько последних заправок карты страница показывает сразу. Читаем все (одна карта — сотни
 * строк, функция отдаёт jsonb без среза в 1000), чтобы назвать «10 из N» и по «Показать все»
 * открыть остальные: до 09.12 список молча обрывался на десяти, и старую заправку искали
 * руками (Sigma, решение №626).
 */
export const REFUEL_PREVIEW = 10;

/**
 * Предел строк для «всех» заправок карты. Без предела функция `fuel_card_refuels` (230)
 * требует окно не длиннее квартала и иначе отказывает `bad_window` — так 09.12 (v0.135.0)
 * у всех карт пропал блок «Заправки»: отказ уходил в журнал, карточка показывала пусто.
 * 1000 — верхняя граница, которую функция принимает.
 */
export const REFUEL_FETCH_MAX = 1000;

/** Границы месяца «YYYY-MM» для occurred_local: [from, toExclusive). */
function monthBounds(ym: string): { from: string; toExclusive: string } {
  const [y, m] = ym.split("-").map(Number);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  return { from: `${ym}-01T00:00`, toExclusive: `${next}-01T00:00` };
}

/** Литры показываем с одним знаком (спек § 8) — округляем до него и в счётчике. */
function roundTenth(n: number): number {
  return Math.round(n * 10) / 10;
}

export type HandoverRow = FuelCardHandover & {
  employeeName: string | null;
  authorName: string;
  authorIsSupport: boolean;
  voidedByName: string;
  voidedBySupport: boolean;
};

/**
 * Запись, которую можно отменить (198): последняя неотменённая. Экран показывает, к кому
 * вернётся карта, ДО нажатия.
 */
export type VoidableHandover = {
  id: string;
  action: "issued" | "returned";
  occurred_on: string;
  employeeName: string | null;
  /** Держатель после отмены; null — карта на базе. */
  holderAfterName: string | null;
  /** Замена карты: отменятся обе строки операции. */
  isReplacement: boolean;
  /**
   * Почему отменить нельзя (QA 28.09, R4) — та же проверка, что сделает база; null — можно.
   * Экран не показывает ссылку «Отменить запись», а сразу говорит причину.
   */
  blocked: VoidBlock | null;
};

/** Последний перенос карты — для предложения вернуть метку при переносе обратно (U4). */
export type CardLatestMove = Pick<FuelCardMove, "from_org_id" | "label_before" | "created_at">;

export async function getCard(
  orgId: string,
  cardId: string,
  today: string,
  tz: string | null | undefined,
): Promise<{
  card: CardRow;
  /** Последние события «Истории» (передачи + просмотры PIN), новые сверху. */
  history: CardHistoryEvent[];
  /** Событий больше, чем показано, — карточка ведёт на «Вся история». */
  historyMore: boolean;
  hasPin: boolean;
  /** Последняя неотменённая передача — её одну можно отменить (198); null — нечего. */
  voidable: VoidableHandover | null;
  /** Последний перенос карты между локациями (198); null — не переносили. */
  latestMove: CardLatestMove | null;
  /**
   * Все заправки САМОЙ карты, последние сверху (спек § 7, экран 7). До выписок здесь стоял расход
   * машины держателя — подмена: он про машину, а карточка отвечает за карту.
   */
  refuels: CardRefuel[];
} | null> {
  // Только то, что карточка рисует (ночной аудит 27.09, перф): раньше на каждом открытии
  // и на каждом пункте меню «⋯» (?edit=1, ?pin=1, ?status=1 — новый рендер страницы)
  // читались журнал топлива всей фирмы, все сотрудники и все машины, а экран давно не
  // показывает ни расхода машины, ни списка водителей.
  const supabase = await createClient();
  const month = monthBounds(today.slice(0, 7));
  const [
    { data: card },
    { data: handovers },
    { data: access },
    { data: refuelRows, error: refuelErr },
    spent,
    { data: moves, error: movesErr },
    { data: latestLive, error: latestErr },
  ] = await Promise.all([
      supabase
        .from("fuel_cards")
        .select("*")
        .eq("organization_id", orgId)
        .eq("id", cardId)
        .maybeSingle(),
      supabase
        .from("fuel_card_handovers")
        .select("*")
        .eq("organization_id", orgId)
        .eq("card_id", cardId)
        .order("occurred_on", { ascending: false })
        .order("created_at", { ascending: false })
        // Карточка показывает только начало «Истории», а на одну строку больше —
        // чтобы знать, есть ли что открыть на «Вся история».
        .limit(CARD_HISTORY_PREVIEW + 1),
      supabase
        .from("fuel_card_pin_access")
        .select("*")
        .eq("organization_id", orgId)
        .eq("card_id", cardId)
        .order("occurred_at", { ascending: false })
        .limit(CARD_HISTORY_PREVIEW + 1),
      // Заправки этой карты: последние сверху, все — срез делает страница (`REFUEL_PREVIEW`).
      // Из любой локации компании (201) — см. `companyCardRefuels`.
      companyCardRefuels(supabase, orgId, { cardId, limit: REFUEL_FETCH_MAX }),
      // Счётчик месячного лимита — по заправкам самой карты за текущий месяц.
      companyCardRefuels(supabase, orgId, { cardId, from: month.from, to: month.toExclusive, liveOnly: true }),
      // Переносы между локациями (198) — третий источник «Истории».
      supabase
        .from("fuel_card_moves")
        .select("*")
        .eq("organization_id", orgId)
        .eq("card_id", cardId)
        .order("created_at", { ascending: false })
        .limit(CARD_HISTORY_PREVIEW + 1),
      // Последняя НЕотменённая передача — в порядке функции отмены (дата, момент, id).
      supabase
        .from("fuel_card_handovers")
        .select("*")
        .eq("organization_id", orgId)
        .eq("card_id", cardId)
        .is("voided_at", null)
        .order("occurred_on", { ascending: false })
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);
  if (!card) return null;
  if (movesErr) console.error("[cards] card moves:", movesErr.message);
  if (latestErr) console.error("[cards] latest live handover:", latestErr.message);
  if (refuelErr) console.error("[cards] card refuels:", refuelErr.message);
  if (spent.error) console.error("[cards] card month refuels:", spent.error.message);

  const c = card as FuelCard;
  const hs = (handovers ?? []) as FuelCardHandover[];
  const acc = (access ?? []) as FuelCardPinAccess[];
  const mv = (moves ?? []) as FuelCardMove[];
  const live = (latestLive ?? null) as FuelCardHandover | null;
  // Авторы журнала, имена держателей (с архивными: уволенный водитель в «Сотрудниках»
  // уже архивный — и держатель тоже), машина держателя и наличие PIN — одной волной.
  const { hasCardPin } = await import("./pins");
  // К кому вернётся карта, если отменить последнюю запись: в штате ли он ЭТОЙ локации и не в
  // архиве — ровно проверка `holder_unavailable` функции отмены (R4).
  const holderAfter = live ? holderAfterVoid(live) : null;
  const [authors, names, holderVehicle, hasPin, holderAfterRow] = await Promise.all([
    journalAuthors(supabase, orgId, cardId, [
      ...hs.flatMap((h) => [h.recorded_by, h.voided_by]),
      ...acc.map((a) => a.user_id),
      ...mv.map((m) => m.moved_by),
    ]),
    employeeNames(supabase, orgId, cardId, [...hs.map((h) => h.employee_id), c.current_holder_id, live?.employee_id ?? null]),
    c.current_holder_id
      ? supabase
          .from("vehicles")
          .select("id, plate_number, fuel_type")
          .eq("organization_id", orgId)
          .eq("assigned_employee_id", c.current_holder_id)
          .eq("is_archived", false)
          .limit(1)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    // Наличие PIN проверяем сервис-ролью: таблица закрыта от API.
    hasCardPin(orgId, cardId),
    holderAfter ? employeeActiveHere(supabase, orgId, holderAfter) : Promise.resolve({ data: null, error: null }),
  ]);
  if (holderAfterRow.error) console.error("[cards] holder after void:", holderAfterRow.error.message);
  if (holderVehicle.error) console.error("[cards] holder vehicle:", holderVehicle.error.message);
  const merged = mergeCardHistory(
    toHandoverRows(hs, names, authors),
    acc.map((a) => pinRow(a, authors)),
    tz,
    mv.map((m) => moveRow(m, authors)),
  );
  const latestMove: CardLatestMove | null = mv[0]
    ? { from_org_id: mv[0].from_org_id, label_before: mv[0].label_before, created_at: mv[0].created_at }
    : null;
  const voidable: VoidableHandover | null = live
    ? {
        id: live.id,
        action: live.action,
        occurred_on: live.occurred_on,
        employeeName: live.employee_id ? (names.get(live.employee_id) ?? null) : null,
        holderAfterName: holderAfter ? (names.get(holderAfter) ?? null) : null,
        isReplacement: !!live.operation_id,
        blocked: voidBlocker({
          handoverCreatedAt: live.created_at,
          lastMoveAt: latestMove?.created_at ?? null,
          holderAfterId: holderAfter,
          cardStatus: c.status,
          // Отказ чтения — не «уволен»: ссылку оставляем, база ответит сама.
          holderAfterAvailable: !!holderAfterRow.data || !!holderAfterRow.error,
        }),
      }
    : null;

  const vehicle = holderVehicle.data as { id: string; plate_number: string; fuel_type: VehicleFuelType } | null;
  const metricsApply = cardMetricsApply(c.fuel_type, vehicle?.fuel_type ?? null);

  // Расход за месяц — по САМОЙ карте, по её продукту (литры разных продуктов не
  // складываются, решение 1). Числа, которые были здесь до выписок, считались по
  // машине держателя: они отвечали не на тот вопрос, что задаёт карточка карты.
  const spentInMonth = roundTenth(
    spent.data.filter((r) => r.product === cardProduct(c.fuel_type)).reduce((sum, r) => sum + Number(r.liters), 0),
  );
  // Только колонки карточки (AGENTS.md: без лишнего в payload) — card_id и vehicle_id
  // функции нужны реестру, карточке нет.
  const refuels: CardRefuel[] = (refuelRows ?? []).map((r) => ({
    id: r.id,
    occurred_at: r.occurred_at,
    occurred_local: r.occurred_local,
    product: r.product,
    price_id: r.price_id,
    voided_at: r.voided_at,
    doc_statement_id: r.doc_statement_id,
    station: r.station,
    vehicle: r.vehicle,
    here: r.here === true,
    liters: Number(r.liters),
    net_amount: r.net_amount == null ? null : Number(r.net_amount),
    doc_net_amount: r.doc_net_amount == null ? null : Number(r.doc_net_amount),
  }));
  const cardNorm = c.consumption_norm == null ? null : Number(c.consumption_norm);

  return {
    card: {
      ...c,
      consumption_norm: cardNorm,
      monthly_limit_liters:
        c.monthly_limit_liters == null ? null : Number(c.monthly_limit_liters),
      holderName: c.current_holder_id ? (names.get(c.current_holder_id) ?? null) : null,
      health: cardHealth(c.status, c.valid_until, today),
      plateNumber: vehicle?.plate_number ?? null,
      // Расход машины карточка карты не показывает (он живёт в реестре карт и в аналитике топлива).
      actualConsumption: null,
      norm: cardNorm,
      normSource: cardNorm != null ? "card" : null,
      overspendPct: null,
      overspend: false,
      spentInMonth,
      unit: cardUnitKeys(c.fuel_type),
      metricsApply,
    },
    history: merged.slice(0, CARD_HISTORY_PREVIEW),
    historyMore: merged.length > CARD_HISTORY_PREVIEW,
    hasPin,
    voidable,
    latestMove,
    refuels,
  };
}

/** Автор строки журнала: имя и признак «это поддержка KEPwise». */
export type JournalAuthor = { name: string; support: boolean };

/**
 * Авторы журнала карты — функцией 189 (`fuel_card_journal_authors`), а не чтением
 * `profiles`: RLS профилей пускает только имена АКТИВНЫХ коллег, и в «Истории» терялись
 * имя того, чьё членство потом деактивировали, и поддержка KEPwise, смотревшая PIN
 * (ночной аудит 27.09). Отказ функции — запасной путь через профили, и строка в лог.
 */
async function journalAuthors(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  cardId: string,
  ids: (string | null)[],
): Promise<Map<string, JournalAuthor>> {
  const wanted = [...new Set(ids.filter(Boolean) as string[])];
  if (!wanted.length) return new Map();
  const { data, error } = await supabase.rpc("fuel_card_journal_authors", { p_org: orgId, p_card: cardId });
  if (!error && Array.isArray(data)) {
    return new Map(
      (data as { user_id: string; full_name: string | null; is_support: boolean }[]).map((r) => [
        r.user_id,
        { name: r.full_name ?? "", support: r.is_support === true },
      ]),
    );
  }
  console.error("[cards] journal authors:", error?.message ?? "no data");
  const fallback = await authorNames(supabase, wanted);
  return new Map([...fallback].map(([id, name]) => [id, { name, support: false }]));
}

function pinRow(a: FuelCardPinAccess, authors: Map<string, JournalAuthor>) {
  const who = authors.get(a.user_id);
  return { ...a, userName: who?.name ?? "", userIsSupport: who?.support ?? false };
}

function moveRow(m: FuelCardMove, authors: Map<string, JournalAuthor>) {
  const who = m.moved_by ? authors.get(m.moved_by) : undefined;
  return { ...m, authorName: who?.name ?? "", authorIsSupport: who?.support ?? false };
}

/** Строки передач для ленты: имя держателя и автора. */
function toHandoverRows(
  hs: FuelCardHandover[],
  names: Map<string, string>,
  authors: Map<string, JournalAuthor>,
): HandoverRow[] {
  return hs.map((h) => {
    const who = h.recorded_by ? authors.get(h.recorded_by) : undefined;
    const voider = h.voided_by ? authors.get(h.voided_by) : undefined;
    return {
      ...h,
      voidedByName: voider?.name ?? "",
      voidedBySupport: voider?.support ?? false,
      employeeName: h.employee_id ? (names.get(h.employee_id) ?? null) : null,
      // Автора нет только у системной записи (161) — что писать вместо него,
      // решает экран: перевод не место в слое данных. Так же и «поддержка KEPwise».
      authorName: who?.name ?? "",
      authorIsSupport: who?.support ?? false,
    };
  });
}

/**
 * Имена сотрудников по id — включая архивных: в истории карты стоят и те, кто
 * давно уволен, и без имени строка «Выдана» ничего не говорила бы.
 *
 * Сначала — функцией 198 `fuel_card_journal_employees`: после переноса карты держатели
 * старых передач числятся в прежней локации, и RLS этой их имён не отдаёт. Отказ функции —
 * запасной путь чтением своей локации (как у авторов журнала).
 */
async function employeeNames(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  cardId: string,
  ids: (string | null)[],
): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean) as string[])];
  if (!unique.length) return new Map();
  const journal = await supabase.rpc("fuel_card_journal_employees", { p_org: orgId, p_card: cardId });
  const out = new Map<string, string>();
  if (!journal.error && Array.isArray(journal.data)) {
    for (const r of journal.data as { employee_id: string; full_name: string | null }[]) {
      out.set(r.employee_id, r.full_name ?? "");
    }
  } else {
    console.error("[cards] journal employees:", journal.error?.message ?? "no data");
  }
  const missing = unique.filter((id) => !out.has(id));
  if (!missing.length) return out;
  const { data, error } = await supabase
    .from("employees")
    .select("id, full_name")
    .eq("organization_id", orgId)
    .in("id", missing);
  if (error) console.error("[cards] history employee names:", error.message);
  for (const e of data ?? []) out.set(e.id as string, e.full_name as string);
  return out;
}

/**
 * Вся история карты — для экрана «Вся история». Журналы растут без потолка,
 * поэтому страницами (readAll), с порядком для стабильной пагинации.
 */
export async function getCardHistory(
  orgId: string,
  cardId: string,
  tz: string | null | undefined,
): Promise<{
  card: Pick<FuelCard, "id" | "card_number" | "provider" | "fuel_type">;
  events: CardHistoryEvent[];
  /** Часть журнала не прочиталась — экран обязан сказать, что лента неполная. */
  incomplete: boolean;
} | null> {
  const supabase = await createClient();
  const [{ data: card }, handovers, pins, moves] = await Promise.all([
    supabase
      .from("fuel_cards")
      .select("id, card_number, provider, fuel_type")
      .eq("organization_id", orgId)
      .eq("id", cardId)
      .maybeSingle(),
    readAll<FuelCardHandover>((from, to) =>
      supabase
        .from("fuel_card_handovers")
        .select("*")
        .eq("organization_id", orgId)
        .eq("card_id", cardId)
        .order("occurred_on", { ascending: false })
        .order("created_at", { ascending: false })
        .order("id")
        .range(from, to),
    ),
    readAll<FuelCardPinAccess>((from, to) =>
      supabase
        .from("fuel_card_pin_access")
        .select("*")
        .eq("organization_id", orgId)
        .eq("card_id", cardId)
        .order("occurred_at", { ascending: false })
        .order("id")
        .range(from, to),
    ),
    readAll<FuelCardMove>((from, to) =>
      supabase
        .from("fuel_card_moves")
        .select("*")
        .eq("organization_id", orgId)
        .eq("card_id", cardId)
        .order("created_at", { ascending: false })
        .order("id")
        .range(from, to),
    ),
  ]);
  if (!card) return null;
  if (moves.error) console.error("[cards] history moves:", moves.error.message);
  // Неполная история — не «история»: молчать об обрыве нельзя.
  if (handovers.error) console.error("[cards] history handovers:", handovers.error.message);
  if (pins.error) console.error("[cards] history pin views:", pins.error.message);
  const [authors, names] = await Promise.all([
    journalAuthors(supabase, orgId, cardId, [
      ...handovers.data.flatMap((h) => [h.recorded_by, h.voided_by]),
      ...pins.data.map((a) => a.user_id),
      ...moves.data.map((m) => m.moved_by),
    ]),
    employeeNames(supabase, orgId, cardId, handovers.data.map((h) => h.employee_id)),
  ]);
  return {
    card: card as Pick<FuelCard, "id" | "card_number" | "provider" | "fuel_type">,
    events: mergeCardHistory(
      toHandoverRows(handovers.data, names, authors),
      pins.data.map((a) => pinRow(a, authors)),
      tz,
      moves.data.map((m) => moveRow(m, authors)),
    ),
    incomplete: !!handovers.error || !!pins.error || !!moves.error,
  };
}

/**
 * Один сотрудник: в штате этой локации и не в архиве (R4, отмена передачи). Отдельной функцией,
 * а не в `getCard`: карточка не читает список сотрудников (перф, ночной аудит 27.09) — только
 * одну строку по id.
 */
async function employeeActiveHere(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  employeeId: string,
) {
  return supabase
    .from("employees")
    .select("id")
    .eq("organization_id", orgId)
    .eq("id", employeeId)
    .is("archived_at", null)
    .maybeSingle();
}

/**
 * Локации, куда человек может перенести карту (198): другие локации своей компании, где у
 * него есть право записи «Топливо». Членства — свои строки (RLS пускает к своим). Одна
 * локация — пустой список без похода в базу.
 */
export async function getCardMoveTargets<T extends { id: string }>(
  userId: string,
  currentOrgId: string,
  depots: T[],
): Promise<T[]> {
  const others = depots.filter((d) => d.id !== currentOrgId);
  if (!others.length) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("organization_members")
    .select("organization_id, is_owner, module_access")
    .eq("user_id", userId)
    .eq("is_active", true)
    .in("organization_id", others.map((d) => d.id));
  if (error) {
    console.error("[cards] move targets:", error.message);
    return [];
  }
  return cardMoveTargets(others, currentOrgId, (data ?? []) as FuelMembership[]);
}

/**
 * Какие метки заняты живыми (не архивными) картами в локациях переноса (QA 28.09, U4): форма
 * заранее говорит, что метку снимут, и предлагает вернуть прежнюю, только если та свободна.
 * Читает под RLS человека — в целевых локациях у него право «Топливо» (иначе их нет в списке).
 * Ключ — `${локация}|${метка}`. Отказ чтения — пустое множество: база всё равно решит сама.
 */
export async function getTakenCardLabels(orgIds: string[], labels: string[]): Promise<Set<string>> {
  const wanted = [...new Set(labels.map((l) => l.trim()).filter(Boolean))];
  if (!orgIds.length || !wanted.length) return new Set();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("fuel_cards")
    .select("organization_id, label")
    .in("organization_id", orgIds)
    .in("label", wanted)
    .neq("status", "archived");
  if (error) {
    console.error("[cards] taken labels:", error.message);
    return new Set();
  }
  return new Set((data ?? []).map((r) => `${r.organization_id as string}|${r.label as string}`));
}
