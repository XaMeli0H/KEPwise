// src/lib/personnel/onboarding-config.ts — настраиваемый набор пунктов приёма.
//
// Список пунктов задаёт компания (`onboarding_items`), и прогресс считается от
// ЕЁ пунктов, а не от нашей восьмёрки: удалила пункт — знаменатель уменьшился,
// добавила — вырос. Иначе человек с четырьмя пунктами из восьми навсегда
// «не оформлен», и по такому счётчику решают, кого ещё дооформлять.
//
// 12.09: должности, ответственные и сроки из настройки убраны по решению
// пользователя («просто конфигуратор чек-листов»). 21.09 должности вернулись, но
// на ОТДЕЛЬНОМ пункте, и 22.09 владелец перенёс их на КОЛОНКУ: на приёме думают
// списками, а не пунктами — «бухгалтеру операционный лист не нужен вовсе».
// Точечное ограничение пункта убрано совсем. Ответственных и сроков нет.
//
// Без I/O: те же правила нужны карточке сотрудника, списку и напоминаниям.
import { NO_GROUP_ROLES, type OnboardingGroup, type OnboardingGroupRoles } from "./onboarding-items";
import type { OnboardingProgress } from "./onboarding";
import { parseMark } from "./onboarding-marks";

export interface OnboardingItemDef {
  /** Ключ отметки в `employees.onboarding`. Ключи шаблона не переименовываем. */
  key: string;
  /** Выключенный пункт не применим никому, но отметки по нему сохраняются. */
  active: boolean;
  /** Колонка чек-листа: от неё зависит, положен ли пункт этой должности. */
  group?: OnboardingGroup;
  /**
   * Когда пункт появился в списке фирмы (204, ISO). Пусто — пункт был в списке
   * всегда (заведён до 204) и положен каждому. См. `exemptItemKeys`.
   */
  introducedAt?: string | null;
}

/**
 * Пункты, которые заводятся человеку. Порядок входного списка сохраняется:
 * его задаёт конфигуратор компании, и в карточке человек сверяет список
 * глазами — переставлять его нельзя.
 *
 * Дженерик — не украшение: на вход приходят строки из базы с подписью и
 * порядком, и обрезать их до двух полей значит потерять то, что рисует карточка.
 */
export function applicableItems<T extends OnboardingItemDef>(
  defs: T[],
  jobRole: string | null,
  groupRoles: OnboardingGroupRoles = NO_GROUP_ROLES,
): T[] {
  return defs.filter((def) => {
    if (!def.active) return false;
    const roles = groupRoles[def.group ?? "field"] ?? [];
    // Колонка никому не ограничена — положена всем, как было до настройки.
    if (roles.length === 0) return true;
    // Должность неизвестна (null) — ограниченную колонку не приписываем: лучше
    // недосчитать пункты, чем требовать сканер от того, кому он не положен.
    return jobRole !== null && (roles as readonly string[]).includes(jobRole);
  });
}

/**
 * Прогресс по применимым пунктам (`items` — результат `applicableItems`).
 *
 * Отметки в `state` по пунктам, которых нет в `items`, игнорируются: компания
 * могла удалить пункт. Данные при этом не трогаем — отметка остаётся в базе и
 * вернётся, если пункт вернут.
 *
 * Выполненным считается только непустое значение: в базе это дата или `true`, а
 * `false`, `null` и пустая строка означают «ещё не сделали».
 */
export function progressFor(
  state: Record<string, unknown>,
  items: OnboardingItemDef[],
): OnboardingProgress {
  const missing = items.filter((item) => !state[item.key]).map((item) => item.key);
  const total = items.length;
  const done = total - missing.length;

  // Ноль применимых пунктов — 100%, а не деление на ноль. Отмечать нечего,
  // значит и незакрытого ничего нет; 0% означал бы «человек не оформлен».
  // Интерфейсу при этом лучше показать «пунктов нет», а не полную полоску —
  // для этого у него есть `total === 0`.
  const percent = total === 0 ? 100 : Math.round((done / total) * 100);

  // `OnboardingProgress.missing` типизирован ключами старой восьмёрки, а у
  // пунктов компании ключ — обычная строка. Приведение вместо второго типа
  // осознанно: форма прогресса одна на всех.
  return { done, total, percent, missing: missing as OnboardingProgress["missing"] };
}

