// src/lib/personnel/employee-history.ts — единая лента истории одного человека.
//
// До 20.09 карточка сотрудника держала три разных списка про одно и то же
// прошлое: «История отсутствий», «Передачи» и плитка «Штрафы за 12 мес.».
// Вопрос у руководителя один — что с этим человеком происходило, — а ответ
// приходилось собирать глазами из трёх мест, каждое со своим порядком и своим
// «пусто». Решение владельца: одна лента, свежее сверху, короткий обзор в
// карточке, подробности — в отчёте по сотруднику.
//
// Образец — лента машины (`src/lib/fleet/history.ts`), но здесь функция ЧИСТАЯ:
// строки уже загружены страницей (новых походов в базу лента не делает), а
// сборка и подписи проверяются тестом без Supabase.
//
// Штрафы приходят сюда ТОЛЬКО при праве «ДТП и штрафы» — страница отдаёт пустой
// массив, когда права нет. Это не «ноль штрафов», а «не видно», и разница
// принципиальна: ноль читается как факт о человеке (спек § 6).
import type { AppIconName } from "@/components/ui/app-icon";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import { formatDate, formatNumber } from "@/lib/i18n/datetime";
import { FINE_KIND_KEY } from "@/lib/incidents/fine-labels";
import { ACCIDENT_FAULT_KEY, ACCIDENT_STATUS_KEY } from "@/lib/incidents/accident-labels";
import { accidentStatus } from "@/lib/incidents/accident-status";
import { BRIEFING_CATEGORY_KEY } from "@/lib/briefings/labels";
import { TERMINATION_KEY } from "@/lib/personnel/termination";
import type { HandoverHistoryRow } from "@/lib/fleet/handover-history";
import { actKmText } from "@/lib/fleet/act-odometer";
import type { Absence, AbsenceKind } from "./absence-history";
import type {
  AccidentFault,
  BriefingCategory,
  DocumentType,
  FineKind,
  TerminationType,
} from "@/types/database";

/** Те же подписи видов отсутствия, что стояли в «Истории отсутствий». */
const KIND_KEY: Record<AbsenceKind, string> = {
  vacation: "vacation",
  unpaid: "unpaid",
  parental: "parentalLeave",
  other: "otherLeave",
  sick: "sickLeave",
};

/**
 * Подписи типов документа. Карта повторяет ту, что в
 * `components/personnel/documents-section.tsx`: тянуть её из компонента в
 * чистый модуль значило бы тащить за ней пол-страницы импортов, а четыре
 * значения расходятся только вместе с типом `DocumentType`.
 */
// Единственное число: в разделе документов ярлыки групповые («Договора»),
// а в строке ленты лежит один документ.
const DOC_TYPE_KEY: Record<DocumentType, string> = {
  contract: "empHistDocContract",
  drivers_license: "empHistDocLicense",
  insurance: "empHistDocInsurance",
  other: "empHistDocOther",
};

export interface EmployeeHistoryEvent {
  /** ISO для сортировки (по убыванию). */
  sort: string;
  /** YYYY-MM-DD — что показать справа в строке. */
  date: string;
  icon: AppIconName;
  /** Цвет значка: выдача — зелёный, возврат — красный (23.10); без тона — серый. */
  tone?: "success" | "danger";
  title: string;
  detail: string;
  /**
   * Куда ведёт значок рядом с датой. Подпись локализуется на сервере вместе с
   * остальной строкой: акт передачи — файл (открывается новой вкладкой),
   * карточка штрафа — обычный экран приложения.
   */
  link?: { url: string; newTab: boolean; ariaLabel: string };
  /**
   * Запись помечена ошибочной (штраф с `voided_at`). Строку не прячем — она
   * остаётся в истории, — но показываем приглушённо и со словом «Ошибочный»:
   * иначе снятый штраф читается как настоящий.
   */
  voided?: boolean;
}

