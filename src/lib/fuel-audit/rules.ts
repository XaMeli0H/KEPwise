// src/lib/fuel-audit/rules.ts — движок правил аудита топлива, § 5.4 спека.
//
// Чистая функция: никакой базы, никаких запросов и никакого «сейчас». Каждый момент
// приходит параметром, контекст собирает вызывающий (пересчёт находок). Иначе правила
// нельзя было бы прогнать на границе — а весь смысл этого файла в границах.
//
// Два обещания, которые движок даёт человеку:
//  — не упрекать без основания: нет бака, нормы, земли, точек одометра — правило
//    МОЛЧИТ. Незаполненная настройка видна отдельным блоком «почему расхода ещё нет»
//    (решение 34), а не находкой на водителя;
//  — числа вместо кода: на экране человек читает, что именно отклонилось, словами и
//    цифрами (решения 24 и 35). Поэтому `details` обязаны содержать всё, из чего
//    складывается фраза: литры и бак, часы и порог, факт и норму.
//
// Каждый продукт считается отдельно (решение 1): ёмкость и норма берутся ЭТОГО продукта.
//
// AdBlue вне аудита (решение владельца 12.11.2026, `audited.ts`): заправки AdBlue движок не
// видит вовсе — ни одно правило не выдаёт по ним замечание, «расход AdBlue» не считается
// (N, A11), без привязки они не идут в A9. Отсев — на входе `runRules` и в выборе продуктов
// правил периода; интервалы расхода не трогаем: они строятся по одометру, и дизель в них
// считается так же, как раньше.
import { isAuditedProduct } from "./audited";
import { drivenDays } from "./driven-days";
import { consumptionForPeriod, consumptionIntervals, type Interval } from "./consumption";
import { buildGroups, groupKeyOf, lastYearBound, LAST_YEAR_FACTOR, type GroupMember } from "./groups";
import { invoiceHalfKey, invoicePeriodFor } from "./period";
import type { StatusEvent } from "@/lib/fleet/status-at";
import type { AssignmentSpan } from "@/lib/fleet/driver-at";
import { isOverConsumption, theoreticalLiters } from "@/lib/fuel/calc";
import type { AuditSettings } from "./audit-settings";
import { a9JournalSince, a9Kind, type A9Journal, type A9Kind } from "./a9-kind";
import { ACT_ODOMETER_MIN_GROWTH_KM } from "@/lib/fleet/odometer-rules";
import { dateIn } from "@/lib/i18n/datetime";
import type { FuelProduct, FuelTransactionResolution, VehicleFuelType } from "@/types/database";

export type RuleCode =
  | "A1" | "A2" | "A3" | "A4" | "A5" | "A6" | "A7" | "A8" | "A9" | "A10" | "A11" | "P" | "N" | "K";

export type Finding = {
  rule: RuleCode;
  severity: "hard" | "soft" | "info";
  subjectKind: "transaction" | "vehicle_period" | "card_period";
  transactionId?: string;
  vehicleId?: string;
  cardId?: string;
  periodFrom?: string;
  periodTo?: string;
  /** Числа, из которых экран строит фразу вместо кода правила (решение 24). */
  details: Record<string, string | number>;
  /** Память «мы это уже смотрели»: по нему пересчёт находит находку и не трогает статус. */
  dedupeKey: string;
};

/** Заправка с уже разрешённой привязкой — то, что отдаёт `resolveTransaction` плюс её ключ. */
export type RuleTransaction = {
  /** Натуральный ключ строки (`tx_key`, решение 11): переживает перезагрузку выписки. */
  txKey: string;
  id: string | null;
  /** Номер как в выписке: есть даже у карты, которой нет в реестре. */
  cardNumber: string;
  cardId: string | null;
  employeeId: string | null;
  vehicleId: string | null;
  resolution: FuelTransactionResolution;
  /** Момент (timestamptz) — для сравнения со статусами и актами. */
  occurredAt: string;
  /** «2026-09-20T17:16» в поясе организации — календарь и часы правил A4–A6, A8. */
  occurredLocal: string;
  liters: number;
  product: FuelProduct;
  priceId: string | null;
  /**
   * Строку подтвердил счёт (`doc_statement_id`, 168): сумму за неё назвал документ, и
   * «нет цены» (A10) о ней — ложь (ночной аудит 27.09: A10 выпадал на каждую строку
   * счёта у фирмы, которая грузит PDF и договорных цен не заводит).
   */
  docPriced?: boolean;
};

export type RuleVehicle = {
  id: string;
  /** Текущий статус — запасной ответ `vehicleStatusAt`, когда истории нет. */
  status: string;
  fuelType: VehicleFuelType;
  tankLiters: number | null;
  adblueTankLiters: number | null;
  batteryKwh: number | null;
  avgFuelConsumption: number | null;
  avgKwhConsumption: number | null;
  avgAdblueConsumption: number | null;
  /**
   * Признаки группы сравнения (A11, § 5.5). Необязательны намеренно: пока
   * вызывающий их не подаёт, A11 молчит — это честнее, чем сравнивать машину с
   * парком «вообще». `locationId` — организация машины: депо у нас отдельная
   * организация (решение 46).
   */
  make?: string | null;
  model?: string | null;
  vehicleType?: string | null;
  locationId?: string | null;
};

