// Nachweis der Unterweisung — документ, который уходит из системы и читается
// отдельно от неё (§ 7.8 и § 8 спека, образец состава — DGUV Regel 100-001).
//
// Вид ведомости — бумажный бланк самой фирмы («Teilnehmerliste /
// Unterschriftennachweis»), который до этого заполняли от руки. Решение
// владельца: проверка — это момент, когда «достаём отчёт и говорим: вот, все
// инструктажи проведены», и лист должен выглядеть тем, что инспектор видел
// сотни раз. Порядок сверху вниз:
//   1. название инструктажа и подзаголовок с темами;
//   2. шапка в четыре строки: фирма, дата, депо, кто проводил;
//   3. одна фраза — что подтверждает подпись;
//   4. таблица: Nr. · Name, Vorname · Datum · Unterschrift (сама картинка);
//   5. линия для подписи проводившего.
// Титульная страница со сводкой фактов (продолжительность, форма проведения,
// материал, проверка понимания) остаётся: этого бланк не держал, а DGUV спросит.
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
import { dateIn, formatDate, formatDateTime, intlLocale } from "@/lib/i18n/datetime";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import type { ImageMap, ReportBlock, ReportDocument, ReportSection, TableCell } from "@/lib/reports/document";
import { BRIEFING_CATEGORY_KEY, BRIEFING_PARTICIPANT_STATUS_KEY } from "./labels";
import { JOB_ROLE_KEY } from "@/lib/personnel/job-roles";
import type {
  BriefingCategory,
  BriefingDeliveryMode,
  BriefingParticipantMode,
  BriefingParticipantStatus,
  BriefingStatus,
  JobRole,
} from "@/types/database";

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
  /**
   * Подпись стоит на бумажном ЛИСТЕ, приложенном одним сканом (200). При
   * `held_at` ведомости дата такой строки — момент проведения (DT2), а не день
   * загрузки скана.
   */
  onSheet?: boolean;
  /**
   * Подпись на бумаге снята фото ТОЛЬКО подписи (13.10) и стоит картинкой в
   * клетке (`signatureKey`), а не приложением. Пометка «Papier» — в колонке
   * даты: клетка подписи низкая, подпись под картинкой съела бы саму картинку.
   */
  paperSignature?: boolean;
  /**
   * Номер приложения со сканом бумажной подписи (05.10). Есть — в клетке
   * подписи «Auf Papier unterschrieben → Anlage N» вместо картинки: лист A4,
   * ужатый до клетки, был серым пятном. Нет у бумажной строки — файла нет
   * вовсе (старые записи), в клетке остаётся состояние «Auf Papier».
   */
  annex?: number | null;
}

export interface NachweisData {
  company: string;
  /** Часть текстов переведена машиной на язык документа (`nachweis-localize-server.ts`). */
  machineTranslated?: boolean;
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
    /**
     * Поимённая ведомость (200) — третья формулировка охвата: «все N,
     * работавших по должностям X» для людей, выбранных по имени, была бы
     * неправдой в документе для проверяющего (находка F1).
     */
    participant_mode?: BriefingParticipantMode;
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
    /** Бумажный лист (DT2): когда инструктаж прошёл — ставит проводивший при закрытии. */
    held_at?: string | null;
    /** Когда проводивший подписал закрытие (часы базы). */
    instructor_signed_at?: string | null;
    /** Ключ картинки подписи проводившего в ImageMap; нет — линия для подписи от руки. */
    instructorSignatureKey?: string | null;
  };
  participants: NachweisParticipant[];
  /**
   * Неизменность (спек § 16): id этой выгрузки (печатается и пишется в журнал
   * вместе с SHA-256 PDF), отпечаток содержания по текущим данным и отпечаток,
   * записанный при закрытии. `sealed: null` — ведомость закрыта до журнала.
   */
  seal?: { exportId: string; current: string | null; sealed: string | null };
  generatedAt: string;
  /** Часовой пояс организации: в нём печатаются все отметки времени. */
  timeZone: string | null;
  /**
   * Сколько картинок подписей не удалось приложить. Документ обязан сказать это
   * вслух: иначе он выглядит полным, хотя доказательства в нём нет.
   */
  missingSignatures?: number;
  /**
   * Сколько приложений «Anlage» со сканами бумажных подписей идёт в конце PDF
   * (05.10). Сами страницы приклеивает `appendAnnexes` после рендера; документ
   * обязан сказать о них в разделе подписей — иначе «→ Anlage 3» в клетке
   * ведёт в никуда для того, кто читает только первые страницы.
   */
  annexCount?: number;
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

