// Напоминания о годовом инструктаже — чистый расчёт, без базы.
//
// Строка ОДНА НА ГРУППУ, а не на человека: через год после первого инструктажа
// краснеют разом все водители компании, и лента из пятидесяти одинаковых строк
// утопила бы сроки ТО и страховок (тот же урок, что у блока приёма на работу).
// Поимённо — на экране инструктажей.
//
// Обязательные темы (`BRIEFING_PRESETS`) напоминают о себе ВСЕГДА и по всем
// работающим, КОМУ ОНИ ПОЛОЖЕНЫ (`audience` пресета: четыре — всем, тема 8 —
// водителям): § 12 ArbSchG требует инструктаж до начала работы, поэтому фирма,
// не проводившая их ни разу, должна увидеть это сразу, а не молчать до первой
// проверки. Тема 8 до 31.12.2026 (и в первый год работы водителя) — жёлтая,
// правило в `topicStatus`.
//
// Свои темы — по прежнему правилу: считаем только по должностям, которые хоть
// раз попадали в ЗАКРЫТЫЙ инструктаж этой темы, иначе новая компания краснеет
// ещё и по тому, чего никогда не планировала проводить. Обратная сторона —
// должность, не инструктированная ни разу, по своим темам молчит, поэтому о
// таких говорит экран (§ 7.6 спека).
import { BRIEFING_PRESETS } from "@/lib/briefings/presets";
import { coverageMap, dueWithin } from "@/lib/briefings/coverage";
import { coversRoles, topicStatus, worksOn, type CoverageCandidate } from "@/lib/briefings/rules";
import { BRIEFING_CATEGORY_KEY } from "@/lib/briefings/labels";
import type { BriefingCategory, BriefingParticipantMode, BriefingStatus, JobRole } from "@/types/database";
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
  briefings: {
    category: BriefingCategory;
    job_roles: JobRole[];
    status: BriefingStatus;
    /** Приёмная ведомость — на одного человека (миграция 155). */
    hire_employee_id?: string | null;
    /** Поимённая ведомость (200) — область своих тем не расширяет. */
    participant_mode?: BriefingParticipantMode;
  }[];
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
    // Приёмная ведомость заведена на одного человека, поимённая (200) — на
    // выбранных по имени, и их должности в этот счёт не идут: иначе своя тема,
    // проведённая двум людям, начнёт спрашиваться со всех сотрудников их
    // должности.
    if (!coversRoles(b)) continue;
    const set = coveredRoles.get(b.category) ?? new Set<JobRole>();
    for (const role of b.job_roles) set.add(role);
    coveredRoles.set(b.category, set);
  }

  // Что считаем и по кому: `null` — по всем работающим (обязательная тема для
  // всех), множество должностей — только по ним (тема 8 — водителям; своя
  // тема — должностям её закрытых ведомостей). Обязательные идут первыми и
  // перекрывают запись из closed-ведомостей: тема обязательна для своей
  // аудитории, даже если прошлая ведомость по ней собирала других.
  const scope = new Map<BriefingCategory, Set<JobRole> | null>();
  for (const preset of BRIEFING_PRESETS) {
    scope.set(preset.category, preset.audience === "everyone" ? null : new Set(preset.audience));
  }
  for (const [category, roles] of coveredRoles) {
    if (!scope.has(category)) scope.set(category, roles);
  }

  // Окно годового цикла (§ 3.6 спека): за 30 дней до конца строка «скоро срок»
  // несёт ещё и ближайшую дату — она отвечает на вопрос, которого не было:
  // КОГДА. Считается ОДИН раз из тех же строк охвата (от темы не зависит),
  // второго запроса нет; просроченные в окно не входят — о них говорит красная
  // строка, срок им обещать нельзя.
  const window = dueWithin(coverageMap(input.staff, input.coverage, input.today), 30);

  for (const [category, roles] of scope) {
    const buckets = { overdue: 0, never: 0, dueSoon: 0 };
    // Тему называем в самой строке. Обязательных тем четыре, и без названия
    // лента показывала четыре одинаковых «Без инструктажа: N сотрудников»,
    // которые ещё и не убрать крестиком: строка требует действия.
    //
    // Тема — КЛЮЧ словаря, а не текст: заголовок собирает reminderTitle(r,
    // locale) у зрителя, и подставить туда готовое немецкое слово значило бы
    // показать русскому владельцу «Unterweisung» внутри русской фразы.
    const topic = { key: BRIEFING_CATEGORY_KEY[category] };

    for (const person of input.staff) {
      // «Работает на эту дату» — ОБЩЕЙ функцией с составом ведомости, а не
      // повторно своим фильтром. Свой не проверял, начал ли человек работать, и
      // принятый со следующего месяца попадал в красную строку «без
      // инструктажа», хотя ни в состав, ни в блок долгов на экране он не
      // входит: одно правило в двух местах уже разошлось.
      if (!worksOn(person, input.today)) continue;
      // `null` — обязательная тема: спрашивается со всех работающих, без
      // оглядки на должность.
      if (roles && !roles.has(person.job_role)) continue;

      const rows = input.coverage.filter((r) => r.employee_id === person.id);
      const { status: state } = topicStatus(person, rows, category, input.today);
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
        title: "",
        titleKey: "remBriefingOverdue",
        titleParams: { count: String(buckets.overdue), topic },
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
        title: "",
        titleKey: "remBriefingNever",
        titleParams: { count: String(buckets.never), topic },
        detail: String(buckets.never),
        href: HREF,
        severity: "red",
        actionRequired: true,
      });
    }
    const nearest = window.find((d) => d.category === category) ?? null;
    if (buckets.dueSoon > 0) {
      out.push({
        key: `briefing-${category}-due-soon`,
        category: "briefing",
        title: "",
        titleKey: "remBriefingDueSoon",
        titleParams: { count: String(buckets.dueSoon), topic },
        // С датой число в подписи лишнее — оно уже стоит в заголовке.
        detail: nearest ? "" : String(buckets.dueSoon),
        ...(nearest ? { detailKey: "remBriefingAnnualWindowDue", detailDate: nearest.dueOn } : {}),
        href: HREF,
        severity: "yellow",
        actionRequired: true,
      });
    }
  }

  return out;
}
