// src/lib/insurance/deadlines.ts — два срока полиса, о которых надо напомнить.
//
// Первый очевиден: полис истекает. Второй в Германии важнее — Kündigungsfrist.
// Договор страхования продлевается сам на год, если его не расторгнуть заранее,
// обычно за три месяца до Hauptfälligkeit (годовой даты продления). Пропустил
// день — платишь ещё год по старой цене, даже найдя предложение вдвое дешевле.
//
// Без I/O: то же правило нужно и ленте напоминаний, и карточке полиса.

/** Полис в объёме, нужном для сроков. */
export interface PolicyDeadlineInput {
  expires_on: string | null;
  /** Hauptfälligkeit — годовая дата продления. */
  main_due_on: string | null;
  /** Kündigungsfrist в месяцах: за сколько расторгнуть до продления. */
  notice_months: number | null;
  status: "active" | "cancelled" | "expired";
}

/**
 * Последний день, когда расторжение ещё успевает. Нет годовой даты или срока —
 * напоминать не о чем: не всякий договор продлевается автоматически.
 *
 * Месяцы отматываем по календарю, а не по 30 дней: три месяца до 31 мая — это
 * 28 февраля, и ошибка здесь стоит года подписки. Переполнение короткого месяца
 * прижимаем к его последнему дню — так же считают и сами страховые.
 */
export function noticeDeadline(policy: PolicyDeadlineInput, today?: string): string | null {
  if (!policy.main_due_on || policy.notice_months == null || policy.notice_months <= 0) {
    return null;
  }
  // Hauptfälligkeit — годовая дата: после продления вписанная остаётся в прошлом, а
  // считаем от ближайшей следующей (29.10, вопрос кадровика «обновлять каждый год?» — нет).
  const due = today ? nextMainDue(policy.main_due_on, today) : policy.main_due_on;
  if (!due) return null;
  const [y, m, d] = due.split("-").map(Number);
  if (!y || !m || !d) return null;

  const target = m - policy.notice_months; // 1..12 без нормализации
  const year = y + Math.floor((target - 1) / 12);
  const month = ((((target - 1) % 12) + 12) % 12) + 1;
  // Нулевой день следующего месяца = последний день нужного.
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = Math.min(d, lastDay);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * Ближайшая Hauptfälligkeit, не раньше сегодняшнего дня. Человек вписывает дату один раз
 * (обычно первую годовщину или ту, что в полисе), а договор продлевается сам каждый год —
 * переписывать её ежегодно не нужно. Дата в будущем возвращается как есть. 29 февраля в
 * невисокосный год прижимается к 28-му, как это делают страховые.
 */
export function nextMainDue(mainDue: string, today: string): string | null {
  const [y, m, d] = mainDue.split("-").map(Number);
  const [ty] = today.split("-").map(Number);
  if (!y || !m || !d || !ty) return null;
  if (mainDue >= today) return mainDue;
  const at = (year: number) => {
    const lastDay = new Date(Date.UTC(year, m, 0)).getUTCDate();
    return `${year}-${String(m).padStart(2, "0")}-${String(Math.min(d, lastDay)).padStart(2, "0")}`;
  };
  const thisYear = at(ty);
  return thisYear >= today ? thisYear : at(ty + 1);
}

/** Дней между двумя датами в формате YYYY-MM-DD. Отрицательное — срок прошёл. */
export function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

export type DeadlineKind = "expiry" | "notice";

export interface PolicyDeadline {
  kind: DeadlineKind;
  date: string;
  /** Дней до срока; ≤ 0 — уже наступил. */
  daysLeft: number;
  severity: "red" | "yellow";
}

/** За сколько дней начинаем предупреждать. */
export const EXPIRY_SOON_DAYS = 60;
export const NOTICE_SOON_DAYS = 30;
/** Ближе этого — уже красным: времени на решение почти нет. */
const NOTICE_URGENT_DAYS = 7;

/**
 * Сроки, о которых стоит сказать сегодня. Расторгнутый и истёкший полис молчат:
 * напоминать о сроках по договору, которого больше нет, — шум.
 *
 * Про упущенный Kündigungsfrist тоже молчим: сделать уже нечего, а строка в
 * ленте висела бы до самого продления и обесценивала соседние.
 */
export function policyDeadlines(policy: PolicyDeadlineInput, today: string): PolicyDeadline[] {
  if (policy.status !== "active") return [];
  const out: PolicyDeadline[] = [];

  if (policy.expires_on) {
    const daysLeft = daysBetween(today, policy.expires_on);
    if (daysLeft <= EXPIRY_SOON_DAYS) {
      out.push({
        kind: "expiry",
        date: policy.expires_on,
        daysLeft,
        severity: daysLeft < 0 ? "red" : "yellow",
      });
    }
  }

  const notice = noticeDeadline(policy, today);
  if (notice) {
    const daysLeft = daysBetween(today, notice);
    if (daysLeft >= 0 && daysLeft <= NOTICE_SOON_DAYS) {
      out.push({
        kind: "notice",
        date: notice,
        daysLeft,
        severity: daysLeft <= NOTICE_URGENT_DAYS ? "red" : "yellow",
      });
    }
  }

  return out;
}