/**
 * Порядок ведомости — по ФАМИЛИИ, а не по времени добавления: проверяющий
 * ищет в списке человека, которого назвал, и ведёт пальцем по алфавиту.
 * Он же держит нумерацию на месте: отменённая подпись номера не занимает
 * (её здесь нет), а когда человек подписывается заново, его новая строка
 * встаёт в тот же алфавитный слот — распечатка, сделанная до правки, всё
 * ещё сходится с этой построчно.
 *
 * Отдельной функцией — потому что тем же порядком роут нумерует приложения
 * со сканами (`planAnnexes`): «Anlage 1» стоит у первой бумажной строки
 * сверху, а не у той, что загрузили первой.
 */
export function rosterOrder<T extends Pick<NachweisParticipant, "id" | "employee_name" | "employee_code" | "status">>(
  participants: T[],
  locale: Locale,
): T[] {
  const collator = new Intl.Collator(intlLocale(locale), { sensitivity: "base", numeric: true });
  return participants
    .filter((p) => p.status !== "voided")
    .sort(
      (x, y) =>
        collator.compare(x.employee_name, y.employee_name) ||
        collator.compare(x.employee_code ?? "", y.employee_code ?? "") ||
        // Последний ключ — id: два полных однофамильца без табельных номеров
        // всё равно должны идти в одном и том же порядке при каждой выгрузке.
        (x.id < y.id ? -1 : x.id > y.id ? 1 : 0),
    );
}

