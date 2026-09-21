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
// действующую. Плашка стоит на титульной странице, а не только в разделе:
// проверяющий смотрит первый лист.
import { dateIn, formatDate, formatDateTime } from "@/lib/i18n/datetime";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import type { ImageMap, ReportBlock, ReportDocument, ReportSection, TableCell } from "@/lib/reports/document";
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
  /**
   * Ключ картинки в ImageMap; null — подписи и не должно быть (бумага,
   * отсутствие, отменённая строка). Если подпись есть, но файл не скачался,
   * ключ всё равно стоит: на его месте печатается плашка «нет файла» под именем
   * человека. Пропуск строки означал бы документ, который выглядит полным.
   */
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
    /** `null` — не указана: строки в документе тогда нет вовсе (миграция 156). */
    duration_minutes: number | null;
    instructor_name: string;
    instructor_role: string;
    job_roles: JobRole[];
    /**
     * Приёмная ведомость — на одного человека (миграция 155). Меняет строку
     * охвата: обычная утверждает, что в списке ВСЕ, кто работал в эту дату с
     * такими должностями, и для ведомости на одного новичка это письменная
     * неправда, опровергаемая соседним документом той же фирмы.
     */
    hire_employee_id: string | null;
    material_name: string | null;
    /**
     * Метка версии образца KEPwise, если материал взят из библиотеки (166).
     * Печатается рядом с именем файла — решение владельца: проверяющий должен
     * видеть, по какой редакции бланка инструктировали, а не только как
     * назывался файл. `null` или пусто — материал свой, строка без добавки.
     */
    material_template_version?: string | null;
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
  /** Часовой пояс организации: в нём печатаются все отметки времени. */
  timeZone: string | null;
  /**
   * Сколько картинок подписей не удалось приложить. Документ обязан сказать это
   * вслух: иначе он выглядит полным, хотя доказательства в нём нет.
   */
  missingSignatures?: number;
  /**
   * Сколько бумажных подписей приложено файлом PDF. Картинкой такой скан не
   * является и в документ не встраивается — но молчать о нём нельзя: в составе
   * у человека стоит «подписал на бумаге», и проверяющий должен знать, где
   * лежит сам файл.
   */
  paperPdfScans?: number;
}

/**
 * Дата события (`timestamptz`) в часовом поясе организации. Нарезка ISO-строки
 * давала бы UTC: подпись, поставленная 8 октября в 01:30 по Берлину, печаталась
 * бы как 7 октября — и расходилась бы и с базой, и с пометкой «подписано позже».
 */
function stampDate(value: string | null, tz: string | null, locale: Locale): string {
  return value ? formatDate(value, tz, locale) : "—";
}

/** Дата и время события в часовом поясе организации. */
function stamp(value: string | null, tz: string | null, locale: Locale): string {
  return value ? formatDateTime(value, tz, locale) : "—";
}

/**
 * Дата-колонка (`date`, без времени) — это уже календарная дата организации, и
 * переводить её в часовой пояс нельзя: у пояса западнее UTC полночь уехала бы на
 * сутки назад. Поэтому формат локали, но пояс UTC.
 */
function plainDate(value: string, locale: Locale): string {
  return formatDate(value, "UTC", locale);
}

function yesNo(locale: Locale, value: boolean): string {
  return value ? t(locale, "yes") : t(locale, "no");
}