/**
 * Время отметки для сравнения с появлением пункта.
 *   • ISO-время (ручная галочка, акт машины, акт карты с 204 — полдень дня передачи в
 *     поясе фирмы) — как есть;
 *   • голый день `YYYY-MM-DD` (так 204 до правки писал день выдачи карты; сейчас не пишется,
 *     разбираем на случай) — полдень UTC: середина того же дня для любого пояса Европы;
 *   • самые старые галочки (`true`, без даты) и нечитаемая дата — «давно», раньше любого
 *     пункта, заведённого после 204: они и правда старше.
 */
function markTime(value: unknown): number | null {
  const mark = parseMark(value);
  if (!mark) return null;
  return atTime(mark.at);
}

function atTime(at: string | null): number {
  if (!at) return Number.NEGATIVE_INFINITY;
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(at) ? `${at}T12:00:00Z` : at;
  const time = Date.parse(iso);
  return Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time;
}

/**
 * Время отметки для правила освобождения: пункт должен быть отмечен СЕЙЧАС, а время
 * берётся раннее из текущей отметки и ПЕРВОЙ (`employees.onboarding_first_marks`, 205).
 * Снятая и снова поставленная галочка или откатанный и переподписанный акт пишут
 * отметку «сейчас» — без первого времени оформленный год назад человек терял
 * освобождение и падал со 100 % (прогон 28.09). В колонке: строка — время, JSON null —
 * отметка без даты («давно»); ключа нет — пункт с 205 не трогали, текущая и есть первая.
 */
function effectiveMarkTime(value: unknown, firsts: Record<string, unknown>, key: string): number | null {
  const current = markTime(value);
  if (current === null) return null;
  if (!Object.prototype.hasOwnProperty.call(firsts, key)) return current;
  const first = firsts[key];
  const firstTime = typeof first === "string" ? atTime(first) : Number.NEGATIVE_INFINITY;
  return Math.min(current, firstTime);
}

/**
 * Пункты, которые человеку НЕ положены, потому что появились в списке фирмы
 * ПОСЛЕ того, как он был оформлен полностью (решение владельца 28.09: новые
 * пункты — только для новых приёмов; оформленный на 100 % остаётся на 100 %,
 * напоминаний у него не появляется). Фальшивых отметок в `employees.onboarding`
 * не пишем — правило считается здесь, одинаково для карточки, списка и ленты.
 *
 * «Был оформлен полностью к моменту T» определяется детерминированно, только по
 * данным: каждый пункт, который был в списке ДО T (появился раньше T или был
 * всегда) и которого человек сам не освобождён, отмечен СТРОГО раньше T. Пустой
 * набор «до T» — не «оформлен»: оформлять было нечего, значит и оформлен он не был.
 *
 * Волны появления идут по времени: освобождение от волны T1 учитывается, когда
 * решается волна T2 > T1 — иначе человек, освобождённый от пункта A, «не
 * оформлен» к T2 из-за того же A и получал бы пункт B.
 *
 * `items` — уже применимые человеку (результат `applicableItems`): должность
 * решает раньше, чем время. `firsts` — `employees.onboarding_first_marks` (205): время
 * ПЕРВОЙ отметки пункта, чтобы повторная галочка не отнимала освобождение.
 */
export function exemptItemKeys(
  state: Record<string, unknown>,
  items: OnboardingItemDef[],
  firsts: Record<string, unknown> | null | undefined = {},
): Set<string> {
  const firstMarks = firsts ?? {};
  const exempt = new Set<string>();
  const introduced = (item: OnboardingItemDef): number | null => {
    if (!item.introducedAt) return null;
    const time = Date.parse(item.introducedAt);
    return Number.isNaN(time) ? null : time;
  };
  const waves = [...new Set(items.map(introduced).filter((t): t is number => t !== null))].sort((a, b) => a - b);
  for (const wave of waves) {
    const before = items.filter((item) => {
      if (exempt.has(item.key)) return false;
      const at = introduced(item);
      return at === null || at < wave;
    });
    if (before.length === 0) continue;
    const completeBefore = before.every((item) => {
      const time = effectiveMarkTime(state[item.key], firstMarks, item.key);
      return time !== null && time < wave;
    });
    if (!completeBefore) continue;
    for (const item of items) if (introduced(item) === wave) exempt.add(item.key);
  }
  return exempt;
}

/**
 * Пункты, которые человек обязан пройти: применимые по должности минус
 * освобождённые по времени появления. Этим списком считают процент карточка,
 * список сотрудников и лента напоминаний — один расчёт на три экрана.
 */
export function requiredItems<T extends OnboardingItemDef>(
  items: T[],
  state: Record<string, unknown>,
  firsts?: Record<string, unknown> | null,
): T[] {
  const exempt = exemptItemKeys(state, items, firsts);
  return exempt.size === 0 ? items : items.filter((item) => !exempt.has(item.key));
}