export function buildBriefingDocument(data: NachweisData, locale: Locale): ReportDocument {
  const b = data.briefing;
  const tz = data.timeZone;
  const missing = data.missingSignatures ?? 0;
  const annexCount = data.annexCount ?? 0;
  const roles = b.job_roles.map((r) => t(locale, JOB_ROLE_KEY[r])).join(" · ");
  const alive = rosterOrder(data.participants, locale);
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

  /**
   * Строка ведомости — четыре колонки бумажного бланка фирмы: номер, имя, дата,
   * подпись. Того, что в бланке негде было держать, а у нас есть, колонки не
   * добавляют (иначе лист перестаёт быть узнаваемым), а несут внутри своей
   * клетки — рядом с тем, к чему относится:
   *   • табельный номер и полугодовой цикл JArbSchG — к имени (это про человека);
   *   • язык листа и пометка «подписано позже» — к дате (это про подтверждение).
   */
  // Подпись на бумаге получает момент проведения, который поставил
  // проводивший при закрытии (DT2): «nachgeholt am <день загрузки>» у неё было
  // бы неправдой — люди расписались на беседе, а позже только загрузили скан.
  // С 05.10 — у ЛЮБОЙ бумажной строки, не только с общего листа: скан на
  // одного — та же бумага с той же беседы.
  const heldFor = (p: NachweisParticipant) => (p.status === "paper" && b.held_at ? b.held_at : null);
  const rosterRows: TableCell[][] = alive.map((p, i) => {
    const held = heldFor(p);
    // Бумага без момента проведения: известно только, когда загрузили скан.
    // Так и пишем — «nachgeholt am» читалось бы как «расписался в тот день».
    const paperScan = p.status === "paper" && !held && p.signed_at;
    const later =
      !held && !paperScan && p.signed_at && dateIn(p.signed_at, tz) > b.briefing_date
        ? ` · ${tFormat(locale, "briefingNachweisSignedLater", { date: stampDate(p.signed_at, tz, locale) })}`
        : "";
    const code = p.employee_code ? ` · ${p.employee_code}` : "";
    const cycle = p.cycle_months === 6 ? ` · ${t(locale, "briefingNachweisMinorCycle")}` : "";
    const sheet = p.confirm_locale ? ` · ${p.confirm_locale.toUpperCase()}` : "";
    const reason = p.absent_reason ? ` · ${p.absent_reason}` : "";
    return [
      // Номер — позвоночник документа: 1..N по тем, кто в списке и есть.
      String(i + 1),
      `${p.employee_name}${code}${cycle}`,
      // Дата И ВРЕМЯ подтверждения: юридически важно, когда именно человек
      // подписал, а не только в какой день.
      held
        ? `${stamp(held, tz, locale)}${sheet}${p.paperSignature ? ` · ${t(locale, "briefingNachweisPaperTag")}` : ""}`
        : paperScan
          ? tFormat(locale, p.paperSignature ? "briefingNachweisPaperPhotoDate" : "briefingNachweisPaperScanDate", {
              date: stamp(p.signed_at, tz, locale),
            })
          : p.signed_at
            ? `${stamp(p.signed_at, tz, locale)}${sheet}${later}`
            : "—",
      // Бумага со сканом — ссылка на приложение в конце документа, а не
      // картинка: лист A4 в клетке размером с подпись был серым пятном.
      p.status === "paper" && p.annex
        ? { image: null, text: tFormat(locale, "briefingNachweisPaperAnnex", { n: p.annex }) }
        : p.signatureKey
        ? { image: { key: p.signatureKey }, text: "", tall: p.paperSignature || undefined }
        : // Не подписал — в клетке подписи стоит состояние с причиной, серым.
          // Ни пропустить строку (список выглядел бы полным), ни оставить клетку
          // пустой (читается как «забыли приложить подпись») нельзя.
          { image: null, text: `${t(locale, BRIEFING_PARTICIPANT_STATUS_KEY[p.status])}${reason}` },
    ];
  });

  const unconfirmed = alive.filter((p) => p.status !== "signed" && p.status !== "paper");
  const tally = (["absent", "pending"] as const)
    .map((st) => ({ st, n: unconfirmed.filter((p) => p.status === st).length }))
    .filter((x) => x.n > 0)
    .map((x) => `${t(locale, BRIEFING_PARTICIPANT_STATUS_KEY[x.st])} ${x.n}`)
    .join(" · ");

  const rosterBlocks: ReportBlock[] = [
    // Шапка бланка: фирма, дата, кто проводил. Депо не пишем (владелец 28.09):
    // документ — фирмы, а внутренние имена локаций («Depot 10») проверяющему
    // ничего не говорят. Она стоит НАД списком, а не
    // только на титульной странице: лист с подписями отрывают и показывают
    // отдельно, и он обязан сам отвечать, чей он и от какого числа.
    {
      kind: "kv",
      rows: [
        { label: t(locale, "briefingNachweisCompany"), value: data.company || "—" },
        { label: t(locale, "briefingNachweisBriefingDate"), value: plainDate(b.briefing_date, locale) },
        {
          label: t(locale, "briefingNachweisInstructorPerson"),
          value: b.instructor_role ? `${b.instructor_name} · ${b.instructor_role}` : b.instructor_name,
        },
      ],
    },
    // Что именно подтверждает подпись — одной фразой прямо над таблицей, как в
    // бланке. Без неё подпись доказывает только присутствие, а спрашивают про
    // «понял содержание и будет соблюдать».
    { kind: "note", text: t(locale, "briefingNachweisConfirmSentence") },
    {
      kind: "table",
      columns: [
        t(locale, "briefingNachweisNo"),
        t(locale, "briefingNachweisNameCol"),
        t(locale, "briefingFormDate"),
        t(locale, "briefingNachweisSignatureCol"),
      ],
      // Ширины заданы руками: у клетки с картинкой длины текста нет, и
      // автоширина отдала бы подписи самую узкую колонку.
      colWidths: ["6%", "42%", "25%", "27%"],
      rowHeight: 26,
      rows: rosterRows,
    },
    {
      kind: "note",
      // Строка охвата объясняет проверяющему, по какому правилу список полон.
      // У приёмной ведомости правило другое: она заведена на одного человека,
      // и её должность стоит в записи только потому, что колонка обязательна.
      text: b.hire_employee_id
        ? tFormat(locale, "briefingNachweisScopeHire", {
            date: plainDate(b.briefing_date, locale),
          })
        : b.participant_mode === "people"
          ? tFormat(locale, "briefingNachweisScopePeople", {
              n: alive.length,
              date: plainDate(b.briefing_date, locale),
            })
          : tFormat(locale, "briefingNachweisScope", {
              n: alive.length,
              date: plainDate(b.briefing_date, locale),
              roles,
            }),
    },
  ];
  // Двухбуквенный код языка в колонке даты без объяснения — загадка в документе
  // для надзора. Строка-легенда появляется только тогда, когда коды в списке
  // действительно есть.
  if (data.machineTranslated) {
    rosterBlocks.push({ kind: "note", text: t(locale, "briefingNachweisMachineTranslated") });
  }
  if (alive.some((p) => p.confirm_locale)) {
    rosterBlocks.push({ kind: "note", text: t(locale, "briefingNachweisSheetLangHint") });
  }
  // Счёт подписей — чтобы «кого не хватает» читалось цифрой, а не пересчётом
  // шестидесяти строк глазами. Когда подписали все, считать нечего.
  if (unconfirmed.length > 0) {
    rosterBlocks.push({
      kind: "note",
      text: tFormat(locale, "briefingNachweisTally", {
        signed: alive.length - unconfirmed.length,
        total: alive.length,
        rest: tally,
      }),
    });
  }
  // День загрузки скана листа — служебная пометка (DT2), отдельно от момента
  // проведения, который стоит в строках.
  const uploads = [
    ...new Set(
      alive
        .filter((p) => p.onSheet && heldFor(p) && p.signed_at)
        .map((p) => stampDate(p.signed_at, tz, locale)),
    ),
  ];
  if (uploads.length > 0) {
    rosterBlocks.push({
      kind: "note",
      text: tFormat(locale, "briefingNachweisSheetUploaded", { dates: uploads.join(", ") }),
    });
  }
  // Подпись проводившего. Закрыл ведомость подписью в системе (бумажный лист,
  // DT2) — печатаем саму подпись и время; иначе — линия для подписи от руки на
  // распечатке, как на бумажном бланке.
  const instructorName = b.instructor_role ? `${b.instructor_name} · ${b.instructor_role}` : b.instructor_name;
  if (b.instructorSignatureKey) {
    rosterBlocks.push({
      kind: "images",
      title: t(locale, "briefingNachweisInstructorSignature"),
      images: [{ key: b.instructorSignatureKey, caption: instructorName }],
    });
    if (b.instructor_signed_at) {
      rosterBlocks.push({
        kind: "note",
        text: tFormat(locale, "briefingNachweisInstructorSigned", { date: stamp(b.instructor_signed_at, tz, locale) }),
      });
    }
  } else {
    rosterBlocks.push({
      kind: "signline",
      label: t(locale, "briefingNachweisInstructorSignature"),
      name: instructorName,
    });
  }
  // Неизменность (спек § 16): id выгрузки и отпечаток содержания — на листе с
  // подписями, который отрывают и показывают отдельно. Расхождение с
  // отпечатком при закрытии печатается прямо, а не прячется.
  if (data.seal) {
    rosterBlocks.push({
      kind: "kv",
      rows: [
        { label: t(locale, "briefingNachweisDocId"), value: data.seal.exportId },
        { label: t(locale, "briefingNachweisDataHash"), value: data.seal.current ?? "—" },
      ],
    });
    rosterBlocks.push({
      kind: "note",
      text: !data.seal.sealed
        ? t(locale, "briefingNachweisSealMissing")
        : data.seal.current === data.seal.sealed
          ? t(locale, "briefingNachweisSealOk")
          : tFormat(locale, "briefingNachweisSealMismatch", { hash: data.seal.sealed }),
    });
  }

  sections.push({
    id: "roster",
    title: t(locale, "briefingNachweisRoster"),
    internal: false,
    personal: true,
    blocks: rosterBlocks,
  });

  // Сами подписи стоят теперь в клетках ведомости, и вторая сетка картинок
  // удваивала бы документ. Раздел остаётся ради того, что по картинке НЕ видно:
  // сколько подписей не приложилось (в клетке серая плашка — её легко принять за
  // оформление), сколько лежит бумажными сканами в PDF, и не пуста ли ведомость
  // подписями вообще. Сказать нечего — раздела нет.
  const signatureBlocks: ReportBlock[] = [];
  if (missing > 0) {
    signatureBlocks.push({ kind: "note", text: tFormat(locale, "briefingNachweisSignatureMissing", { n: missing }) });
  }
  // Сканы бумажных подписей — приложениями в конце документа (05.10). Одна
  // пометка на все: где они и где бумажный оригинал.
  if (annexCount > 0) {
    signatureBlocks.push({
      kind: "note",
      text: tFormat(locale, "briefingNachweisAnnexNote", { range: annexCount === 1 ? "1" : `1–${annexCount}` }),
    });
  }
  // Фото подписи с бумаги в клетке (13.10): что значит пометка «Papier», почему
  // картинка светлее листа и где оригинал.
  if (alive.some((p) => p.paperSignature)) {
    signatureBlocks.push({ kind: "note", text: t(locale, "briefingNachweisPaperPhotoNote") });
  }
  if (signed.length === 0 && missing === 0 && annexCount === 0) {
    signatureBlocks.push({ kind: "note", text: t(locale, "briefingNachweisNoSignatures") });
  }

  if (signatureBlocks.length > 0) {
    sections.push({
      id: "signatures",
      title: t(locale, "briefingNachweisSignatures"),
      internal: false,
      personal: true,
      blocks: signatureBlocks,
    });
  }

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
    // Заголовок — НАЗВАНИЕ самого инструктажа («Jährliche Gesamtunterweisung
    // 2026»), как на бланке фирмы: его ищут глазами в папке и называют в
    // разговоре. Подзаголовок говорит, что это за лист: «Teilnehmerliste /
    // Unterschriftennachweis». Темы в нём больше не повторяются (владелец
    // 13.10): они стоят строкой «Inhalte» в блоке фактов ниже, и восемь тем
    // дважды на одной странице читались как ошибка вёрстки. Тем нет — их место
    // занимает вид инструктажа, иначе лист не говорит, о чём он. Термин «Nachweis
    // der Unterweisung» остаётся подписью блока фактов на титульной странице.
    title: b.title,
    subject: b.content_summary.trim()
      ? t(locale, "briefingNachweisSubtitle")
      : `${t(locale, BRIEFING_CATEGORY_KEY[b.category])} — ${t(locale, "briefingNachweisSubtitle")}`,
    subjectShort: `${t(locale, BRIEFING_CATEGORY_KEY[b.category])} · ${plainDate(b.briefing_date, locale)}`,
    period: plainDate(b.briefing_date, locale),
    generatedAt: data.generatedAt,
    company: data.company,
    summary: {
      // Плашка аннулирования на титульной странице (§ 8 спека): раздела на
      // втором листе недостаточно — первый лист и есть то, что смотрят.
      tiles: [
        ...(b.status === "annulled"
          ? [
              {
                label: t(locale, "briefingStatusAnnulled"),
                value: stampDate(b.annulled_at, tz, locale),
                note: b.annul_reason ?? "—",
                tone: "alert" as const,
              },
            ]
          : []),
        // Данные разошлись с отпечатком при закрытии — плашкой на первом листе
        // (спек § 16): проверяющий смотрит первый лист.
        ...(data.seal?.sealed && data.seal.current !== data.seal.sealed
          ? [
              {
                label: t(locale, "briefingNachweisDataHash"),
                value: "≠",
                note: tFormat(locale, "briefingNachweisSealMismatch", { hash: data.seal.sealed }),
                tone: "alert" as const,
              },
            ]
          : []),
      ],
      // Сетка первой страницы: сначала короткие факты парами, затем длинные —
      // каждый своей строкой (`wide`). Раньше список тем стоял в паре с именем
      // материала и растягивал строку на десять линий (владелец 13.10).
      facts: [
        { label: t(locale, "briefingFormDate"), value: plainDate(b.briefing_date, locale) },
        {
          label: t(locale, "briefingFormInstructor"),
          value: b.instructor_role ? `${b.instructor_name} · ${b.instructor_role}` : b.instructor_name,
        },
        { label: t(locale, "briefingCloseComprehension"), value: yesNo(locale, b.comprehension_checked) },
        { label: t(locale, "briefingCloseQuestions"), value: yesNo(locale, b.questions_logged) },
        {
          label: t(locale, "briefingCloseMode"),
          value: b.delivery_mode ? t(locale, DELIVERY_MODE_KEY[b.delivery_mode]) : "—",
        },
        // Продолжительность печатается, только если её кто-то указал. Подставить
        // сюда число за человека — значит вписать в доказательный документ факт,
        // которого никто не подтверждал.
        ...(b.duration_minutes
          ? [{ label: t(locale, "briefingFormDuration"), value: String(b.duration_minutes) }]
          : []),
        { label: t(locale, "briefingFormRoles"), value: roles, wide: true },
        ...(b.content_summary
          ? [{ label: t(locale, "briefingFormTopics"), value: b.content_summary, wide: true }]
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
                wide: true,
              },
            ]
          : []),
        ...(b.comprehension_note
          ? [{ label: t(locale, "briefingCloseNote"), value: b.comprehension_note, wide: true }]
          : []),
      ],
      factsAsOf: b.closed_at ? stampDate(b.closed_at, tz, locale) : plainDate(b.briefing_date, locale),
    },
    summaryTitle: t(locale, "toolsAnnualTraining"),
    factsTitle: t(locale, "briefingNachweisTitle"),
    contentsTitle: t(locale, "rptContents"),
    internalMark: "",
    internalShort: "",
    timelineColumns: [t(locale, "briefingFormDate"), t(locale, "status"), t(locale, "briefingFormTopics")],
    // Служебные строки — те же, что у досье машины (рендерер один), кроме
    // плашки на месте несостоявшейся картинки: в этом документе картинка бывает
    // только подписью, и слово «фото» на месте подписи сбивает с толку того,
    // кто как раз выясняет, подписал человек или нет.
    photoUnavailable: t(locale, "briefingNachweisSignatureFileMissing"),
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

