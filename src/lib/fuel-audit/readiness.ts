// src/lib/fuel-audit/readiness.ts — «можно ли вообще разбирать этот период».
//
// Зачем это есть. У фирмы, которая только начала работать с программой, реестр карт,
// журнал передач и обход одометра ещё пустые. Движок аудита честно выдаёт находку на
// каждую карту («заправки без привязки: карта 482943, держатель неизвестен»), и экран
// превращается в гору ошибок, хотя каждая из них говорит одно и то же: данных не хватает.
// Это не поведение людей, это незаконченная настройка — и разговор о ней должен быть
// ОДИН, сверху, за весь период, а не по строке на карту.
//
// Модуль ЧИСТЫЙ: экран подаёт заправки периода (уже без аннулированных) и два числа
// одометра из `getConsumptionGaps`, получает состояние и список пробелов со ссылками
// туда, где каждый пробел закрывают. Ничего не читает и ничего не пишет: находки в базе
// остаются на месте, здесь решается только ПОКАЗ.
import type { FuelTransactionResolution } from "@/types/database";

/**
 * Доля непривязанных заправок, выше которой период считается неразбираемым.
 *
 * Треть, а не половина: непривязанная заправка отнимает у аудита не только себя. Литры
 * без машины выпадают из расхода, и «выше нормы» по этой машине уже не посчитать, а
 * соседние строки той же карты попадают в A1 («две подряд») наполовину вслепую. При
 * одной непривязанной строке из десяти список отклонений ещё про людей; когда каждая
 * третья строка повисла — он про пустые справочники, и читать его как отчёт о поведении
 * вредно: человек привыкает листать мимо. Ниже трети — говорим одной строкой и оставляем
 * полный список (состояние 2): это оговорка, а не приговор периоду.
 */
export const UNASSIGNED_BLOCK_SHARE = 1 / 3;

/** Сколько объектов называем в строке пробела поимённо: дальше телефон уже не читают. */
export const GAP_TARGETS = 3;

/** Привязка заправки в том виде, в каком её отдаёт выборка периода. */
export type ReadinessTx = {
  resolution: FuelTransactionResolution;
  card_number_raw: string;
  card_id: string | null;
  employee_id: string | null;
  employee: { full_name: string } | null;
};

export type ReadinessInput = {
  /** Заправки периода БЕЗ аннулированных: движок их тоже не видит (решение 15). */
  transactions: readonly ReadinessTx[];
  /** Живых машин в парке — знаменатель строки про одометр. */
  vehicles: number;
  /** Из них без двух показаний в окне периода: расход считается между двумя точками. */
  noSecondPoint: number;
};

export type ReadinessGapKind = "no_card" | "no_holder" | "no_vehicle" | "no_odometer";

/**
 * Право, без которого ссылку на починку показывать нельзя. `fuel` — реестр карт и журнал
 * передач (оба экрана гардит модуль «Топливо»), `employee` — карточка сотрудника (гард
 * по «Кадрам» или «Автопарку»), `walkaround` — обход машины, где снимают показание
 * одометра (гард по «Обходам» или «Автопарку»). Само право модуль не проверяет: сессии
 * он не видит, решает страница.
 */
export type ReadinessRight = "fuel" | "employee" | "walkaround";

export type ReadinessTarget = { id: string; label: string; href: string };

export type ReadinessGap = {
  kind: ReadinessGapKind;
  /** Ключ фразы с числами: экран подставит `count` и `total`. */
  textKey: string;
  /** Заправок за этим пробелом; у одометра — машин. */
  count: number;
  /** Всего машин парка — только у одометра («6 из 6»), у остальных null. */
  total: number | null;
  right: ReadinessRight;
  /** Ключ подписи действия: «Завести карту», «Открыть передачи», … */
  fixLabelKey: string;
  /** Поимённые ссылки на объекты пробела (карты, сотрудники). */
  targets: ReadinessTarget[];
  /** Сколько объектов не поместилось в `targets`. */
  more: number;
  /** Одна ссылка на весь пробел, когда чинят его в одном месте (обход одометра). */
  href: string | null;
};

/**
 * `empty` — заправок за период нет вовсе. Это НЕ «не готовы»: чинить нечего, и рамка со
 * списком пробелов на пустом периоде была бы выдумкой. Экран в этом состоянии молчит так
 * же, как и в `ready`.
 */
export type ReadinessState = "empty" | "blocked" | "reserved" | "ready";

export type AuditReadiness = {
  state: ReadinessState;
  /** Заправок за период. */
  rows: number;
  /** Из них без привязки к машине. */
  unassigned: number;
  /** Причины непривязанных строк, по алфавиту — для строки оговорки (состояние 2). */
  reasons: FuelTransactionResolution[];
  /** Пробелы считаются всегда, показывает их только состояние 1. */
  gaps: ReadinessGap[];
};

/** Заправка без машины: `resolved` и ручная привязка `override` аудиту годятся. */
const UNASSIGNED: readonly FuelTransactionResolution[] = ["no_card", "no_holder", "no_vehicle"];

function isUnassigned(r: FuelTransactionResolution): boolean {
  return UNASSIGNED.includes(r);
}

/**
 * Находка класса «заправки без привязки» (правило A9 движка). Единственное место, где
 * этот код правила назван: экран кода правила не знает и знать не должен (решения 24, 35),
 * а подавление должно опираться на данные, а не на текст фразы.
 */
export function isUnassignedFinding(f: { rule: string }): boolean {
  return f.rule === "A9";
}

