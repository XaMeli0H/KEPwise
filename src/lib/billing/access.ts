// Гейт доступа по подписке — ЧИСТАЯ логика (без I/O). Из строки подписки + текущего
// момента выводим AccessLevel и флаги. Вся математика в UTC. Персистентный статус двигает
// cron (subscriptions-sweep); здесь считаем ЗАЩИТНО — верно даже до прогона cron.
import type { BillingContext, Subscription } from "@/types/database";
import { DEFAULT_TIMEZONE, dateIn, tzOffsetMinutes } from "@/lib/i18n/datetime";

// Длина триала по умолчанию (переопределяется датой trial_ends_at на строке).
export const TRIAL_DAYS = 30;

const DAY_MS = 86_400_000;

function ms(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? null : t;
}

/** Целые дни от now до boundary (вверх); прошедшая граница ⇒ 0. */
function daysUntil(nowMs: number, boundary: number | null): number | null {
  if (boundary == null) return null;
  return Math.max(0, Math.ceil((boundary - nowMs) / DAY_MS));
}

/** Полный доступ для орг без подписки (grandfathered) — не блокируем существующие тенанты. */
export function grandfatheredContext(): BillingContext {
  return {
    status: "none",
    accessLevel: "full",
    inTrial: false,
    inGrace: false,
    needsPayment: false,
    daysLeft: null,
    trialEndsAt: null,
    graceEndsAt: null,
    readOnlySince: null,
    grandfathered: true,
  };
}

/**
 * Выводит биллинг-контекст из подписки на момент `now`.
 * Отсутствие подписки ⇒ полный доступ (grandfathered).
 * Статусы: trialing → active → read_only. Уровни: full | read_only.
 */
export function deriveBillingContext(
  sub: Subscription | null | undefined,
  now: Date,
): BillingContext {
  if (!sub) return grandfatheredContext();

  const nowMs = now.getTime();
  const trialEnd = ms(sub.trial_ends_at);
  const periodEnd = ms(sub.current_period_end);

  const base: BillingContext = {
    status: sub.status,
    accessLevel: "full",
    inTrial: false,
    inGrace: false,
    needsPayment: false,
    daysLeft: null,
    trialEndsAt: sub.trial_ends_at,
    graceEndsAt: null,
    readOnlySince: sub.read_only_since,
    grandfathered: false,
  };

  switch (sub.status) {
    case "trialing": {
      // Истёкший триал (cron ещё не перевёл) ⇒ защитно read_only.
      if (trialEnd != null && nowMs >= trialEnd) {
        return { ...base, accessLevel: "read_only", needsPayment: true, daysLeft: 0 };
      }
      return { ...base, accessLevel: "full", inTrial: true, daysLeft: daysUntil(nowMs, trialEnd) };
    }

    case "active": {
      // Оплаченный период истёк ⇒ защитно read_only. Без даты окончания ⇒ бессрочно.
      if (periodEnd != null && nowMs >= periodEnd) {
        return { ...base, accessLevel: "read_only", needsPayment: true, daysLeft: 0 };
      }
      return { ...base, accessLevel: "full", daysLeft: daysUntil(nowMs, periodEnd) };
    }

    case "read_only":
      return { ...base, accessLevel: "read_only", needsPayment: true };

    default:
      // Неизвестный статус — не блокируем (fail-open), помечаем needsPayment.
      return { ...base, accessLevel: "full", needsPayment: true };
  }
}

/** Поля подписки, по которым считается уровень доступа. */
export type SubscriptionAccessRow = Pick<Subscription, "organization_id" | "status" | "trial_ends_at" | "current_period_end" | "read_only_since">;

/**
 * Организации, которые СЕЙЧАС в read_only, — тем же правилом, что приложение
 * (`deriveBillingContext`), а не по колонке `status`. Кроны (точки KEPgeo,
 * ночная телематика) фильтровали `status = 'read_only'`, а приложение выводит
 * read_only и из дат: истёкший триал или оплаченный период до прогона
 * subscriptions-sweep. В это окно крон тянул фирму, которой приложение уже
 * закрыло запись (/qa 26.09, T3).
 */
