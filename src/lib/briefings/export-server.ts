// Nachweis der Unterweisung — документ, который уходит из системы и читается
// отдельно от неё (§ 7.8 и § 8 спека, образец состава — DGUV Regel 100-001).
//
// Что обязательно на бумаге: фирма, дата, продолжительность, тема и содержание,
// ФИО и роль инструктирующего, список участников с подтверждениями. Плюс три
// вещи, которых в образце нет, но без них документ вводит в заблуждение:
//   • строка охвата — по какому правилу список полон (иначе «16 человек» не
//     отличить от «16 из 60, остальные потерялись»);
//   • пометка «подписано позже» у подписи после даты инструктажа — иначе
//     расхождение дат выглядит подделкой (в образце это `nachgeholt am`);
//   • раздел «Исправления» с отменёнными подписями — документ, молчащий о том,
//     что в нём правили, теряет доказательную силу быстрее, чем документ с
//     честной пометкой.
// Аннулированная ведомость говорит это ПЕРВОЙ строкой: её нельзя предъявить как
// действующую.
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import type { ImageMap, ReportDocument, ReportSection, TableCell } from "@/lib/reports/document";
import { BRIEFING_CATEGORY_KEY, BRIEFING_PARTICIPANT_STATUS_KEY } from "./labels";
import { JOB_ROLE_KEY } from "@/lib/personnel/job-roles";
import type { BriefingCategory, BriefingDeliveryMode, BriefingParticipantStatus, BriefingStatus, JobRole } from "@/types/database";

const DELIVERY_MODE_KEY: Record<BriefingDeliveryMode, string> = {
  praesenz: "briefingModePraesenz",
  video_live: "briefingModeVideoLive",
  material_plus_gespraech: "briefingModeMaterialTalk",
};

/** Участник для документа: то, что печатается, и ничего лишнего. */
export interface NachweisParticipant {
  id: string;
  employee_name: string;
  employee_code: string | null;
  job_role: JobRole;
  status: BriefingParticipantStatus;
  signed_at: string | null;
  confirm_locale: string | null;
  cycle_months: 6 | 12;
  absent_reason: string | null;
  void_reason: string | null;
  /** Ключ картинки в ImageMap; null — подписи нет (бумага, отсутствие). */
  signatureKey: string | null;
}

export interface NachweisData {
  company: string;
  briefing: {
    id: string;
    category: BriefingCategory;
    title: string;
    content_summary: string;
    briefing_date: string;
    duration_minutes: number;
    instructor_name: string;
    instructor_role: string;
    job_roles: JobRole[];
    material_name: string | null;
    delivery_mode: BriefingDeliveryMode | null;
    comprehension_checked: boolean;
    comprehension_note: string;
    questions_logged: boolean;
    status: BriefingStatus;
    closed_at: string | null;
    annulled_at: string | null;
    annul_reason: string | null;
  };
  participants: NachweisParticipant[];
  generatedAt: string;
}

function dateOnly(value: string | null): string {
  return value ? value.slice(0, 10) : "—";
}

function timeOf(value: string | null): string {
  return value ? value.slice(0, 16).replace("T", " ") : "—";
}

function yesNo(locale: Locale, value: boolean): string {
  return value ? t(locale, "yes") : t(locale, "no");
}