/**
 * Поданный акт передачи: момент подписи — центр окна правила A7. Стороны акта
 * объясняют заправку рядом с ним (решение владельца №529): сдающий заправился ДО
 * акта, принимающий — ПОСЛЕ. Остальное у акта — по-прежнему критично.
 */
export type RuleHandoverAct = {
  vehicleId: string;
  submittedAt: string;
  fromEmployeeId?: string | null;
  toEmployeeId?: string | null;
};

/**
 * Заправку у акта объясняет сам акт: держатель карты — сдающий и заправился до
 * подписи или принимающий и заправился после (KW BL 87: водитель заправил машину
 * утром и вечером сдал её — три ложные критические A7).
 */
export function handoverExplainsFuelling(act: RuleHandoverAct, employeeId: string | null, occurredAt: string): boolean {
  if (!employeeId) return false;
  const tx = instant(occurredAt);
  const at = instant(act.submittedAt);
  if (act.fromEmployeeId === employeeId && tx <= at) return true;
  if (act.toEmployeeId === employeeId && tx >= at) return true;
  return false;
}

export type RulePeriod = {
  /** Границы периода датами — они же в находке и в подписи на экране. */
  from: string;
  to: string;
  /** Половина счёта, «2026-09-H2»: ключ периодных правил (решение 27). */
  half: string;
  /**
   * Те же границы моментами. Считает их вызывающий — у него пояс организации:
   * `Date.parse("2026-09-16T00:00")` без смещения означает часы МАШИНЫ, а сервер в
   * облаке живёт по UTC, и полночь по Берлину уехала бы на два часа вместе со всеми
   * интервалами расхода.
   */
  fromAt: string;
  toAt: string;
};

/**
 * Всё, что нужно правилам, и ничего сверх. Собирает вызывающий (пересчёт находок):
 * сюда приходят только НЕаннулированные заправки и точки одометра — аннулирование
 * означает «этой строки не было» (решения 12 и 15), и фильтровать его дважды значило
 * бы иметь два ответа на один вопрос.
 */
export type RuleContext = {
  period: RulePeriod;
  transactions: RuleTransaction[];
  /**
   * Заправки ДО начала периода — день разбега правила A1 и больше ничей. Пара
   * «23:40 пятнадцатого и 02:10 шестнадцатого» лежит попёрек границы половины
   * счёта: та же карта, три часа, и ни один прогон не видел обеих строк сразу.
   *
   * Список отдельный намеренно. Влей эти строки в `transactions` — и A3, A4, A5,
   * A6, A10 начали бы выдавать находки на чужую половину: на экране этой половины
   * таких заправок нет, а упрёк по ним есть. Находку A1 пара рождает в половине
   * ВТОРОЙ строки (подозрительна именно она), поэтому пара, лежащая в разбеге
   * целиком, здесь молчит: её разобрал прогон своей половины.
   */
  lookbackTransactions?: RuleTransaction[];
  /**
   * Машины, по которым идут и построчные правила, и правила периода (P, N, A11, K). С 230
   * пересчёт один на компанию, и сюда приходят машины ВСЕХ её локаций; группа сравнения A11
   * по-прежнему режется локацией машины (`locationId`, прогулка п. 8).
   */
  vehicles: RuleVehicle[];
  /**
   * Машины ДРУГИХ локаций компании, к которым резолвер привязал заправки этой (201):
   * выписку получает фирма, а машина стоит в депо. Их видят ТОЛЬКО построчные правила
   * (A2, A7, A8) — бак, статус и акт машины нужны строке, где бы она ни лежала. Правила
   * периода по ним молчат: расход и пробег машины депо считает прогон депо (одометр там),
   * иначе одна машина получила бы N и K в двух локациях сразу.
   */
  transactionVehicles?: RuleVehicle[];
  /** События статусов по машинам; ключ — `vehicleId`. Пусто — истории нет. */
  statusEvents: Record<string, StatusEvent[]>;
  /**
   * Журнал закреплений по машинам; ключ — `vehicleId`. Правилу P нужен ответ «был ли у
   * машины водитель» (решение №501). Машины нет в карте — журнала нет, P считает весь отрезок.
   */
  assignmentSpans?: Record<string, AssignmentSpan[]>;
  handovers: RuleHandoverAct[];
  /**
   * ISO-дата → ключ праздника (`HolidayKey` из `holidaysBetween`). ПУСТАЯ карта —
   * законное состояние: земля организации не задана, и A5 обязано молчать (решение 37).
   */
  holidays: ReadonlyMap<string, string>;
  /**
   * Праздники ПО ЛОКАЦИИ МАШИНЫ (230, прогулка п. 7): с 06.10 пересчёт один на компанию, а
   * земля у депо может быть своя (берлинское депо и бранденбургская голова). Ключ —
   * `vehicleId`, значение — карта праздников земли её локации (пустая — земля не задана,
   * A5 и вычет праздников в K молчат). Машины нет в карте или у заправки нет машины —
   * действует `holidays` (земля головной организации).
   */
  vehicleHolidays?: Record<string, ReadonlyMap<string, string>>;
  /** Интервалы расхода по машинам из `buildIntervals`; ключ — `vehicleId`. */
  intervals: Record<string, Interval[]>;
  /**
   * Календарный месяц этой половины — период A11 (решение владельца №634, 09.12): расход
   * за полмесяца скачет от того, в какую половину попал полный бак и в какую — показание
   * одометра (KW BL 83: ≈21,7 за 1–15.11 при 14,1 за ноябрь), и «выше группы» оказывалось
   * ложным. За месяц литры и километры сходятся, и число совпадает с «Аналитикой». Обе
   * половины месяца выдают одну и ту же находку под месячным ключом. Нет поля (старые
   * тесты движка) — A11 считается за половину, как до 09.12.
   */
  monthPeriod?: RulePeriod;
  /**
   * Расход того же периода ПРОШЛОГО года, л/100 км или кВт·ч/100 км:
   * `vehicleId` → продукт → число. Запасная граница A11, когда группа не
   * набралась (решение 53). Нет числа — правило молчит.
   */
  lastYearConsumption?: Record<string, Partial<Record<FuelProduct, number>>>;
  /** Пояс организации — для справки в находке; вся арифметика идёт по моментам. */
  tz: string;
  /**
   * Начало журналов и FLEX — вид заправки A9 (`a9-kind.ts`, решения №601, №602). Нет —
   * каждая непривязанная заправка настоящая, как до 08.12.
   */
  a9Journal?: A9Journal;
};