export function readOnlyOrgIds(subs: readonly SubscriptionAccessRow[], now: Date): Set<string> {
  const out = new Set<string>();
  for (const s of subs) {
    if (billingAccessLevel(s as Subscription, now) === "read_only") out.add(s.organization_id);
  }
  return out;
}

/** Короткий доступ-хелпер, если нужен только уровень. */
export function billingAccessLevel(sub: Subscription | null | undefined, now: Date) {
  return deriveBillingContext(sub, now).accessLevel;
}

/**
 * Новый current_period_end при продлении на `days`: наращиваем от max(текущий конец, now),
 * чтобы «+30 дней» на активной подписке добавляло к остатку, а на истёкшей — считало от now.
 */
export function extendedPeriodEnd(
  currentEndIso: string | null,
  now: Date,
  days: number,
): string {
  const base = Math.max(ms(currentEndIso) ?? now.getTime(), now.getTime());
  return new Date(base + days * DAY_MS).toISOString();
}

/** Конец триала от даты создания орг: created_at + TRIAL_DAYS дней (ISO).
 *  «Пробный» всегда отсчитывается со дня создания, а не наследует старую дату оплаты. */
export function trialEndsAtFrom(createdIso: string | null | undefined): string {
  const base = ms(createdIso) ?? Date.now();
  return new Date(base + TRIAL_DAYS * DAY_MS).toISOString();
}

// ── «Действует до» как дата включительно ─────────────────────────────────────
//
// В базе конец периода/триала — МОМЕНТ (timestamptz), и гейт выше закрывает запись
// при now >= момент. Человек же пишет и читает ДАТУ: немецкое «gültig bis 14.10»
// значит «весь день 14.10». До 15.09 дата из кабинета ложилась полуночью UTC, и
// в Берлине запись закрывалась в 02:00 того самого дня, который экран называл
// последним. Теперь дата D хранится как начало дня D+1 в поясе компании, а
// обратно показывается последний ПОЛНЫЙ день доступа.

function tzOr(tz: string | null | undefined): string {
  return tz && tz.trim() ? tz : DEFAULT_TIMEZONE;
}

/** YYYY-MM-DD ± n дней (календарно, без поясов). */
function shiftDate(dateIso: string, n: number): string {
  const [y, m, d] = dateIso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Момент начала календарного дня `dateIso` (00:00) в поясе `tz`. */
export function zonedDayStart(dateIso: string, tz?: string | null): Date {
  const zone = tzOr(tz);
  const [y, m, d] = dateIso.split("-").map(Number);
  const wall = Date.UTC(y, m - 1, d);
  // Две итерации: смещение берём в самом искомом моменте, а не в полночи UTC —
  // иначе в день перевода часов промахнёмся на час. Европейские переводы идут
  // в 01:00–03:00, так что полночь существует всегда.
  let t = wall - tzOffsetMinutes(zone, new Date(wall)) * 60_000;
  t = wall - tzOffsetMinutes(zone, new Date(t)) * 60_000;
  return new Date(t);
}

/** Дата из поля «действует до D» → момент конца доступа: начало D+1 в поясе компании. */
export function validUntilToIso(dateInput: string, tz?: string | null): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateInput)) return null;
  return zonedDayStart(shiftDate(dateInput, 1), tz).toISOString();
}

/**
 * Момент конца доступа → последний ПОЛНЫЙ день доступа в поясе компании.
 * Для даты из кабинета это ровно введённая дата; для «+30 дней» от 14:37 — день
 * накануне, потому что в сам тот день запись закроется в 14:37.
 */
export function validUntilFromIso(iso: string | null | undefined, tz?: string | null): string {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  return shiftDate(dateIn(iso, tzOr(tz)), -1);
}

/**
 * Что сохранить из поля даты. Поле не трогали (показывает ту же дату, что и
 * хранимый момент) — возвращаем момент как есть: иначе сохранение карточки
 * срезало бы «+30 дней от 14:37» до полуночи. Пусто — null.
 */
export function validUntilForSave(
  dateInput: string,
  originalIso: string | null | undefined,
  tz?: string | null,
): string | null {
  if (!dateInput) return null;
  if (originalIso && validUntilFromIso(originalIso, tz) === dateInput) return originalIso;
  return validUntilToIso(dateInput, tz);
}
