// Чистая логика мастерской: остатки склада, сроки UVV-проверок, совместимость.
// Без I/O — остаток никогда не хранится в БД, только считается из журнала.
import type { CompatibleModel, WorkshopMovementKind } from "@/types/database";
import { planKey, type VehicleLite } from "./service-plan";

/**
 * Остаток по журналу, до сотых (точность колонки `quantity numeric(10,2)`): хвост плавающей
 * запятой (0.3 − 0.1 − 0.2 = −2.8e−17) иначе давал бы «остаток не сходится» и «−0» у
 * позиции ровно в нуле. Округляет сам — потребителям округлять не нужно.
 */
export function stockBalance(
  movements: { kind: WorkshopMovementKind; quantity: number }[],
): number {
  const sum = movements.reduce((acc, m) => acc + (m.kind === "in" ? m.quantity : -m.quantity), 0);
  const rounded = Math.round(sum * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

/**
 * Последняя закупочная цена позиции — правило базы (252, `repair_part_put_stock` и `ai.stock`):
 * последний НЕОТМЕНЁННЫЙ приход с ценой, который не возврат из ремонта (`repair_part_id is
 * null`). Возврат несёт цену, по которой запчасть уходила, а не цену закупки; отменённый
 * приход («Это ошибка», сторно с `reverses_id`) — опечатка, а не цена. Вид прихода (закупка
 * или остаток/корректировка) не важен. `movements` — новые сверху, все движения позиции.
 */
export function lastReceiptPrice(
  movements: {
    id?: string;
    kind: WorkshopMovementKind;
    unit_price: number | string | null;
    repair_part_id: string | null;
    reverses_id?: string | null;
  }[],
): number | null {
  const reversed = new Set(movements.map((x) => x.reverses_id).filter((x): x is string => Boolean(x)));
  const m = movements.find(
    (x) => x.kind === "in" && x.unit_price != null && !x.repair_part_id && !(x.id && reversed.has(x.id)),
  );
  return m ? Number(m.unit_price) : null;
}

/**
 * Дата больше года назад от «сегодня» — почти всегда опечатка в годе («2016» вместо «2026»):
 * журнал не правится, поэтому форма предупреждает до сохранения. Не запрет — счёт за
 * прошлогоднюю работу бывает настоящим.
 */
export function olderThanAYear(dateIso: string, todayIso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso) || !/^\d{4}-\d{2}-\d{2}$/.test(todayIso)) return false;
  const limit = `${Number(todayIso.slice(0, 4)) - 1}${todayIso.slice(4)}`;
  return dateIso < limit;
}

/** Ниже минимума только при заданном (>0) минимуме. */
export function isLowStock(balance: number, minQuantity: number): boolean {
  return minQuantity > 0 && balance < minQuantity;
}

/**
 * Дата следующей проверки: последняя + интервал в месяцах. Конец месяца
 * зажимается (31.01 + 1 мес = 28.02, не 03.03). null — проверка не требуется
 * либо ещё не проводилась (первую назначает человек).
 */