const HOUR_MS = 3_600_000;
/** A7: акт подписывают не в ту же секунду, когда машину отдали, — окно вокруг подписи. */
const HANDOVER_WINDOW_MS = 2 * HOUR_MS;
const OFF_ROAD = new Set(["in_maintenance", "out_of_service"]);

/**
 * Машина «не на ходу» в момент заправки — и с какого момента. Решения владельца 08.12:
 * - только по ЗАПИСАННОМУ событию до заправки. Без него статус выводился из
 *   `previousStatus` следующего события, то есть из догадки (KW BL 306: событий до
 *   заправок нет, а три жёсткие A7 стояли);
 * - акт выдачи водителю после этого события возвращает машину на ход, даже если ремонт
 *   тогда не закрыли (KW BL 83, 62: забрали из сервиса по акту, ремонт держал статус).
 */
export function offRoadAt(
  events: readonly StatusEvent[],
  acts: readonly RuleHandoverAct[],
  vehicleId: string,
  at: string,
): { status: string; since: string } | null {
  const atMs = instant(at);
  let last: StatusEvent | undefined;
  for (const e of events) {
    if (instant(e.createdAt) <= atMs && (!last || instant(e.createdAt) >= instant(last.createdAt))) last = e;
  }
  if (!last || !OFF_ROAD.has(last.newStatus)) return null;
  const sinceMs = instant(last.createdAt);
  const issued = acts.some(
    (h) =>
      h.vehicleId === vehicleId &&
      Boolean(h.toEmployeeId) &&
      instant(h.submittedAt) > sinceMs &&
      instant(h.submittedAt) <= atMs,
  );
  return issued ? null : { status: last.newStatus, since: last.createdAt };
}
/**
 * Коридор правдоподобия задан для дизеля и бензина (5–35 л/100 км). Для электро пороги
 * вводит владелец, и до тех пор P по нему не считается. AdBlue вне аудита (12.11).
 */
const CORRIDOR_PRODUCTS = new Set<FuelProduct>(["diesel", "petrol"]);
const UNRESOLVED = (r: FuelTransactionResolution) => r !== "resolved" && r !== "override";

const instant = (iso: string) => new Date(iso).getTime();
/** Праздники земли локации машины; машины нет — земли головной (`ctx.holidays`). */
const holidaysFor = (ctx: RuleContext, vehicleId: string | null | undefined): ReadonlyMap<string, string> =>
  (vehicleId ? ctx.vehicleHolidays?.[vehicleId] : undefined) ?? ctx.holidays;
/**
 * Ход времени для правил «подряд» и «за день». При равном моменте — по ключу,
 * чтобы два прогона на одних данных дали один и тот же список.
 */
const byMoment = (a: RuleTransaction, b: RuleTransaction) =>
  instant(a.occurredAt) - instant(b.occurredAt) || a.txKey.localeCompare(b.txKey);
const round = (n: number, digits = 2) => Math.round(n * 10 ** digits) / 10 ** digits;

/** Номер карты в выписках встречается с пробелами («7008 4412 0001») — ключ без них. */
const cardKey = (number: string) => number.replace(/\s+/g, "").toLowerCase();

/**
 * Половина счёта в виде «2026-09-H2» — ключ периодных находок. Считаем её из тех же
 * функций, что и весь модуль: своя арифметика дат разошлась бы с экраном в феврале.
 */
export function halfKeyFor(date: string): string {
  const half = invoicePeriodFor(date);
  const key = invoiceHalfKey(half.from, half.to);
  return `${half.from.slice(0, 7)}-${key === "fuelHalfFirst" ? "H1" : "H2"}`;
}

/** Ёмкость ЭТОГО продукта (решение 1). У «прочего» ёмкости нет и быть не может. */
function capacityOf(v: RuleVehicle, product: FuelProduct): number | null {
  switch (product) {
    case "diesel":
    case "petrol":
      return v.tankLiters;
    case "adblue":
      return v.adblueTankLiters;
    case "electric":
      return v.batteryKwh;
    default:
      return null;
  }
}

/** Норма ЭТОГО продукта (решение 28): одна колонка на все означала бы молчание для электро. */
function normOf(v: RuleVehicle, product: FuelProduct): number | null {
  switch (product) {
    case "diesel":
    case "petrol":
      return v.avgFuelConsumption;
    case "adblue":
      return v.avgAdblueConsumption;
    case "electric":
      return v.avgKwhConsumption;
    default:
      return null;
  }
}