/** Форма реестра карт с подставленным номером — тот же адрес, что у предпросмотра выписки. */
export function newCardHref(cardNumber: string): string {
  return `/cards/registry?${new URLSearchParams({ new: "1", number: cardNumber })}`;
}

/** Карточка карты: там лежит журнал передач — единственное место правки держателя. */
export function handoverHref(cardId: string): string {
  return `/cards/registry/${cardId}`;
}

/** Карточка сотрудника: машину за человеком закрепляют там. */
export function employeeHref(employeeId: string): string {
  return `/employees/${employeeId}`;
}

/**
 * Обход машины (Fahrzeugkontrolle): показание одометра снимают там с 21.09 — отдельного
 * экрана «Обход одометра» больше нет. Один экран на весь парк, поимённых ссылок у
 * пробела нет: список обходов сам показывает, у каких машин пробега за месяц не хватает.
 */
export const ODOMETER_WALKAROUND_HREF = "/inspection";

type Bucket = { rows: number; targets: Map<string, string> };

function bucket(): Bucket {
  return { rows: 0, targets: new Map() };
}

/** Объекты пробела: по алфавиту (порядок не должен скакать от запроса к запросу) и обрезанные. */
function targetsOf(b: Bucket, href: (id: string) => string): { targets: ReadinessTarget[]; more: number } {
  const all = [...b.targets.entries()]
    .map(([id, label]) => ({ id, label, href: href(id) }))
    .sort((a, z) => a.label.localeCompare(z.label) || a.id.localeCompare(z.id));
  return { targets: all.slice(0, GAP_TARGETS), more: Math.max(0, all.length - GAP_TARGETS) };
}

export function auditReadiness(input: ReadinessInput): AuditReadiness {
  const rows = input.transactions.length;
  // Пустой период — отдельный разговор: «заправок нет» говорит сам список находок.
  if (rows === 0) return { state: "empty", rows: 0, unassigned: 0, reasons: [], gaps: [] };

  const noCard = bucket();
  const noHolder = bucket();
  const noVehicle = bucket();
  const reasons = new Set<FuelTransactionResolution>();
  let unassigned = 0;

  for (const tx of input.transactions) {
    if (!isUnassigned(tx.resolution)) continue;
    unassigned += 1;
    reasons.add(tx.resolution);
    if (tx.resolution === "no_card") {
      // Ключ — номер как в выписке: карты в реестре ещё нет, id взять неоткуда.
      const number = tx.card_number_raw.trim();
      noCard.rows += 1;
      if (number) noCard.targets.set(number, number);
    } else if (tx.resolution === "no_holder") {
      noHolder.rows += 1;
      if (tx.card_id) noHolder.targets.set(tx.card_id, tx.card_number_raw.trim() || tx.card_id);
    } else {
      noVehicle.rows += 1;
      // Имя держателя у `no_vehicle` есть всегда: резолвер дошёл до машины через него.
      if (tx.employee_id) noVehicle.targets.set(tx.employee_id, tx.employee?.full_name?.trim() || tx.employee_id);
    }
  }

  const gaps: ReadinessGap[] = [];
  if (noCard.rows > 0) {
    gaps.push({
      kind: "no_card",
      textKey: "auditReadyGapNoCard",
      count: noCard.rows,
      total: null,
      right: "fuel",
      fixLabelKey: "fuelStatementCreateCard",
      href: null,
      ...targetsOf(noCard, newCardHref),
    });
  }
  if (noHolder.rows > 0) {
    gaps.push({
      kind: "no_holder",
      textKey: "auditReadyGapNoHolder",
      count: noHolder.rows,
      total: null,
      right: "fuel",
      fixLabelKey: "auditReadyOpenHandovers",
      href: null,
      ...targetsOf(noHolder, handoverHref),
    });
  }
  if (noVehicle.rows > 0) {
    gaps.push({
      kind: "no_vehicle",
      textKey: "auditReadyGapNoVehicle",
      count: noVehicle.rows,
      total: null,
      right: "employee",
      fixLabelKey: "auditReadyOpenEmployee",
      href: null,
      ...targetsOf(noVehicle, employeeHref),
    });
  }
  // Машин в парке нет вовсе — про одометр молчим: экран в этом случае говорит «машин нет».
  if (input.vehicles > 0 && input.noSecondPoint > 0) {
    gaps.push({
      kind: "no_odometer",
      textKey: "auditReadyGapOdometer",
      count: input.noSecondPoint,
      total: input.vehicles,
      // Право другое, чем у остальных пробелов: показание снимают на обходе машины, а
      // его гардит «Обходы» или «Автопарк». Оставить здесь `fuel` значило бы показать
      // ссылку человеку с одним «Топливом» — и увести его редиректом с чужого экрана.
      right: "walkaround",
      fixLabelKey: "auditWhyOpenOdometer",
      href: ODOMETER_WALKAROUND_HREF,
      targets: [],
      more: 0,
    });
  }

  // Второе основание для «нельзя»: расход не посчитать НИ ПО ОДНОЙ машине. Тогда молчат
  // сразу правила N, K, A11 и половина P — то есть весь разбор расхода, ради которого
  // аудит и заводят. Частичный пробел сюда не годится: пока хоть у одной машины две точки
  // есть, период разбирается, а неполноту объясняет блок «Почему расхода ещё нет».
  const noConsumption = input.vehicles > 0 && input.noSecondPoint === input.vehicles;
  const state: ReadinessState =
    unassigned / rows >= UNASSIGNED_BLOCK_SHARE || noConsumption
      ? "blocked"
      : unassigned > 0
        ? "reserved"
        : "ready";

  return { state, rows, unassigned, reasons: [...reasons].sort(), gaps };
}