/** Штраф этого человека. Колонки — ровно те, что читает страница. */
export interface EmployeeHistoryFine {
  id: string;
  /** timestamptz момента нарушения. */
  occurred_at: string;
  kind: FineKind;
  amount: number | null;
  case_number: string | null;
  voided_at: string | null;
}

/**
 * ДТП этого человека. Колонки — ровно те, что читает страница.
 *
 * Статус здесь НЕ хранится, он выводится из дат (`accidentStatus`) — то же
 * правило, что в разделе «ДТП и штрафы»: карточка сотрудника и карточка ДТП не
 * должны расходиться в том, закрыто дело или нет.
 */
export interface EmployeeHistoryAccident {
  id: string;
  /** timestamptz момента происшествия. */
  occurred_at: string;
  fault: AccidentFault;
  insurer_reported_on: string | null;
  settled_on: string | null;
  /** Собранный Unfallbericht — видимый шаг вперёд, он и есть статус «готов». */
  report_path: string | null;
  voided_at: string | null;
  /** Номер машины на момент печати строки; `null` — машину прочитать не вышло. */
  vehicleLabel: string | null;
}

/** Документ сотрудника — только то, что нужно строке ленты. */
export interface EmployeeHistoryDocument {
  id: string;
  doc_type: DocumentType;
  created_at: string;
  /** День выдачи: у импортированных документов created_at — день импорта,
   *  и без issued_on вся пачка встала бы наверх ленты одной датой. */
  issued_on: string | null;
  expires_on: string | null;
}

/**
 * Передача топливной карты этому человеку или от него (`fuel_card_handovers`).
 * Колонки — ровно те, что читает страница; номер карты — уже маской.
 */
export interface EmployeeHistoryCardHandover {
  id: string;
  /** Выдали человеку (`issued`) или приняли от него (`returned`). */
  action: "issued" | "returned";
  /** День на бумаге — передача датируется им, а не моментом ввода. */
  occurred_on: string;
  created_at: string;
  /** Запись отменена как ошибочная (198): в ленте остаётся, но приглушённо. */
  voided_at: string | null;
  /** «•••• 1234»; `null` — карту прочитать не вышло (переехала в чужую локацию). */
  cardLabel: string | null;
  /** Ссылка на карточку карты — только если карта в локации смотрящего. */
  cardUrl: string | null;
}

/** Тема инструктажа с датой последней засчитанной подписи. */
export interface EmployeeHistoryBriefing {
  category: BriefingCategory;
  lastDate: string | null;
}

/** Вехи трудовых отношений — то, что карточка и так знает по строке сотрудника. */
export interface EmployeeHistoryMilestones {
  internship_started_on: string | null;
  employed_since: string | null;
  employed_until: string | null;
  termination_type: TerminationType | null;
  archived_at: string | null;
}

export interface EmployeeHistoryInput {
  /** Готовая лента отпусков и больничных (`absenceHistory`). */
  absences: Absence[];
  /** Пусто, когда права «ДТП и штрафы» нет: строк не будет вовсе. */
  fines: EmployeeHistoryFine[];
  /** То же право, что у штрафов, и то же правило: пусто — это «не видно». */
  accidents: EmployeeHistoryAccident[];
  /** Передачи машин — и то, что человек получал, и то, что сдавал. */
  handovers: HandoverHistoryRow[];
  /**
   * Передачи топливных карт. Пусто, когда права «Топливо» нет: журнал карт
   * RLS отдаёт только ему и админу, и пустота здесь — «не видно», а не «не было».
   */
  cardHandovers: EmployeeHistoryCardHandover[];
  briefings: EmployeeHistoryBriefing[];
  documents: EmployeeHistoryDocument[];
  employee: EmployeeHistoryMilestones;
}

const day = (iso: string) => (iso ?? "").slice(0, 10);

/** «01.03.2026 – 05.03.2026» или одна дата у незакрытого больничного. */
function absenceRange(a: Absence, locale: Locale): string {
  const from = formatDate(a.starts_on, null, locale);
  return a.ends_on ? `${from} – ${formatDate(a.ends_on, null, locale)}` : from;
}