/** ISO-день недели: 1 — понедельник, 7 — воскресенье (как в настройках и в Postgres). */
function isoWeekday(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return wd === 0 ? 7 : wd;
}

export function runRules(ctx: RuleContext, s: AuditSettings): Finding[] {
  const out: Finding[] = [];
  // Построчным правилам — и машины депо (201); циклы правил периода идут по `ctx.vehicles`.
  const vehicles = new Map([...(ctx.transactionVehicles ?? []), ...ctx.vehicles].map((v) => [v.id, v]));
  // Порядок задаём здесь: выборка приходит новыми вверх, а правилам «подряд» и
  // «за день» нужен ход времени. AdBlue отсеиваем здесь, один раз для всех правил
  // заправки (12.11): дальше по файлу заправки AdBlue нет нигде, и ни A1–A10, ни A9
  // о ней не узнают.
  const txs = ctx.transactions.filter((t) => isAuditedProduct(t.product)).sort(byMoment);
  const period = { periodFrom: ctx.period.from, periodTo: ctx.period.to };

  const txSubject = (tx: RuleTransaction) => ({
    subjectKind: "transaction" as const,
    transactionId: tx.id ?? undefined,
    vehicleId: tx.vehicleId ?? undefined,
    cardId: tx.cardId ?? undefined,
    ...period,
  });

  // ——— A1: две заправки одной карты подряд ———————————————————————————————
  // Группа — карта И продукт: дизель и бензин одной картой — не «заправился дважды».
  //
  // К заправкам периода добавляем день разбега (`lookbackTransactions`): пара
  // «23:40 пятнадцатого и 02:10 шестнадцатого» иначе невидима — граница половины
  // счёта делит её пополам, и это ровно та форма, которой прячут вторую заправку.
  // Разбег живёт ТОЛЬКО в этом правиле, дальше по файлу идёт чистый `txs`.
  const periodStart = `${ctx.period.from}T00:00`;
  const inPeriod = new Set(txs.map((t) => t.txKey));
  const earlier = (ctx.lookbackTransactions ?? []).filter(
    // Половину счёта определяет местный календарь выписки, как везде в движке.
    // Проверяем здесь, а не только у вызывающего: строка периода, пришедшая
    // вторым списком, иначе встала бы в пару сама с собой. AdBlue — вне аудита.
    (t) => t.occurredLocal < periodStart && !inPeriod.has(t.txKey) && isAuditedProduct(t.product),
  );
  const byCardProduct = new Map<string, RuleTransaction[]>();
  for (const tx of [...earlier, ...txs].sort(byMoment)) {
    const key = `${cardKey(tx.cardNumber)}|${tx.product}`;
    const list = byCardProduct.get(key) ?? [];
    list.push(tx);
    byCardProduct.set(key, list);
  }
  for (const list of byCardProduct.values()) {
    for (let i = 1; i < list.length; i++) {
      // Обе строки из разбега — пара целиком в ПРОШЛОЙ половине, и находку по ней
      // выдал прогон той половины. Иначе она появилась бы второй раз, да ещё с
      // периодом, которого на экране не видно.
      if (!inPeriod.has(list[i].txKey)) continue;
      const gap = instant(list[i].occurredAt) - instant(list[i - 1].occurredAt);
      if (gap >= s.a1Hours * HOUR_MS) continue;
      // Находка — на ВТОРУЮ: первая заправка сама по себе вопросов не вызывает.
      out.push({
        rule: "A1",
        severity: "soft",
        ...txSubject(list[i]),
        details: {
          hoursSince: round(gap / HOUR_MS),
          thresholdHours: s.a1Hours,
          liters: list[i].liters,
          product: list[i].product,
          previousAt: list[i - 1].occurredLocal,
          previousLiters: list[i - 1].liters,
        },
        dedupeKey: `A1:tx:${list[i].txKey}`,
      });
    }
  }

  // ——— A2: залито больше бака ————————————————————————————————————————————
  // Машины без ёмкости копим, чтобы сказать о них ОДИН раз (решение 16): в первый
  // месяц баки не заполнены почти нигде, и находка на каждую строку похоронила бы
  // настоящие отклонения под сотнями одинаковых.
  const noCapacity = new Map<string, { products: Set<FuelProduct>; count: number }>();
  for (const tx of txs) {
    const veh = tx.vehicleId ? vehicles.get(tx.vehicleId) : undefined;
    if (!veh || tx.product === "other") continue;
    const capacity = capacityOf(veh, tx.product);
    if (capacity === null) {
      const entry = noCapacity.get(veh.id) ?? { products: new Set<FuelProduct>(), count: 0 };
      entry.products.add(tx.product);
      entry.count += 1;
      noCapacity.set(veh.id, entry);
      continue;
    }
    const limit = (capacity * s.a2TankPercent) / 100;
    if (tx.liters <= limit) continue;
    out.push({
      rule: "A2",
      severity: "hard",
      ...txSubject(tx),
      details: { liters: tx.liters, capacity, limit: round(limit), product: tx.product, date: tx.occurredLocal.slice(0, 10) },
      dedupeKey: `A2:tx:${tx.txKey}`,
    });
  }
  for (const [vehicleId, entry] of noCapacity) {
    out.push({
      rule: "A2",
      severity: "info",
      subjectKind: "vehicle_period",
      vehicleId,
      ...period,
      details: {
        reason: "no_tank",
        products: [...entry.products].join(", "),
        transactions: entry.count,
      },
      // Ключ без периода: «бак не задан» — свойство карточки машины, а не месяца.
      dedupeKey: `A2:veh:${vehicleId}:no_tank`,
    });
  }

  // ——— A3, A4, A5, A6, A7, A10: построчные правила ————————————————————————
  for (const tx of txs) {
    const date = tx.occurredLocal.slice(0, 10);
    const time = tx.occurredLocal.slice(11, 16);

    if (tx.liters < s.a3MinLiters) {
      out.push({
        rule: "A3",
        severity: "soft",
        ...txSubject(tx),
        details: { liters: tx.liters, threshold: s.a3MinLiters, product: tx.product, date },
        dedupeKey: `A3:tx:${tx.txKey}`,
      });
    }

    const weekday = isoWeekday(date);
    if (!s.workDays.includes(weekday)) {
      out.push({
        rule: "A4",
        severity: "soft",
        ...txSubject(tx),
        details: { date, weekday, liters: tx.liters, time },
        dedupeKey: `A4:tx:${tx.txKey}`,
      });
    }

    // Пустая карта праздников значит «земля не задана», а не «праздников нет». Земля —
    // локации машины заправки; без машины — головной организации (230, прогулка п. 7).
    const holidays = holidaysFor(ctx, tx.vehicleId);
    const holiday = holidays.size > 0 ? holidays.get(date) : undefined;
    if (holiday) {
      out.push({
        rule: "A5",
        severity: "soft",
        ...txSubject(tx),
        details: { date, holiday, liters: tx.liters, time },
        dedupeKey: `A5:tx:${tx.txKey}`,
      });
    }

    // Сравнение строк «ЧЧ:ММ» — обе стороны в поясе организации: occurred_local
    // приходит из файла выписки уже местным временем.
    if (time && (time < s.a6From || time > s.a6To)) {
      out.push({
        rule: "A6",
        severity: "soft",
        ...txSubject(tx),
        details: { time, from: s.a6From, to: s.a6To, date, liters: tx.liters },
        dedupeKey: `A6:tx:${tx.txKey}`,
      });
    }

    const veh = tx.vehicleId ? vehicles.get(tx.vehicleId) : undefined;
    if (veh) {
      const offRoad = offRoadAt(ctx.statusEvents[veh.id] ?? [], ctx.handovers, veh.id, tx.occurredAt);
      // Возврат и выдача — два акта подряд (сдающий → площадка, площадка → принимающий).
      // Заправку объясняет ЛЮБОЙ акт рядом: сдающий заправился до возврата, принимающий
      // после выдачи. Иначе второй акт пары поднимал ложную A7 (Sigma, KW BL 303/55/900).
      const near = ctx.handovers.filter(
        (h) =>
          h.vehicleId === veh.id &&
          Math.abs(instant(h.submittedAt) - instant(tx.occurredAt)) <= HANDOVER_WINDOW_MS,
      );
      const act = near.some((h) => handoverExplainsFuelling(h, tx.employeeId, tx.occurredAt))
        ? undefined
        : near[0];
      // Одна находка на строку: два повода сказать «машина не на ходу» — это один
      // разговор с человеком, а не два.
      if (offRoad) {
        out.push({
          rule: "A7",
          severity: "hard",
          ...txSubject(tx),
          details: { reason: "status", status: offRoad.status, since: offRoad.since, date, time, liters: tx.liters },
          dedupeKey: `A7:tx:${tx.txKey}`,
        });
      } else if (act) {
        out.push({
          rule: "A7",
          severity: "hard",
          ...txSubject(tx),
          details: {
            reason: "handover",
            actSubmittedAt: act.submittedAt,
            windowHours: HANDOVER_WINDOW_MS / HOUR_MS,
            date,
            time,
            liters: tx.liters,
          },
          dedupeKey: `A7:tx:${tx.txKey}`,
        });
      }
    }

    if (tx.priceId === null && !tx.docPriced) {
      out.push({
        rule: "A10",
        severity: "info",
        ...txSubject(tx),
        details: { reason: "no_price", product: tx.product, date, liters: tx.liters },
        dedupeKey: `A10:tx:${tx.txKey}`,
      });
    }
  }

  // ——— A8: за календарный день по карте залито больше бака ————————————————
  // Ключ — карта и день (решение 27), поэтому находка на них одна. Считаем по каждому
  // продукту отдельно и называем тот, что перелит сильнее: дизель и бензин в один
  // день — это два разных бака, их суммирование выдумало бы перелив на ровном месте.
  const byCardDay = new Map<string, Map<FuelProduct, RuleTransaction[]>>();
  for (const tx of txs) {
    if (!tx.vehicleId || tx.product === "other") continue;
    const key = `${tx.cardId ?? cardKey(tx.cardNumber)}|${tx.occurredLocal.slice(0, 10)}`;
    const byProduct = byCardDay.get(key) ?? new Map<FuelProduct, RuleTransaction[]>();
    byProduct.set(tx.product, [...(byProduct.get(tx.product) ?? []), tx]);
    byCardDay.set(key, byProduct);
  }
  for (const [key, byProduct] of byCardDay) {
    const [cardPart, date] = key.split("|");
    let worst: { product: FuelProduct; liters: number; capacity: number; rows: RuleTransaction[] } | null = null;
    for (const [product, rows] of byProduct) {
      const veh = rows.map((r) => (r.vehicleId ? vehicles.get(r.vehicleId) : undefined)).find(Boolean);
      const capacity = veh ? capacityOf(veh, product) : null;
      if (capacity === null) continue; // бак не задан — об этом говорит info A2, а не hard
      const liters = round(rows.reduce((sum, r) => sum + r.liters, 0));
      if (liters <= capacity) continue;
      if (!worst || liters - capacity > worst.liters - worst.capacity) worst = { product, liters, capacity, rows };
    }
    if (!worst) continue;
    const first = worst.rows[0];
    out.push({
      rule: "A8",
      severity: "hard",
      subjectKind: "card_period",
      cardId: first.cardId ?? undefined,
      vehicleId: first.vehicleId ?? undefined,
      periodFrom: date,
      periodTo: date,
      details: {
        date,
        liters: worst.liters,
        capacity: worst.capacity,
        product: worst.product,
        count: worst.rows.length,
        card: first.cardNumber,
      },
      dedupeKey: `A8:card:${cardPart}:${date}`,
    });
  }

  // ——— A9: заправки без привязки ——————————————————————————————————————————
  // Одна находка на карту за период счёта (решение 16): пока карта не заведена или
  // журнал передач пуст, непривязанной оказывается КАЖДАЯ её строка.
  // С 08.12 (решения №601, №602) — по виду: до начала журналов и у FLEX-водителя это не
  // нарушение, а спокойная строка (`info`) на карту; настоящие дыры — `hard`, как прежде,
  // с тем же ключом, чтобы не потерять уже принятые решения.
  const unresolved = new Map<string, { kind: A9Kind; rows: RuleTransaction[] }>();
  for (const tx of txs) {
    if (!UNRESOLVED(tx.resolution)) continue;
    const kind = a9Kind(tx, ctx.a9Journal);
    const id = `${kind}|${cardKey(tx.cardNumber)}`;
    const group = unresolved.get(id) ?? { kind, rows: [] };
    group.rows.push(tx);
    unresolved.set(id, group);
  }
  for (const { kind, rows } of unresolved.values()) {
    const key = cardKey(rows[0].cardNumber);
    const reasons = [...new Set(rows.map((r) => r.resolution))].sort();
    const base = {
      count: rows.length,
      reasons: reasons.join(", "),
      card: rows[0].cardNumber,
      liters: round(rows.reduce((sum, r) => sum + r.liters, 0)),
    };
    const journal = ctx.a9Journal;
    const since = kind === "journal" && journal
      ? rows.map((r) => a9JournalSince(r, journal, (at) => dateIn(at, ctx.tz))).filter((d): d is string => Boolean(d)).sort()[0] ?? null
      : null;
    out.push({
      rule: "A9",
      severity: kind === "real" ? "hard" : "info",
      subjectKind: "card_period",
      cardId: rows.find((r) => r.cardId)?.cardId ?? undefined,
      ...period,
      details: kind === "real" ? base : kind === "journal" ? { ...base, kind, ...(since ? { since } : {}) } : { ...base, kind },
      dedupeKey: kind === "real" ? `A9:card:${key}:${ctx.period.half}` : `A9:${kind}:card:${key}:${ctx.period.half}`,
    });
  }

  // ——— P: мусор в данных одометра —————————————————————————————————————————
  for (const veh of ctx.vehicles) {
    const intervals = (ctx.intervals[veh.id] ?? []).filter((iv) => {
      // Интервал принадлежит той половине счёта, в которой он ЗАКОНЧИЛСЯ: иначе один
      // и тот же интервал давал бы находку в двух половинах сразу.
      const to = instant(iv.to);
      return to > instant(ctx.period.fromAt) && to <= instant(ctx.period.toAt);
    });

    type Defect = { reason: "not_growing" | "barely_growing" | "corridor"; interval: Interval; product?: FuelProduct; consumption?: number; deviation: number };
    const defects: Defect[] = [];
    // «Не растёт» — по сырым отрезкам: повтор прежнего числа и есть то, о чём находка. Коридор
    // расхода — по склеенным (`consumptionIntervals`, 05.11): иначе отрезок после повтора нёс
    // километры за несколько недель и давал расход «ниже всякой нормы» уже в следующем месяце.
    const merged = consumptionIntervals(ctx.intervals[veh.id] ?? []).filter((iv) => {
      const to = instant(iv.to);
      return iv.km > 0 && to > instant(ctx.period.fromAt) && to <= instant(ctx.period.toAt);
    });
    // «Почти не вырос» (решение владельца №603, 08.12): «+1 км» за неделю с заправками —
    // та же опечатка или подставленное число, что и ноль, только обходило правило.
    const barely = (iv: Interval) =>
      iv.km > 0 && iv.km < ACT_ODOMETER_MIN_GROWTH_KM && iv.byProduct.some((p) => p.liters > 0);
    for (const iv of [...intervals.filter((iv) => iv.km <= 0 || barely(iv)), ...merged]) {
      // Короткие интервалы не разбираем (решение 33): телематика пишет десятки точек
      // в месяц, и «день, 5 км, одна заправка» даёт 1200 л/100 км каждый такой день.
      if (iv.days < s.pMinDays) continue;
      if (iv.km <= 0 || barely(iv)) {
        // Порог километров сюда не применяем намеренно: у такого интервала км по
        // определению не больше нуля, и правило, которое ждёт ≥ 200, не сработало бы
        // никогда — а решение 30 обещает hard-находку именно на такое показание.
        //
        // Считаются только сутки у водителя и на ходу (решение №501, 07.12.2026): машина
        // на площадке без водителя или в ремонте честно стоит, 0 км там — правда.
        // Журнала закреплений нет вовсе (`null`) — весь отрезок, как прежде.
        const driven = drivenDays(iv.from, iv.to, ctx.assignmentSpans?.[veh.id] ?? [], ctx.statusEvents[veh.id] ?? [], veh.status);
        if (driven !== null && (driven < s.pMinDays || driven <= 0)) continue;
        defects.push({ reason: iv.km <= 0 ? "not_growing" : "barely_growing", interval: iv, deviation: Math.abs(iv.km) });
        continue;
      }
      if (iv.km < s.pMinKm) continue;
      for (const p of iv.byProduct) {
        if (!CORRIDOR_PRODUCTS.has(p.product) || p.consumption === null) continue;
        const below = s.plausibleMin - p.consumption;
        const above = p.consumption - s.plausibleMax;
        if (below <= 0 && above <= 0) continue;
        defects.push({
          reason: "corridor",
          interval: iv,
          product: p.product,
          consumption: p.consumption,
          deviation: Math.max(below, above),
        });
      }
    }
    if (defects.length === 0) continue;

    // Ключ — половина счёта, интервал живёт в деталях (решение 27): аннулирование
    // показания двигает границы интервала, и ключ по интервалу осиротил бы статус
    // «уже смотрели». Поэтому находка одна, а в ней — худший случай и их число.
    // Неверное показание объясняет и весь остальной мусор: называем его первым — ноль,
    // затем «почти не вырос», затем коридор.
    const RANK = { not_growing: 0, barely_growing: 1, corridor: 2 } as const;
    const worst = defects.reduce((a, b) =>
      RANK[a.reason] !== RANK[b.reason] ? (RANK[b.reason] < RANK[a.reason] ? b : a)
        : b.deviation > a.deviation ? b : a,
    );
    out.push({
      rule: "P",
      severity: "hard",
      subjectKind: "vehicle_period",
      vehicleId: veh.id,
      ...period,
      details: {
        reason: worst.reason,
        from: worst.interval.from,
        to: worst.interval.to,
        km: round(worst.interval.km),
        days: round(worst.interval.days, 1),
        intervals: defects.length,
        ...(worst.consumption !== undefined ? { consumption: round(worst.consumption, 1) } : {}),
        ...(worst.product ? { product: worst.product } : {}),
        min: s.plausibleMin,
        max: s.plausibleMax,
      },
      dedupeKey: `P:veh:${veh.id}:${ctx.period.half}`,
    });
  }

  // ——— N: перерасход против нормы машины ——————————————————————————————————
  for (const veh of ctx.vehicles) {
    const intervals = ctx.intervals[veh.id] ?? [];
    if (intervals.length === 0) continue;
    // «Расход AdBlue» не считаем (12.11): литры мочевины с общих карт ложатся на машину
    // держателя карты, и норма AdBlue в аудите больше не участвует.
    const products = new Set<FuelProduct>(
      intervals.flatMap((iv) => iv.byProduct.map((p) => p.product)).filter(isAuditedProduct),
    );

    let worst: { product: FuelProduct; ratio: number; details: Record<string, string | number> } | null = null;
    for (const product of products) {
      const norm = normOf(veh, product);
      // Норма не задана — это незаполненная настройка автопарка (решение 23), а не
      // упрёк водителю: она видна в блоке «почему расхода ещё нет» (решение 34).
      if (norm === null || norm <= 0) continue;
      const per = consumptionForPeriod(intervals, product, ctx.period.fromAt, ctx.period.toAt);
      if (!per || per.consumption === null) continue;
      const theoretical = theoreticalLiters(per.km, norm);
      if (theoretical === null) continue;
      if (!isOverConsumption(per.liters, theoretical, s.normTolerancePercent)) continue;
      // Решение принимает `isOverConsumption`, но границу пересчитываем с точностью до
      // сотых: `100 * 1.15` в двоичной арифметике равно 114,999…, и расход РОВНО по
      // допуску становился находкой. Такая находка неопровержима — человек считает на
      // бумаге 115 и 115, видит «перерасход» и перестаёт верить остальным.
      const limit = theoretical * (1 + s.normTolerancePercent / 100);
      if (round(per.liters - limit, 2) <= 0) continue;
      const ratio = per.liters / theoretical;
      if (worst && ratio <= worst.ratio) continue;
      worst = {
        product,
        ratio,
        details: {
          product,
          consumption: per.consumption,
          norm,
          tolerancePercent: s.normTolerancePercent,
          liters: round(per.liters),
          km: round(per.km),
          theoretical: round(theoretical),
          // Та самая граница, которую человек пересчитает на бумаге: норма плюс допуск.
          limit: round(limit),
          overLiters: round(per.liters - theoretical),
          // Расход посчитан по части периода или по пропорции — экран обязан
          // показать «≈», иначе число выглядит точнее, чем оно есть.
          estimated: per.estimated ? 1 : 0,
        },
      };
    }
    if (!worst) continue;
    out.push({
      rule: "N",
      severity: "soft",
      subjectKind: "vehicle_period",
      vehicleId: veh.id,
      ...period,
      details: worst.details,
      dedupeKey: `N:veh:${veh.id}:${ctx.period.half}`,
    });
  }

  // ——— A11: расход выше своей группы ——————————————————————————————————————
  // Группа собирается здесь, из машин ЭТОГО контекста: сравнение идёт внутри
  // периода и внутри локации (решение 46). Машина с находкой P выпадает и из
  // выборки, и из проверки (§ 5.5): мусор в одометре и границу группе сдвинет,
  // и сам окажется «выбросом». Машина с оценочным расходом, наоборот, остаётся —
  // оценка по пропорции дней это по-прежнему её расход, и экран пишет «≈».
  const brokenOdometer = new Set(out.filter((f) => f.rule === "P").map((f) => f.vehicleId));

  // Месяц, если вызывающий его дал (№634), иначе половина — см. `RuleContext.monthPeriod`.
  const a11Period = ctx.monthPeriod ?? ctx.period;
  type Candidate = { veh: RuleVehicle; product: FuelProduct; consumption: number; estimated: boolean; key: string | null };
  const candidates: Candidate[] = [];
  for (const veh of ctx.vehicles) {
    if (brokenOdometer.has(veh.id)) continue;
    const intervals = ctx.intervals[veh.id] ?? [];
    const products = new Set<FuelProduct>(intervals.flatMap((iv) => iv.byProduct.map((p) => p.product)));
    for (const product of products) {
      // «Прочее» сравнивать не с чем; AdBlue вне аудита (12.11) — его «расход выше группы»
      // и был поводом: 46,3 л/100 км у держателя общей карты при медиане 3,1.
      if (product === "other" || !isAuditedProduct(product)) continue;
      const per = consumptionForPeriod(intervals, product, a11Period.fromAt, a11Period.toAt);
      if (!per || per.consumption === null || per.consumption <= 0) continue;
      candidates.push({
        veh,
        product,
        consumption: per.consumption,
        estimated: per.estimated,
        key: groupKeyOf(
          {
            id: veh.id,
            make: veh.make ?? null,
            model: veh.model ?? null,
            vehicleType: veh.vehicleType ?? null,
            locationId: veh.locationId ?? null,
          },
          product,
        ),
      });
    }
  }

  const groups = buildGroups(
    candidates
      .filter((c) => c.key !== null)
      .map((c) => ({ vehicleId: c.veh.id, key: c.key as string, consumption: c.consumption } satisfies GroupMember)),
  );

  // Худший продукт на машину, как у N: «выше группы по дизелю и по электро» —
  // это один разговор, а не два, и ключ находки один на половину счёта.
  const worstGroup = new Map<string, { ratio: number; details: Record<string, string | number> }>();
  for (const c of candidates) {
    const stat = c.key ? groups.get(c.key) ?? null : null;
    // Группа меньше порога — сравнивать не с кем: считать границу по двум
    // машинам значит объявить выбросом ту из них, что просто крупнее.
    const bound = stat && stat.size >= s.groupMinSize ? stat.bound : null;
    const lastYear = ctx.lastYearConsumption?.[c.veh.id]?.[c.product] ?? null;
    const limit = bound ?? lastYearBound(lastYear);
    if (limit === null || limit <= 0) continue;
    // Строгое «>» — так определён выброс по Тьюки (см. `outlierBound`), и то же
    // правило, что у N: границу пересчитываем с точностью до сотых, иначе
    // двоичная арифметика сделает находкой расход РОВНО по границе.
    if (round(c.consumption - limit, 2) <= 0) continue;
    const ratio = c.consumption / limit;
    const previous = worstGroup.get(c.veh.id);
    if (previous && ratio <= previous.ratio) continue;
    worstGroup.set(c.veh.id, {
      ratio,
      details:
        bound !== null && stat
          ? {
              reason: "group",
              product: c.product,
              consumption: round(c.consumption, 1),
              bound: round(bound, 1),
              median: round(stat.median ?? c.consumption, 1),
              count: stat.size,
              estimated: c.estimated ? 1 : 0,
            }
          : {
              reason: "lastYear",
              product: c.product,
              consumption: round(c.consumption, 1),
              lastYear: round(lastYear ?? 0, 1),
              limit: round(limit, 1),
              factor: LAST_YEAR_FACTOR,
              minSize: s.groupMinSize,
              groupSize: stat?.size ?? 1,
              estimated: c.estimated ? 1 : 0,
            },
    });
  }
  // Идём по списку машин, а не по Map: порядок находок не должен зависеть от
  // порядка вставки в словарь.
  for (const veh of ctx.vehicles) {
    const worst = worstGroup.get(veh.id);
    if (!worst) continue;
    out.push({
      rule: "A11",
      severity: "soft",
      subjectKind: "vehicle_period",
      vehicleId: veh.id,
      periodFrom: a11Period.from,
      periodTo: a11Period.to,
      details: worst.details,
      dedupeKey: `A11:veh:${veh.id}:${a11Period.half}`,
    });
  }

  // K (километров больше, чем по плану) с 12.10 считается за КАЛЕНДАРНЫЙ МЕСЯЦ отдельно
  // от половин счёта — `month-km.ts`, вызывает пересчёт (`recomputeFindings`).

  return out;
}