export function buildBriefingDocument(data: NachweisData, locale: Locale): ReportDocument {
  const b = data.briefing;
  const roles = b.job_roles.map((r) => t(locale, JOB_ROLE_KEY[r])).join(" · ");
  const alive = data.participants.filter((p) => p.status !== "voided");
  const voided = data.participants.filter((p) => p.status === "voided");
  const signed = alive.filter((p) => p.signatureKey);

  const sections: ReportSection[] = [];

  // Аннулирование — первым блоком и в первом же разделе: документ не должен
  // выглядеть действующим ни на первой странице, ни при быстром просмотре.
  if (b.status === "annulled") {
    sections.push({
      id: "annulled",
      title: t(locale, "briefingStatusAnnulled"),
      internal: false,
      personal: false,
      blocks: [
        {
          kind: "note",
          text: tFormat(locale, "briefingNachweisAnnulled", {
            date: dateOnly(b.annulled_at),
            reason: b.annul_reason ?? "—",
          }),
        },
      ],
    });
  }

  const rosterRows: TableCell[][] = alive.map((p) => {
    const later =
      p.signed_at && p.signed_at.slice(0, 10) > b.briefing_date
        ? ` · ${tFormat(locale, "briefingNachweisSignedLater", { date: dateOnly(p.signed_at) })}`
        : "";
    const cycle = p.cycle_months === 6 ? ` · ${t(locale, "briefingNachweisMinorCycle")}` : "";
    const reason = p.absent_reason ? ` · ${p.absent_reason}` : "";
    return [
      p.employee_name,
      p.employee_code ?? "—",
      t(locale, JOB_ROLE_KEY[p.job_role]),
      `${t(locale, BRIEFING_PARTICIPANT_STATUS_KEY[p.status])}${reason}${cycle}`,
      `${timeOf(p.signed_at)}${later}`,
      p.confirm_locale ?? "—",
    ];
  });

  sections.push({
    id: "roster",
    title: t(locale, "briefingNachweisRoster"),
    internal: false,
    personal: true,
    blocks: [
      {
        kind: "note",
        text: tFormat(locale, "briefingNachweisScope", {
          n: alive.length,
          date: b.briefing_date,
          roles,
        }),
      },
      {
        kind: "table",
        columns: [
          // «Сотрудник», а не «Название»: ключ формы создания сюда не годится —
          // в документе для проверки колонка с ФИО должна называться собой.
          t(locale, "briefingNachweisPerson"),
          t(locale, "briefingNachweisEmployeeNo"),
          t(locale, "jobRole"),
          t(locale, "status"),
          t(locale, "briefingNachweisSignedAt"),
          t(locale, "briefingNachweisSheetLang"),
        ],
        rows: rosterRows,
      },
    ],
  });

  sections.push({
    id: "signatures",
    title: t(locale, "briefingNachweisSignatures"),
    internal: false,
    personal: true,
    blocks:
      signed.length > 0
        ? [
            {
              kind: "images",
              images: signed.map((p) => ({
                key: p.signatureKey!,
                caption: `${p.employee_name} · ${timeOf(p.signed_at)}`,
              })),
            },
          ]
        : [{ kind: "note", text: t(locale, "briefingNachweisNoSignatures") }],
  });

  if (voided.length > 0) {
    sections.push({
      id: "corrections",
      title: t(locale, "briefingNachweisCorrections"),
      internal: false,
      personal: true,
      blocks: [
        {
          kind: "table",
          columns: [
            t(locale, "briefingNachweisPerson"),
            t(locale, "briefingNachweisSignedAt"),
            t(locale, "briefingReasonPlaceholder"),
          ],
          rows: voided.map((p) => [p.employee_name, timeOf(p.signed_at), p.void_reason ?? "—"]),
        },
      ],
    });
  }

  return {
    locale,
    title: t(locale, "briefingNachweisTitle"),
    subject: `${t(locale, BRIEFING_CATEGORY_KEY[b.category])} · ${b.title}`,
    subjectShort: `${t(locale, BRIEFING_CATEGORY_KEY[b.category])} · ${b.briefing_date}`,
    period: b.briefing_date,
    generatedAt: data.generatedAt,
    company: data.company,
    summary: {
      tiles: [],
      facts: [
        { label: t(locale, "briefingFormDate"), value: b.briefing_date },
        { label: t(locale, "briefingFormDuration"), value: String(b.duration_minutes) },
        { label: t(locale, "briefingFormRoles"), value: roles },
        {
          label: t(locale, "briefingFormInstructor"),
          value: b.instructor_role ? `${b.instructor_name} · ${b.instructor_role}` : b.instructor_name,
        },
        {
          label: t(locale, "briefingCloseMode"),
          value: b.delivery_mode ? t(locale, DELIVERY_MODE_KEY[b.delivery_mode]) : "—",
        },
        { label: t(locale, "briefingCloseComprehension"), value: yesNo(locale, b.comprehension_checked) },
        { label: t(locale, "briefingCloseQuestions"), value: yesNo(locale, b.questions_logged) },
        ...(b.comprehension_note
          ? [{ label: t(locale, "briefingCloseNote"), value: b.comprehension_note }]
          : []),
        ...(b.content_summary
          ? [{ label: t(locale, "briefingFormTopics"), value: b.content_summary }]
          : []),
        ...(b.material_name
          ? [{ label: t(locale, "briefingCardMaterial"), value: b.material_name }]
          : []),
      ],
      factsAsOf: dateOnly(b.closed_at ?? b.briefing_date),
    },
    summaryTitle: t(locale, "briefingNachweisTitle"),
    factsTitle: t(locale, "toolsAnnualTraining"),
    contentsTitle: t(locale, "rptContents"),
    internalMark: "",
    internalShort: "",
    timelineColumns: [t(locale, "briefingFormDate"), t(locale, "status"), t(locale, "briefingFormTopics")],
    // Те же подписи, что у досье машины: рендерер один, и документы не должны
    // расходиться в служебных строках.
    photoUnavailable: t(locale, "rptPhotoUnavailable"),
    pageLabel: t(locale, "rptPageOf"),
    sections,
  };
}

/** Ключ картинки подписи в ImageMap — по id строки ведомости. */
export function signatureImageKey(participantId: string): string {
  return `sig-${participantId}`;
}

export type { ImageMap };