/** Что печатается в шапке приложения со сканом бумажной подписи (05.10). */
export interface AnnexText {
  title: string;
  lines: string[];
  alert: string | null;
  note: string;
}

/**
 * Шапка приложения «Anlage N»: страницу отрывают и показывают отдельно, как
 * лист ведомости, поэтому она сама говорит, к какому инструктажу и к какой
 * выгрузке относится (Dok-ID), чья на ней подпись, когда загружен скан и
 * какой у исходного файла SHA-256. «Кем загружено» не печатаем: журнал
 * действий читает только админ (197), и выгрузки админа и кадровика
 * различались бы.
 */
export function buildAnnexText(
  input: {
    no: number;
    people: Pick<NachweisParticipant, "employee_name" | "employee_code" | "signed_at">[];
    revoked: Pick<NachweisParticipant, "employee_name" | "employee_code">[];
    hash: string | null;
    kind: "image" | "pdf" | "none";
    exportId: string;
    briefing: Pick<NachweisData["briefing"], "title" | "briefing_date" | "status" | "annulled_at" | "annul_reason">;
    timeZone: string | null;
  },
  locale: Locale,
): AnnexText {
  const tz = input.timeZone;
  const person = (p: { employee_name: string; employee_code: string | null }) =>
    p.employee_code ? `${p.employee_name} · ${p.employee_code}` : p.employee_name;
  const lines = [
    tFormat(locale, "briefingAnnexBriefing", {
      title: input.briefing.title,
      date: plainDate(input.briefing.briefing_date, locale),
    }),
  ];
  if (input.people.length === 1 && input.revoked.length === 0) {
    lines.push(tFormat(locale, "briefingAnnexPerson", { name: person(input.people[0]) }));
  } else {
    const revoked = t(locale, "briefingAnnexRevoked");
    lines.push(
      tFormat(locale, "briefingAnnexList", {
        n: input.people.length,
        names: [
          ...input.people.map((p) => p.employee_name),
          ...input.revoked.map((p) => `${p.employee_name} (${revoked})`),
        ].join(", "),
      }),
    );
  }
  // Момент загрузки скана — самый ранний у людей с этого файла (у листа он
  // общий; у склеенных копий — когда появилась первая).
  const uploaded = input.people
    .map((p) => p.signed_at)
    .filter((v): v is string => Boolean(v))
    .sort()[0];
  if (uploaded) lines.push(tFormat(locale, "briefingAnnexUploaded", { date: stamp(uploaded, tz, locale) }));
  if (input.hash) lines.push(tFormat(locale, "briefingAnnexHash", { hash: input.hash }));
  lines.push(`${t(locale, "briefingNachweisDocId")}: ${input.exportId}`);
  return {
    title: tFormat(locale, "briefingAnnexTitle", { n: input.no }),
    lines,
    // Аннулированная ведомость: оторванная страница приложения не должна
    // выглядеть действующим доказательством.
    alert:
      input.briefing.status === "annulled"
        ? tFormat(locale, "briefingNachweisAnnulled", {
            date: stampDate(input.briefing.annulled_at, tz, locale),
            reason: input.briefing.annul_reason ?? "—",
          })
        : null,
    // Файла в документе нет — и говорить «контраст подправлен» не о чем.
    note:
      input.kind === "none" ? "" : t(locale, input.kind === "pdf" ? "briefingAnnexPdfNote" : "briefingAnnexImageNote"),
  };
}
