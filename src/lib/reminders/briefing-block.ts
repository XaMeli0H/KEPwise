// Напоминания о годовом инструктаже — чистый расчёт, без базы.
//
// Строка ОДНА НА ГРУППУ, а не на человека: через год после первого инструктажа
// краснеют разом все водители компании, и лента из пятидесяти одинаковых строк
// утопила бы сроки ТО и страховок (тот же урок, что у блока приёма на работу).
// Поимённо — на экране инструктажей.
//
// Считаем только по должностям, которые хоть раз попадали в ЗАКРЫТЫЙ инструктаж
// этой темы: иначе новая компания краснеет в первый же день, ещё ничего не
// начав. Обратная сторона правила — должность, не инструктированная ни разу,
// молчит навсегда, поэтому о таких говорит экран (§ 7.6 спека).
import { briefingStatus, lastCoverage, worksOn, type CoverageCandidate } from "@/lib/briefings/rules";
import { tFormat } from "@/lib/i18n/messages";
import type { BriefingCategory, BriefingStatus, JobRole } from "@/types/database";
import type { Reminder } from "./query";

export interface BriefingReminderInput {
  staff: {
    id: string;
    job_role: JobRole;
    is_active: boolean;
    birth_date: string | null;
    employed_since: string | null;
    internship_started_on: string | null;
    employed_until: string | null;
    archived_at: string | null;
  }[];
  /** Инструктажи организации: нужны только тема, должности и статус. */
  briefings: { category: BriefingCategory; job_roles: JobRole[]; status: BriefingStatus }[];
  /** Строки охвата (участник × родительская ведомость) — фильтрует rules.ts. */
  coverage: CoverageCandidate[];
  today: string;
}

const HREF = "/compliance-management/briefings";

export function briefingReminders(input: BriefingReminderInput): Reminder[] {
  const out: Reminder[] = [];

  // Тема → должности, по которым есть хоть один закрытый инструктаж.
  const coveredRoles = new Map<BriefingCategory, Set<JobRole>>();
  for (const b of input.briefings) {
    if (b.status !== "closed") continue;
    const set = coveredRoles.get(b.category) ?? new Set<JobRole>();
    for (const role of b.job_roles) set.add(role);
    coveredRoles.set(b.category, set);
  }

  for (const [category, roles] of coveredRoles) {
    const buckets = { overdue: 0, never: 0, dueSoon: 0 };

    for (const person of input.staff) {
      // «Работает на эту дату» — ОБЩЕЙ функцией с составом ведомости, а не
      // повторно своим фильтром. Свой не проверял, начал ли человек работать, и
      // принятый со следующего месяца попадал в красную строку «без
      // инструктажа», хотя ни в состав, ни в блок долгов на экране он не
      // входит: одно правило в двух местах уже разошлось.
      if (!worksOn(person, input.today)) continue;
      if (!roles.has(person.job_role)) continue;

      const rows = input.coverage.filter((r) => r.employee_id === person.id);
      const last = lastCoverage(rows, category);
      const state = briefingStatus(last, input.today);
      if (state === "overdue") buckets.overdue++;
      else if (state === "never") buckets.never++;
      else if (state === "due_soon") buckets.dueSoon++;
    }

    // § 12 ArbSchG требует инструктаж ДО начала работы, поэтому «никогда» —
    // такое же красное, как просроченный, без отсрочки.
    if (buckets.overdue > 0) {
      out.push({
        key: `briefing-${category}-overdue`,
        category: "briefing",
        title: tFormat("de", "remBriefingOverdue", { count: String(buckets.overdue) }),
        detail: String(buckets.overdue),
        href: HREF,
        severity: "red",
        actionRequired: true,
      });
    }
    if (buckets.never > 0) {
      out.push({
        key: `briefing-${category}-never`,
        category: "briefing",
        title: tFormat("de", "remBriefingNever", { count: String(buckets.never) }),
        detail: String(buckets.never),
        href: HREF,
        severity: "red",
        actionRequired: true,
      });
    }
    if (buckets.dueSoon > 0) {
      out.push({
        key: `briefing-${category}-due-soon`,
        category: "briefing",
        title: tFormat("de", "remBriefingDueSoon", { count: String(buckets.dueSoon) }),
        detail: String(buckets.dueSoon),
        href: HREF,
        severity: "yellow",
        actionRequired: true,
      });
    }
  }

  return out;
}