export function nextCheckDate(
  lastCheckedOn: string | null,
  intervalMonths: number | null,
): string | null {
  if (!lastCheckedOn || !intervalMonths) return null;
  const d = new Date(`${lastCheckedOn}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + intervalMonths, 1));
  const lastDayOfMonth = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(d.getUTCDate(), lastDayOfMonth));
  return target.toISOString().slice(0, 10);
}

/** Дней от today до date (обе — ISO yyyy-mm-dd); отрицательно для прошлого. */
export function daysUntil(dateIso: string, todayIso: string): number {
  const ms = new Date(`${dateIso}T00:00:00Z`).getTime() - new Date(`${todayIso}T00:00:00Z`).getTime();
  return Math.round(ms / 86_400_000);
}

/**
 * Подходит ли позиция машине — по правилу регламента: ключ марки и модели
 * (`planKey`) и годы выпуска. Пустой список = универсальная позиция. Машина без
 * года проходит по ключам (позиция не должна пропадать из выбора из-за пустого поля).
 */
export function itemFitsVehicle(
  item: { compatible_models: CompatibleModel[] },
  vehicle: VehicleLite,
): boolean {
  if (item.compatible_models.length === 0) return true;
  const make = planKey(vehicle.make);
  const model = planKey(vehicle.model);
  const year = vehicle.year ?? null;
  return item.compatible_models.some((m) => {
    if (m.make_key !== make) return false;
    if (m.model_key !== model) return false;
    if (year == null) return true;
    if (m.year_from != null && year < m.year_from) return false;
    if (m.year_to != null && year > m.year_to) return false;
    return true;
  });
}

/** Ключ модели для URL и сравнения: «mercedesbenz|sprinter» (ключи `planKey`, 246). */
export function modelKey(m: Pick<CompatibleModel, "make_key" | "model_key">): string {
  return `${m.make_key}|${m.model_key}`;
}

/**
 * Позиция под фильтром склада по модели (`?model=`): универсальная (пустой список)
 * показывается вместе с подходящими. Годы не участвуют — фильтр по модели, не по борту.
 * Пустой ключ = фильтра нет.
 */
export function itemMatchesModelKey(
  item: { compatible_models: CompatibleModel[] },
  key: string,
): boolean {
  if (!key || item.compatible_models.length === 0) return true;
  return item.compatible_models.some((m) => modelKey(m) === key);
}

/** Годы выпуска в форме позиции: разумные границы те же, что режет сервер. */
export const COMPAT_YEAR_MIN = 1950;
export const COMPAT_YEAR_MAX = 2100;

/** Что пользователь отметил в форме: ключ модели → годы строками (пусто = без ограничения). */
export type CompatSelection = Map<string, { from: string; to: string }>;

/** Модель в том виде, как её принимает сервер: ключи `planKey` он считает сам. */
export type CompatInput = { make: string; model: string; year_from?: number; year_to?: number };

function parseYear(raw: string): number | null | "bad" {
  const v = raw.trim();
  if (v === "") return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= COMPAT_YEAR_MIN && n <= COMPAT_YEAR_MAX ? n : "bad";
}

/**
 * Список совместимости из формы: отмеченные модели с необязательными годами.
 * Пустой год = без границы; «с года» позже «по год» или нечисловой год — отказ.
 */
export function buildCompatibleModels(
  options: Pick<CompatibleModel, "make" | "model">[],
  selected: CompatSelection,
  keyOf: (m: Pick<CompatibleModel, "make" | "model">) => string,
): { ok: true; models: CompatInput[] } | { ok: false } {
  const models: CompatInput[] = [];
  for (const m of options) {
    const years = selected.get(keyOf(m));
    if (!years) continue;
    const from = parseYear(years.from);
    const to = parseYear(years.to);
    if (from === "bad" || to === "bad") return { ok: false };
    if (from != null && to != null && from > to) return { ok: false };
    models.push({
      make: m.make,
      model: m.model,
      ...(from != null ? { year_from: from } : {}),
      ...(to != null ? { year_to: to } : {}),
    });
  }
  return { ok: true, models };
}

/** Остаток ушёл в минус: расход записан, а приход ещё нет («остаток не сходится»). */
export function isStockMismatch(balance: number): boolean {
  return balance < 0;
}

/** В «ниже минимума» и в список закупки: ниже заданного минимума ИЛИ остаток не сходится. */
export function needsRestock(balance: number, minQuantity: number): boolean {
  return isLowStock(balance, minQuantity) || isStockMismatch(balance);
}

/**
 * Состояние UVV-проверки оборудования (M4, 27.09).
 *
 * Проверка с «Mängel» — это НЕ пройденная проверка. До 27.09 любая последняя
 * запись двигала срок следующей и печатала «UVV пройден»: подъёмник с найденным
 * дефектом выглядел исправным ещё год, а напоминание замолкало. Теперь:
 * - срок следующей считается от последней ПРОЙДЕННОЙ проверки;
 * - последняя запись с замечаниями = открытый дефект: жёлтое предупреждение,
 *   которое держится, пока не будет записана пройденная проверка;
 * - просроченный срок важнее дефекта (красное);
 * - пройденной проверки нет — срок от первой записи журнала или дня заведения
 *   (T4, 27.09), иначе просрочка была недостижима.
 *
 * `checks` — журнал одной единицы, новые сверху (порядок запроса).
 */
export type UvvState = {
  kind: "none" | "first_due" | "defect_open" | "overdue" | "due_soon" | "ok";
  /** Последняя пройденная проверка. */
  lastPassedOn: string | null;
  /** Дата последней проверки с замечаниями, если после неё не было пройденной. */
  defectOn: string | null;
  /** Срок следующей проверки — от последней пройденной. */
  nextCheckOn: string | null;
};

export const UVV_WARN_DAYS = 30;

/**
 * Живые проверки журнала (255): без строк-отмен и без отменённых ими проверок. Единственный
 * вход в расчёт срока UVV — экран, напоминания и будущие читатели журнала зовут её, вью
 * ассистента `ai.equipment` повторяет то же условие в SQL. Порядок строк сохраняется.
 */
export function liveChecks<T extends { id: string; voids_id: string | null }>(rows: T[]): T[] {
  const voided = new Set(rows.map((r) => r.voids_id).filter((x): x is string => Boolean(x)));
  return rows.filter((r) => !r.voids_id && !voided.has(r.id));
}

export function uvvState(
  checks: { checked_on: string; result: string }[],
  intervalMonths: number | null,
  today: string,
  /**
   * С какого дня единица в работе (дата заведения в поясе фирмы). Нужна, когда
   * пройденной проверки ещё нет (T4, 27.09): иначе срока не было вовсе, и подъёмник
   * без единой пройденной проверки оставался «нужна первая проверка» годами —
   * просрочка была недостижима, «просрочено важнее дефекта» не срабатывало никогда.
   */
  sinceOn: string | null = null,
): UvvState {
  const passed = checks.find((c) => c.result === "passed") ?? null;
  const latest = checks[0] ?? null;
  const lastPassedOn = passed?.checked_on ?? null;
  const defectOn = latest && latest.result !== "passed" ? latest.checked_on : null;
  // Пройденной нет — срок первой считаем от САМОЙ РАННЕЙ записи журнала (проверку
  // провели, но с замечаниями), а без записей — от дня заведения единицы.
  const firstCheckOn = checks.length ? checks[checks.length - 1].checked_on : null;
  const base = lastPassedOn ?? firstCheckOn ?? sinceOn;
  const nextCheckOn = nextCheckDate(base, intervalMonths);
  if (!intervalMonths) return { kind: "none", lastPassedOn, defectOn, nextCheckOn: null };
  // Просрочено важнее дефекта и важнее «первой проверки».
  if (nextCheckOn && nextCheckOn < today) return { kind: "overdue", lastPassedOn, defectOn, nextCheckOn };
  if (defectOn) return { kind: "defect_open", lastPassedOn, defectOn, nextCheckOn };
  if (!lastPassedOn || !nextCheckOn) return { kind: "first_due", lastPassedOn, defectOn, nextCheckOn };
  if (daysUntil(nextCheckOn, today) <= UVV_WARN_DAYS) return { kind: "due_soon", lastPassedOn, defectOn, nextCheckOn };
  return { kind: "ok", lastPassedOn, defectOn, nextCheckOn };
}

/** Что видно в плитках над списком оборудования (27.10) — как «стоимость / ниже минимума» у склада. */
export type EquipmentSummary = {
  /** Сумма цен покупки несписанных предметов; без цены — нулём. */
  value: number;
  /** Несписанные без цены покупки — в сумму не вошли. */
  unpriced: number;
  /** Несписанные, чья UVV-проверка просрочена, с замечаниями, первая не сделана или срок в 30 дней. */
  checksDue: number;
};

/** Списанное в итог не входит: ни в стоимость, ни в проверки — как в блоке обзора. */
export function equipmentSummary(
  rows: { status: "active" | "retired"; purchase_cost: number | null; uvv: { kind: UvvState["kind"] } }[],
): EquipmentSummary {
  const active = rows.filter((r) => r.status === "active");
  return {
    value: active.reduce((sum, r) => sum + (r.purchase_cost ?? 0), 0),
    unpriced: active.filter((r) => r.purchase_cost == null).length,
    checksDue: active.filter((r) => ["overdue", "defect_open", "first_due", "due_soon"].includes(r.uvv.kind)).length,
  };
}

/**
 * Тон плитки-счётчика «сколько требует внимания» (закупить / проверки).
 * Зелёный «0» — это утверждение «всё в порядке», а на пустом складе или без оборудования
 * проверять нечего: показываем нейтральным, а не зелёным (прогон 17.11.2026).
 */
export function attentionTileTone(count: number, hasEntries: boolean): "danger" | "success" | "muted" {
  if (count > 0) return "danger";
  return hasEntries ? "success" : "muted";
}

export const ATTENTION_TONE_CLASS = {
  danger: "text-danger",
  success: "text-success",
  muted: "text-muted-foreground",
} as const;