/**
 * Всё, что случилось с человеком, одной лентой — свежее сверху.
 *
 * `today` нужен ровно для одного различия: дата ухода в будущем — это ещё не
 * увольнение, а назначенное увольнение (человек работает, техника за ним).
 * Назвать его «Увольнение» значит похоронить работающего сотрудника.
 */
export function employeeHistory(
  input: EmployeeHistoryInput,
  locale: Locale,
  today: string,
): EmployeeHistoryEvent[] {
  const events: EmployeeHistoryEvent[] = [];

  for (const a of input.absences) {
    events.push({
      sort: a.starts_on,
      date: a.starts_on,
      icon: "calendar",
      title: t(locale, KIND_KEY[a.kind]),
      detail: [
        absenceRange(a, locale),
        a.days == null
          ? t(locale, "absenceOngoing")
          : tFormat(locale, "absenceDays", { days: a.days }),
      ]
        .filter(Boolean)
        .join(" · "),
    });
  }

  for (const f of input.fines) {
    // Суммы может не быть: до Anhörung её называет только постановление, и
    // «0,00 €» на её месте было бы неправдой — тогда строки о сумме просто нет.
    const amount = f.amount != null ? `${formatNumber(f.amount, locale, 2)} €` : "";
    const voided = Boolean(f.voided_at);
    events.push({
      sort: f.occurred_at,
      date: day(f.occurred_at),
      icon: "euro",
      title: tFormat(locale, "empHistFine", { kind: t(locale, FINE_KIND_KEY[f.kind]) }),
      // Номер дела — то, что человек ищет в письме; органа и обстоятельств в
      // ленте нет: их место в карточке штрафа, ссылка рядом.
      detail: [amount, f.case_number ?? "", voided ? t(locale, "fineStVoided") : ""]
        .filter(Boolean)
        .join(" · "),
      link: {
        url: `/incidents/fines/${f.id}`,
        newTab: false,
        ariaLabel: t(locale, "empHistFineLinkAria"),
      },
      voided,
    });
  }

  for (const a of input.accidents) {
    // Вина — главное, что спрашивают про ДТП водителя, поэтому она в заголовке,
    // а не в подробностях. Второй стороны, места и описания в ленте нет: их
    // место в карточке ДТП, ссылка рядом (ст. 5 DSGVO, минимизация).
    const voided = Boolean(a.voided_at);
    const status = accidentStatus(a);
    events.push({
      sort: a.occurred_at,
      date: day(a.occurred_at),
      icon: "crash",
      title: tFormat(locale, "empHistAccident", { fault: t(locale, ACCIDENT_FAULT_KEY[a.fault]) }),
      // «Ошибочное» отдельной строкой не дублируем: у помеченного ДТП это и есть
      // его статус, и два раза одно слово читалось бы как две разные пометки.
      detail: [a.vehicleLabel ?? "", t(locale, ACCIDENT_STATUS_KEY[status])]
        .filter(Boolean)
        .join(" · "),
      link: {
        url: `/incidents/accidents/${a.id}`,
        newTab: false,
        ariaLabel: t(locale, "empHistAccidentLinkAria"),
      },
      voided,
    });
  }

  for (const h of input.handovers) {
    events.push({
      sort: h.date,
      date: h.date,
      // Направление значком (23.10): выдана — стрелка вправо, возвращена — влево.
      icon: h.direction === "issued" ? "arrowRight" : "arrowLeft",
      tone: h.direction === "issued" ? "success" : "danger",
      title: t(locale, h.direction === "issued" ? "handoverWasIssued" : "handoverWasReturned"),
      // Исправленный пробег акта (221): «подписанное → верное» и пометка — акт не меняется.
      detail: [
        h.vehicleLabel,
        `${actKmText(h.odometerKm, h.odometerFix, (n) => formatNumber(n, locale))} ${t(locale, "km")}`,
        h.odometerFix ? t(locale, "odoActFixed") : "",
      ]
        .filter(Boolean)
        .join(" · "),
      link: {
        url: h.reportUrl,
        // Акт передачи — route handler, отдающий файл: только новой вкладкой.
        newTab: true,
        ariaLabel: t(locale, "historyReportLinkAria"),
      },
    });
  }

  for (const c of input.cardHandovers) {
    const voided = Boolean(c.voided_at);
    events.push({
      // День на бумаге, момент ввода — следом: выдача и возврат одного дня
      // (замена карты) встают в том порядке, в каком их записали.
      sort: `${c.occurred_on}T${(c.created_at ?? "").slice(11)}`,
      date: c.occurred_on,
      icon: "card",
      title: t(locale, c.action === "issued" ? "empHistCardIssued" : "empHistCardReturned"),
      detail: [c.cardLabel ?? "", voided ? t(locale, "empHistCardVoided") : ""].filter(Boolean).join(" · "),
      ...(c.cardUrl
        ? { link: { url: c.cardUrl, newTab: false, ariaLabel: t(locale, "empHistCardLinkAria") } }
        : {}),
      voided,
    });
  }

  for (const b of input.briefings) {
    if (!b.lastDate) continue; // тема без подписи — это долг, а не событие прошлого
    events.push({
      sort: b.lastDate,
      date: b.lastDate,
      icon: "shield",
      title: t(locale, "empHistBriefing"),
      detail: t(locale, BRIEFING_CATEGORY_KEY[b.category]),
    });
  }

  for (const d of input.documents) {
    events.push({
      sort: d.issued_on ?? d.created_at,
      date: day(d.issued_on ?? d.created_at),
      icon: "file",
      title: t(locale, "empHistDocAdded"),
      detail: [
        t(locale, DOC_TYPE_KEY[d.doc_type] ?? "empHistDocOther"),
        d.expires_on ? `${t(locale, "expiresOn")} ${formatDate(d.expires_on, null, locale)}` : "",
      ]
        .filter(Boolean)
        .join(" · "),
    });
  }

  const emp = input.employee;
  if (emp.internship_started_on) {
    events.push({
      sort: emp.internship_started_on,
      date: emp.internship_started_on,
      icon: "user",
      title: t(locale, "internshipStartedOn"),
      detail: formatDate(emp.internship_started_on, null, locale),
    });
  }
  if (emp.employed_since) {
    events.push({
      sort: emp.employed_since,
      date: emp.employed_since,
      icon: "user",
      title: t(locale, "employedSince"),
      detail: formatDate(emp.employed_since, null, locale),
    });
  }
  if (emp.employed_until) {
    // Дата ухода — ПОСЛЕДНИЙ рабочий день (`isLeaving` в personnel/leaving.ts), и
    // в сам этот день человек ещё работает. Поэтому «назначено» держится до
    // конца дня включительно: до 20.09 здесь стояло строгое «>», и утром своего
    // последнего дня водитель был уже «уволен» в ленте — хотя ездил в рейс, а в
    // архив уходил только следующей ночью.
    const planned = emp.employed_until >= today;
    events.push({
      sort: emp.employed_until,
      date: emp.employed_until,
      icon: "user",
      title: t(locale, planned ? "empHistDismissalPlanned" : "empHistDismissed"),
      detail: [
        formatDate(emp.employed_until, null, locale),
        emp.termination_type ? t(locale, TERMINATION_KEY[emp.termination_type]) : "",
      ]
        .filter(Boolean)
        .join(" · "),
    });
  }
  if (emp.archived_at) {
    events.push({
      sort: emp.archived_at,
      date: day(emp.archived_at),
      icon: "archive",
      title: t(locale, "archivedLabel"),
      detail: formatDate(emp.archived_at, null, locale),
    });
  }

  // ISO-строки сравниваются лексикографически корректно; «2026-03-02» и
  // «2026-03-02T10:00:00Z» в один день встают датой вперёд, моментом следом.
  events.sort((a, b) => (b.sort ?? "").localeCompare(a.sort ?? ""));
  return events;
}