export function buildBriefingDocument(data: NachweisData, locale: Locale): ReportDocument {
  const b = data.briefing;
  const tz = data.timeZone;
  const missing = data.missingSignatures ?? 0;
  const paperPdf = data.paperPdfScans ?? 0;
  const roles = b.job_roles.map((r) => t(locale, JOB_ROLE_KEY[r])).join(" · ");
  const alive = data.participants.filter((p) => p.status !== "voided");
  const voided = data.participants.filter((p) => p.status === "voided");
  const signed = alive.filter((p) => p.signatureKey);
  const annulledText = tFormat(locale, "briefingNachweisAnnulled", {
    date: stampDate(b.annulled_at, tz, locale),
    reason: b.annul_reason ?? "—",
  });

  const sections: ReportSection[] = [];

  // Аннулирование — первым блоком и в первом же разделе: документ не должен
  // выглядеть действующим ни на первой странице, ни при быстром просмотре.
  if (b.status === "annulled") {
    sections.push({
      id: "annulled",
      title: t(locale, "briefingStatusAnnulled"),
      internal: false,
      personal: false,
      blocks: [{ kind: "note", text: annulledText }],
    });
  }

  const rosterRows: TableCell[][] = alive.map((p) => {
    const later =
      p.signed_at && dateIn(p.signed_at, tz) > b.briefing_date
        ? ` · ${tFormat(locale, "briefingNachweisSignedLater", { date: stampDate(p.signed_at, tz, locale) })}`
        : "";
    const cycle = p.cycle_months === 6 ? ` · ${t(locale, "briefingNachweisMinorCycle")}` : "";
    const reason = p.absent_reason ? ` · ${p.absent_reason}` : "";
    return [
      p.employee_name,
      p.employee_code ?? "—",
      t(locale, JOB_ROLE_KEY[p.job_role]),
      `${t(locale, BRIEFING_PARTICIPANT_STATUS_KEY[p.status])}${reason}${cycle}`,
      `${stamp(p.signed_at, tz, locale)}${later}`,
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
        // Строка охвата объясняет проверяющему, по какому правилу список полон.
        // У приёмной ведомости правило другое: она заведена на одного человека,
        // и её должность стоит в записи только потому, что колонка обязательна.
        text: b.hire_employee_id
          ? tFormat(locale, "briefingNachweisScopeHire", {
              date: plainDate(b.briefing_date, locale),
            })
          : tFormat(locale, "briefingNachweisScope", {
              n: alive.length,
              date: plainDate(b.briefing_date, locale),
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

  // Незагруженные картинки объявляются пометкой ПЕРЕД подписями: рядом с именем
  // человека рендерер напечатает серую плашку, но само число «сколько не
  // приложилось» должно стоять словами — плашку легко принять за оформление.
  const signatureBlocks: ReportBlock[] = [];
  if (missing > 0) {
    signatureBlocks.push({ kind: "note", text: tFormat(locale, "briefingNachweisSignatureMissing", { n: missing }) });
  }
  if (paperPdf > 0) {
    signatureBlocks.push({ kind: "note", text: tFormat(locale, "briefingNachweisPaperPdf", { n: paperPdf }) });
  }
  if (signed.length > 0) {
    signatureBlocks.push({
      kind: "images",
      images: signed.map((p) => ({
        key: p.signatureKey!,
        caption: `${p.employee_name} · ${stamp(p.signed_at, tz, locale)}`,
      })),
    });
  } else if (missing === 0 && paperPdf === 0) {
    signatureBlocks.push({ kind: "note", text: t(locale, "briefingNachweisNoSignatures") });
  }

  sections.push({
    id: "signatures",
    title: t(locale, "briefingNachweisSignatures"),
    internal: false,
    personal: true,
    blocks: signatureBlocks,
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
          rows: voided.map((p) => [p.employee_name, stamp(p.signed_at, tz, locale), p.void_reason ?? "—"]),
        },
      ],
    });
  }

  return {
    locale,
    title: t(locale, "briefingNachweisTitle"),
    subject: `${t(locale, BRIEFING_CATEGORY_KEY[b.category])} · ${b.title}`,
    subjectShort: `${t(locale, BRIEFING_CATEGORY_KEY[b.category])} · ${plainDate(b.briefing_date, locale)}`,
    period: plainDate(b.briefing_date, locale),
    generatedAt: data.generatedAt,
    company: data.company,
    summary: {
      // Плашка аннулирования на титульной странице (§ 8 спека): раздела на
      // втором листе недостаточно — первый лист и есть то, что смотрят.
      tiles:
        b.status === "annulled"
          ? [
              {
                label: t(locale, "briefingStatusAnnulled"),
                value: stampDate(b.annulled_at, tz, locale),
                note: b.annul_reason ?? "—",
                tone: "alert",
              },
            ]
          : [],
      facts: [
        { label: t(locale, "briefingFormDate"), value: plainDate(b.briefing_date, locale) },
        // Продолжительность печатается, только если её кто-то указал. Подставить
        // сюда число за человека — значит вписать в доказательный документ факт,
        // которого никто не подтверждал.
        ...(b.duration_minutes
          ? [{ label: t(locale, "briefingFormDuration"), value: String(b.duration_minutes) }]
          : []),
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
          ? [
              {
                label: t(locale, "briefingCardMaterial"),
                // «Vorlage» и «Stand» не переводим (глоссарий): строка адресована
                // проверяющему, и она одна и та же на любом языке ведомости.
                //
                // У копии образца это уже сказано в самом имени файла
                // («… — Vorlage KEPwise (RU), Stand 2026.1»), и приписка
                // повторила бы редакцию дважды. Она остаётся для СВОЕГО файла,
                // проведённого по образцу: там имя — «praesentation.pdf», и без
                // приписки проверяющий не узнает, по какой редакции учили.
                value:
                  b.material_template_version && !b.material_name.includes("Vorlage KEPwise")
                    ? `${b.material_name} · Vorlage KEPwise, Stand ${b.material_template_version}`
                    : b.material_name,
              },
            ]
          : []),
      ],
      factsAsOf: b.closed_at ? stampDate(b.closed_at, tz, locale) : plainDate(b.briefing_date, locale),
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

/**
 * Ключ картинки подписи в ImageMap — по id строки ведомости.
 *
 * Префикс `sig:` с ДВОЕТОЧИЕМ обязателен: рендерер отчётов различает вид
 * картинки по части ключа до двоеточия (`key.split(":")[0]`). С дефисом
 * подпись считалась бы фотографией и печаталась в рамке 4:3 с обрезкой по
 * краям вместо того, чтобы вписаться целиком в реальных пропорциях.
 */
export function signatureImageKey(participantId: string): string {
  return `sig:${participantId}`;
}

export type { ImageMap };
