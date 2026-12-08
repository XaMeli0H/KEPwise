import type { DepotInfo } from "@/lib/auth/active-org";
import type { Locale } from "@/lib/i18n/messages";
import type { VehicleCan } from "@/lib/telematics/can";
export type VehicleStatus =
  | "active"
  | "at_base"
  | "in_maintenance"
  | "out_of_service"
  | "reserved";
export const VEHICLE_STATUSES: VehicleStatus[] = ["active", "at_base", "in_maintenance", "out_of_service", "reserved"];

export type VehicleType = "van" | "truck_small" | "truck_large" | "other";

export type VehicleClass = "N1" | "N2" | "N3" | "M1" | "other";
export type VehicleFuelType = "diesel" | "petrol" | "electric";

export type EmploymentType =
  | "full_time"
  | "part_time"
  | "mini_job"
  | "temporary" // vorübergehend Beschäftigte (PQ-KEP)
  | "lent_out" // verliehene Beschäftigte (PQ-KEP)
  | "borrowed" // überlassene / entliehene Beschäftigte (PQ-KEP)
  | "managing_director" // Geschäftsführer ausführend tätig (PQ-KEP)
  | "unknown";

/**
 * Должность сотрудника. Одна на человека; совместительство пишется в заметки.
 * `is_driver` — производный флаг, его держит в согласии триггер в БД (086).
 */
export type JobRole =
  | "driver"
  | "foreman"
  | "supervisor"
  | "dispatcher"
  | "fleet_manager"
  | "transport_manager"
  | "mechanic"
  | "warehouse"
  | "accountant"
  | "hr"
  | "office"
  | "management"
  | "other";

export const JOB_ROLES: JobRole[] = [
  "driver",
  "foreman",
  // Supervisor (260): «просто название», правил своих нет — ведёт себя как other.
  "supervisor",
  "dispatcher",
  "fleet_manager",
  "transport_manager",
  "mechanic",
  "warehouse",
  "accountant",
  "hr",
  "office",
  "management",
  "other",
];

/**
 * Тема инструктажа. Первые четыре и `fahrer_jahresunterweisung` (200, только
 * водителям) — обязательные темы фирмы (см. BRIEFING_PRESETS), остальные
 * остаются для «своего» инструктажа и для ведомостей, созданных до миграции 154.
 */
export type BriefingCategory =
  | "gesamtunterweisung" | "datenschutz" | "gleichbehandlung" | "ausweispflicht"
  | "fahrer_jahresunterweisung"
  | "arbeitsschutz" | "fahrer_uvv"
  | "ladungssicherung" | "brandschutz" | "gefahrstoffe";
export const BRIEFING_CATEGORIES: BriefingCategory[] = [
  "gesamtunterweisung", "datenschutz", "gleichbehandlung", "ausweispflicht", "fahrer_jahresunterweisung",
  "arbeitsschutz", "fahrer_uvv", "ladungssicherung", "brandschutz", "gefahrstoffe",
];
/**
 * Как собран состав ведомости (200): `roles` — по должностям на дату
 * (`participantsFor`), `people` — поимённо. Неизменен после создания: от него
 * зависят пересборка, охват должностей и фраза охвата в Nachweis.
 */
export type BriefingParticipantMode = "roles" | "people";
export type BriefingStatus = "draft" | "closed" | "annulled";
export type BriefingDeliveryMode = "praesenz" | "video_live" | "material_plus_gespraech";
export const BRIEFING_DELIVERY_MODES: BriefingDeliveryMode[] = ["praesenz", "video_live", "material_plus_gespraech"];
export type BriefingParticipantStatus = "pending" | "signed" | "paper" | "absent" | "voided";

/**
 * Годовой инструктаж (Jahresunterweisung) — § 12 ArbSchG, § 4 DGUV Vorschrift 1.
 * Закрытая запись (`status: "closed"`) неизменяема кроме аннулирования — см. страж в 153.
 */
export interface StaffBriefing {
  id: string;
  organization_id: string;
  category: BriefingCategory;
  title: string;
  content_summary: string;
  briefing_date: string;
  /**
   * Продолжительность в минутах или `null`, если не указана (миграция 156).
   * Поля в форме нет: остаётся дата — «когда провели». Подставлять число за
   * человека нельзя, оно печатается в Nachweis как доказательство.
   */
  duration_minutes: number | null;
  instructor_name: string;
  instructor_role: string;
  job_roles: JobRole[];
  /**
   * Приёмный инструктаж: ведомость заведена на ОДНОГО сотрудника (миграция 155).
   * `null` — обычная ведомость, состав которой считается по должностям. Признак
   * неизменен после создания, и по нему такая запись не идёт в счёт охвата
   * должностей: иначе один инструктаж одному новичку закрывал бы должность для
   * всей фирмы и навязывал свою тему её сотрудникам.
   */
  hire_employee_id: string | null;
  /** Как собран состав (200): по должностям или поимённо. */
  participant_mode: BriefingParticipantMode;
  /**
   * Какой бланк Gesamtunterweisung проводили (200): `driver`/`workshop`/`office`,
   * `''` — тема без вариантов или вариант неизвестен (старые ведомости). По нему
   * подпись засчитывается только должности этого бланка (решение владельца 28.09).
   */
  variant: BriefingTemplateVariant;
  material_path: string | null;
  material_name: string | null;
  /**
   * Редакция образца KEPwise, из которой скопирован материал (миграция 166).
   * `null` — материал свой или его нет. Ставится при создании; у закрытой
   * ведомости неизменяема (страж в 166), иначе Nachweis сослался бы на
   * редакцию, по которой не учили.
   */
  material_template_id: string | null;
  delivery_mode: BriefingDeliveryMode | null;
  comprehension_checked: boolean;
  comprehension_note: string;
  questions_logged: boolean;
  status: BriefingStatus;
  closed_at: string | null;
  annulled_at: string | null;
  annulled_by: string | null;
  annul_reason: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  /**
   * Бумажный лист (200, DT2): когда инструктаж прошёл на самом деле — ставит
   * проводивший при закрытии. Подписи «на бумаге» печатаются с этим моментом.
   */
  held_at?: string | null;
  /** Подпись проводившего при закрытии (200) — путь в бакете signatures. */
  instructor_signature_path?: string | null;
  /** Когда проводивший подписал закрытие — ставит страж базы. */
  instructor_signed_at?: string | null;
  /** Кто закрыл — ставит страж базы (200). */
  closed_by?: string | null;
}

/**
 * Подпись сотрудника под инструктажем — улика (append-only). Живая строка на
 * человека одна; отменённые подписи (`status: "voided"`) остаются рядом.
 */
export interface StaffBriefingParticipant {
  id: string;
  organization_id: string;
  briefing_id: string;
  employee_id: string;
  job_role: JobRole;
  status: BriefingParticipantStatus;
  signer_name: string | null;
  signature_path: string | null;
  confirm_locale: Locale | null;
  cycle_months: 6 | 12;
  absent_reason: string | null;
  void_reason: string | null;
  signed_at: string | null;
  created_at: string;
  /** Кто и когда отменил подпись — ставит страж базы (200). */
  voided_at?: string | null;
  voided_by?: string | null;
}

/**
 * Вариант годового инструктажа по рабочему месту. Пустая строка — тема без
 * вариантов (разовые при приёме): в БД так и лежит `''`, а не null, чтобы
 * сравнения и уникальный путь обходились без тройственной логики.
 */
export type BriefingTemplateVariant = "" | "driver" | "workshop" | "office";
export const BRIEFING_TEMPLATE_VARIANTS: BriefingTemplateVariant[] = ["", "driver", "workshop", "office"];

/**
 * Редакция общего образца материала (миграция 166). Таблица без
 * `organization_id` намеренно: бланки одинаковы для всех фирм (решение
 * владельца 19.09), как справочник марок в 084. Пишет только платформа
 * сервисным ключом; читает приложение через `briefing_templates_list()`.
 * Append-only: новая редакция — новая строка, старая остаётся.
 */
export interface BriefingTemplate {
  id: string;
  category: BriefingCategory;
  variant: BriefingTemplateVariant;
  /** Язык самого бланка. Материалов на tr/pl нет — им предлагается немецкий. */
  locale: Locale;
  /** Дата редакции: по ней видно, что копия у фирмы старее выложенной. */
  edition_date: string;
  /** Метка версии из бланка, «2026.1». */
  version_label: string;
  /** Путь в приватном бакете `briefing-templates`. */
  storage_path: string;
  /** Имя файла при скачивании — по-немецки, как его ждёт человек. */
  file_name: string;
  /** Основание одной строкой (немецкое) — печатается на карточке библиотеки. */
  law_note: string;
  /**
   * Кто выложил редакцию. Наружу НЕ уходит: `briefing_templates_list()` эту
   * колонку не отдаёт (это id платформенного админа, а не факт о материале),
   * поэтому в приложении она есть только на платформенном пути через
   * служебный клиент.
   */
  created_by: string | null;
  created_at: string;
}

export type DocumentType = "contract" | "drivers_license" | "insurance" | "other";

export type LeaveType = "vacation" | "unpaid" | "other" | "parental";

export type LeaveStatus = "planned" | "approved";

export interface Tour {
  id: string;
  organization_id: string;
  tour_number: string;
  zone: string | null;
  is_active: boolean;
  /** Норма километров круга депо→район→депо за день (159); null — не задана, K не считается. */
  km_norm: number | null;
  /** Ответственный сотрудник (один на тур; у сотрудника туров может быть несколько). */
  assigned_employee_id: string | null;
  created_at: string;
  updated_at: string;
}

/** Настройки туров локации (286): примерная норма км в день для курьера без тура. Строки нет — норма не задана. */
export interface TourSettings {
  organization_id: string;
  flex_km_norm: number | null;
  updated_at: string;
  updated_by: string | null;
}

// ── Рабочее время и минималка (232) ─────────────────────────────────────────
// Строки таблиц. Клиент читает их не напрямую, а функциями worktime_month /
// worktime_employee_month (политики отрезают платформенного админа), но форма
// строки нужна и им, и выгрузке по ст. 15 DSGVO. С 233 день — только часы и код.

export type WorktimeDayCode = "K" | "U" | "UU" | "F" | "SA" | "SU" | "WE" | "FREI";
export type WorktimeSource = "manual" | "template";

export interface WorktimeDayRow {
  id: string;
  organization_id: string;
  employee_id: string;
  work_date: string;
  /** Часы дня в минутах (0..1440) — ввод, а не расчёт (233). */
  minutes: number | null;
  code: WorktimeDayCode | null;
  absent_minutes: number | null;
  source: WorktimeSource;
  confirmed: boolean;
  updated_by: string | null;
  updated_at: string;
}

export type WorktimeEventKind =
  | "day_set"
  | "day_cleared"
  | "days_moved"
  | "days_confirmed"
  | "employee_month_set"
  | "month_set"
  | "pay_terms_added"
  | "pay_terms_voided"
  | "settings_set"
  | "month_exported"
  | "batch_undone";

export interface WorktimeEventRow {
  id: string;
  organization_id: string;
  kind: WorktimeEventKind;
  batch_id: string;
  employee_id: string | null;
  work_date: string | null;
  month: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  source: WorktimeSource | null;
  reason: string | null;
  actor: string | null;
  /** Снимок имени на момент правки: удалённый аккаунт не стирает «кто исправил». */
  actor_name: string;
  created_at: string;
}

export interface WorktimeEmployeeMonthRow {
  id: string;
  organization_id: string;
  employee_id: string;
  month: string;
  gross_cents: number | null;
  paid_on: string | null;
  note: string | null;
  added_manually: boolean;
  updated_at: string;
}

export interface WorktimeMonthRow {
  id: string;
  organization_id: string;
  month: string;
  paid_on: string | null;
  exported_at: string | null;
  exported_by: string | null;
  updated_at: string;
}

export type PayTermsKind = "hourly" | "monthly";

export interface EmployeePayTermsRow {
  id: string;
  organization_id: string;
  employee_id: string;
  valid_from: string;
  kind: PayTermsKind;
  amount_cents: number;
  created_by: string | null;
  created_at: string;
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string | null;
}

export interface WorktimeEmployeeSettingsRow {
  id: string;
  organization_id: string;
  employee_id: string;
  tracking: boolean;
  reason: string | null;
  updated_at: string;
}

/** Ставка минималки и граница минджоба — таблица платформы, без organization_id. */
export interface MinimumWageRateRow {
  id: string;
  valid_from: string;
  wage_cents: number;
  minijob_limit_cents: number;
  source: string;
  created_by: string | null;
  created_at: string;
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string | null;
}

export type TourPlanKind = "replacement" | "flex" | "intern";

/** Запись Tourenplanung (135): кого поставили на тур в день, или с кем едет стажёр. */
export interface TourPlanEntry {
  id: string;
  organization_id: string;
  plan_date: string;
  /** null только у kind = intern. */
  tour_id: string | null;
  employee_id: string;
  kind: TourPlanKind;
  with_employee_id: string | null;
  created_by: string | null;
  created_at: string;
  removed_by: string | null;
  removed_at: string | null;
}

export type CourierDayKind = "tour_help" | "own_depot" | "other_place" | "frei" | "note";

/**
 * День курьера FLEX (245): одно назначение на курьера в день плюс заметка.
 * Append-only: правка — отмена старой строки (`removed_at`) и новая.
 */
export interface CourierDayEntry {
  id: string;
  organization_id: string;
  /** Локация, в которой запись сделана: ставит триггер вставки, переезд сотрудника не меняет; null — её удалили. */
  origin_org_id: string | null;
  plan_date: string;
  employee_id: string;
  kind: CourierDayKind;
  /** Только у kind = tour_help; null, если тур удалён. */
  tour_id: string | null;
  /** Локация фирмы: у own_depot — своя на момент записи, у other_place — выбранная из списка. */
  place_org_id: string | null;
  /** Снимок подписи: номер тура, имя локации или вписанное название; у frei и note пусто. */
  label: string;
  note: string;
  created_by: string | null;
  created_at: string;
  removed_by: string | null;
  removed_at: string | null;
}

export interface Leave {
  id: string;
  organization_id: string;
  employee_id: string;
  leave_type: LeaveType;
  starts_on: string;
  ends_on: string;
  status: LeaveStatus;
  note: string;
  created_at: string;
  updated_at: string;
  created_by: string | null;
}

export type HealthStatus = "green" | "yellow" | "red";

export type ModuleKey =
  | "fleet"
  | "fuel"
  | "inspection"
  | "maintenance"
  // «Инвентарь» (223): реестр вещей фирмы и пересчёт (Inventur) — своё право.
  | "inventory"
  // «Рабочее время» (232): часы дней, ставки и брутто — своё право, отдельно от hr.
  | "worktime"
  | "claims"
  | "hr"
  | "scheduling"
  | "chat"
  | "reports"
  | "compliance"
  | "insurance"
  | "incidents"
  // Живая карта KEPgeo (179): право на просмотр карты, не на настройки интеграции.
  | "kepgeo"
  // Marktzugang (207): своё право, отдельно от compliance (инструктажи) —
  // налоговые справки компании не должны открываться бригадиру.
  | "marktzugang"
  // Разделы настроек (145) — см. комментарий у MODULE_KEYS.
  | "team"
  | "responsibilities"
  | "depots"
  | "telematics"
  | "onboarding"
  | "billing"
  | "org";

// Уровень доступа к модулю: ключа нет = «нет доступа».
export type ModuleLevel = "view" | "edit";

// Спец-ключ "admin" — область администрирования (аккаунты/права/настройки).
// Спец-ключ "ai" — доступ к ИИ; семантика ОБРАТНАЯ: ключа нет = доступ ЕСТЬ,
// "none" = владелец выключил (обратная совместимость с существующими членами).
// Спец-ключ "ai_usage" — видимость счётчика расхода ИИ ("view"); админ видит всегда.
export type ModuleAccess = Partial<Record<ModuleKey | "admin", ModuleLevel>> & {
  ai?: "none";
  ai_usage?: "view";
};

export type ResponsibilityCategory =
  | "fleet"
  | "inspection"
  | "maintenance"
  | "claims"
  | "hr"
  | "scheduling"
  | "fuel"
  | "compliance"
  // Полисы открывает отдельное право `insurance` — значит и ответственный за них
  // отдельный, иначе напоминание о Kündigungsfrist не видит никто (139).
  | "insurance"
  // Штрафы и ДТП ведёт отдельный человек, и право под них отдельное (162/163) —
  // значит и ответственный отдельный, иначе срок Anhörungsbogen не видит никто.
  | "incidents"
  // Marktzugang (207): своё право — значит и свой ответственный.
  | "marktzugang"
  // «Инвентарь» (223): своё право — значит и свой ответственный (значение enum в 223).
  | "inventory";

export const RESPONSIBILITY_CATEGORIES: ResponsibilityCategory[] = [
  "fleet",
  "inspection",
  "maintenance",
  "claims",
  "hr",
  "scheduling",
  "fuel",
  "insurance",
  "incidents",
  "compliance",
  "marktzugang",
  "inventory",
];

export const MODULE_KEYS: ModuleKey[] = [
  "fleet",
  "fuel",
  "inspection",
  "maintenance",
  "inventory",
  "worktime",
  "claims",
  "hr",
  "scheduling",
  "chat",
  "reports",
  "compliance",
  "insurance",
  "incidents",
  "kepgeo",
  "marktzugang",
  // Разделы настроек (145): раньше все они были закрыты одним «админом», и
  // кадровику ради чек-листа приёма приходилось давать полный админ вместе с
  // правами всех сотрудников и счётом. Решение владельца 14.09 — своё право на
  // каждый раздел; «админ» остаётся и по-прежнему может всё.
  "team",
  "responsibilities",
  "depots",
  "telematics",
  "onboarding",
  "billing",
  "org",
];

/** Полис страхования: фирмы, всего парка или одной машины (миграция 091). */
export interface InsurancePolicy {
  id: string;
  organization_id: string;
  scope: "company" | "fleet" | "vehicle";
  /** Заполнен тогда и только тогда, когда scope = 'vehicle'. */
  vehicle_id: string | null;
  kind: string;
  /** Свой текст при kind = 'other'. */
  kind_note: string | null;
  insurer: string;
  policy_number: string;
  /** Vermittler: в Германии почти всё идёт через посредника. */
  broker: string;
  broker_contact: string;
  starts_on: string | null;
  expires_on: string | null;
  /** Hauptfälligkeit — годовая дата продления. */
  main_due_on: string | null;
  /** Kündigungsfrist в месяцах. */
  notice_months: number | null;
  coverage_amount: number | null;
  /** Сколько требует заказчик по договору. */
  required_coverage: number | null;
  deductible: number | null;
  status: "active" | "cancelled" | "expired";
  note: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

/** Ступень взноса: продление добавляет строку, и виден рост цены за годы. */
export interface InsurancePremium {
  id: string;
  organization_id: string;
  policy_id: string;
  valid_from: string;
  amount: number;
  period: "month" | "quarter" | "half_year" | "year";
  note: string;
  created_by: string | null;
  created_at: string;
}

export interface InsuranceFile {
  id: string;
  organization_id: string;
  policy_id: string;
  file_path: string;
  title: string;
  created_by: string | null;
  created_at: string;
}

export type VacationWeek = "mon_fri" | "mon_sat";

export interface Organization {
  id: string;
  name: string;
  /** Перевозчик, которого обслуживает компания (свободный текст, пресеты в UI). */
  carrier: string | null;
  vehicle_limit: number;
  ai_monthly_limit: number;
  ai_token_limit: number;
  /** Публичное демо (212): гарды закрывают опасное, кроны и статистика пропускают. */
  is_demo: boolean;
  inspection_interval_months: number;
  timezone: string;
  /** Дни отпуска списываются: пн–пт или пн–сб (134). */
  vacation_week: VacationWeek;
  /** Земля локации (148); у депо null = земля компании. */
  federal_state: FederalState | null;
  damage_report_email: string | null;
  support_access_enabled: boolean;
  /** KEPgeo включён платформой для этой компании (180); у депо не используется. */
  kepgeo_enabled: boolean;
  /** Id комнаты фирмы в Telematic/KEPgeo (183); ставит только платформа. */
  kepgeo_room_id: number | null;
  support_consent_at: string | null;
  avv_accepted_at: string | null;
  avv_accepted_by: string | null;
  avv_accepted_ip: string | null;
  /** Головная организация (компания) для депо; null — сама компания (127). */
  parent_id: string | null;
  /** Имя основной локации у компании (133); у депо не используется. Пусто → «Основная». */
  location_name: string | null;
  /** Срок хранения чата компании в месяцах (202, по умолчанию 12); у депо не используется. */
  chat_retention_months?: number;
  /** Община площадки (210) — справка Gemeindesteueramt от каждой. */
  gemeinde?: string;
  site_street?: string;
  site_postal_code?: string;
  site_city?: string;
  /** Warenschaden (267): степень вины обязательна при доле водителя; читается от головной. */
  warenschaden_fault_required: boolean;
  /** Warenschaden (267): через сколько дней (7…365) ожидаемое требование закрывается «ohne Folgen». */
  warenschaden_expect_days: number;
  created_at: string;
}

/** Компания активной организации — то, что общее у всех её депо. */
export interface CompanyInfo {
  id: string;
  name: string;
  avv_accepted_at: string | null;
  support_access_enabled: boolean;
  /** Дни отпуска пн–пт / пн–сб (134): настройка компании, одна на все локации. */
  vacation_week: VacationWeek;
  /** Земля компании (148) — запасная для депо без своей. */
  federal_state: FederalState | null;
  /** Warenschaden (267): правила фирмы живут на головной (п. 7); необязательны для фикстур. */
  warenschaden_fault_required?: boolean;
  warenschaden_expect_days?: number;
}

// Земли Германии (148), ISO 3166-2:DE без префикса. Порядок — алфавит по немецкому названию.
export type FederalState =
  | "BW" | "BY" | "BE" | "BB" | "HB" | "HH" | "HE" | "MV"
  | "NI" | "NW" | "RP" | "SL" | "SN" | "ST" | "SH" | "TH";
export const FEDERAL_STATES: FederalState[] = [
  "BW", "BY", "BE", "BB", "HB", "HH", "HE", "MV", "NI", "NW", "RP", "SL", "SN", "ST", "SH", "TH",
];

export interface Profile {
  id: string;
  full_name: string;
  locale: string;
  theme: "system" | "light" | "dark";
  ui_style: "liquid" | "liquid_black";
  /** Версия заметки «Что нового», которую человек закрыл; пусто — не видел. */
  whats_new_seen: string;
  /**
   * Согласие на ИИ-функции (272): когда дал и когда отозвал. Отзыв дату согласия не
   * стирает; действует, если `ai_consent_at` есть, а `ai_consent_revoked_at` пуст
   * (`effectiveConsentAt` в src/lib/ai/consent.ts).
   */
  ai_consent_at: string | null;
  ai_consent_revoked_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface FuelEntry {
  id: string;
  organization_id: string;
  vehicle_id: string;
  period_month: string; // ISO date, normalized to first of month
  odometer: number;
  liters: number;
  recorded_by: string;
  recorded_at: string;
  comment: string;
  updated_at: string;
}

// Этап и вид ремонта объявлены один раз — в чистой логике этапов; здесь только ссылка.
import type { RepairKind, RepairStage } from "@/lib/workshop/repair-stage";
export type { RepairKind, RepairStage };
/** Причина ремонта (263): «Ремонт», «Обслуживание», «Износ», «Авария». Список и подписи — `@/lib/workshop/repair-cause`. */
export type RepairCause = "breakdown" | "maintenance" | "wear" | "accident";
export type RepairPartSource = "stock" | "one_off";

/** Ремонт (247). Клиент только читает: пишут функции базы repair_* (248). */
export interface Repair {
  id: string;
  /** Организация машины; переезжает вместе с ней. */
  organization_id: string;
  /** Головная организация фирмы; ставит триггер repairs_company_sync. */
  company_id: string;
  vehicle_id: string;
  occurred_on: string;
  kind: RepairKind;
  cause: RepairCause;
  status: RepairStage;
  description: string;
  is_external: boolean;
  service_name: string;
  under_warranty: boolean;
  labor_cost: number;
  invoice_number: string;
  odometer: number | null;
  comment: string;
  work_warranty_until: string | null;
  started_at: string | null;
  finished_at: string | null;
  finished_odometer: number | null;
  cancelled_at: string | null;
  cancel_reason: string;
  /** Статус машины до ремонта: к нему она возвращается после закрытия последнего открытого. */
  vehicle_status_before: VehicleStatus | null;
  /** Точка пробега, записанная ремонтом (source = "repair"). */
  odometer_entry_id: string | null;
  /** «Пол» пробега машины до точки создания (248); null — точку ремонт не писал. */
  odometer_before: number | null;
  /** Точка пробега завершения (итоговый пробег выше текущего); шаг назад её аннулирует (248). */
  finished_odometer_entry_id: string | null;
  /** «Пол» пробега машины до точки завершения (248). */
  finished_odometer_before: number | null;
  /** vehicles.last_service_odometer до «Общего ТО» этого ремонта; null — счётчик не трогали. */
  counter_before: number | null;
  /** Итоговый пробег прошлого завершения (248): подсказка форме повторного завершения после шага назад. */
  last_finished_odometer: number | null;
  /** Акт выдачи, закрывший ремонт (292); стирается, когда ремонт уходит из done. */
  closed_by_handover_id: string | null;
  /** Этап до закрытия актом (292) — для отката акта. */
  handover_closed_from: RepairStage | null;
  /** Дата ремонта до закрытия актом (292) — для отката акта. */
  handover_closed_occurred_on: string | null;
  recorded_by: string;
  recorded_at: string;
  updated_at: string;
}

/** Запчасть ремонта (247). Строка не удаляется: «убрать» ставит removed_at. */
export interface RepairPart {
  id: string;
  organization_id: string;
  company_id: string;
  repair_id: string;
  source: RepairPartSource;
  /** Позиция склада; обязательна при source = "stock". */
  item_id: string | null;
  name: string;
  part_number: string;
  supplier: string;
  quantity: number;
  unit: WorkshopItemUnit;
  unit_price: number;
  /** false — цену при списании не знали; дописывается один раз. */
  price_known: boolean;
  /** Сумма строки (279): точная по партиям у запчасти со склада, quantity × unit_price иначе. */
  line_total: number;
  /** Цена дописана человеком (279): покрытие, правка и удаление партии её не трогают. */
  price_manual: boolean;
  created_by: string;
  created_at: string;
  removed_at: string | null;
  removed_by: string | null;
}

/** Журнал этапов ремонта (247), только дописывается. */
export interface RepairStageEvent {
  id: string;
  company_id: string;
  vehicle_id: string;
  /** null — ремонт удалён (строка журнала остаётся при машине). */
  repair_id: string | null;
  from_stage: RepairStage | null;
  to_stage: RepairStage | "deleted";
  reason: string;
  actor_id: string;
  created_at: string;
}

/** Пункт регламента, закрытый ремонтом (247; вместо repairs.service_item_id + service_point_before). */
export interface RepairServiceReset {
  id: string;
  company_id: string;
  repair_id: string;
  item_id: string;
  vehicle_id: string;
  /** Снимок точки отсчёта до сдвига; existed = false — точки не было. */
  point_before: ServicePointSnapshot;
  applied_at: string;
  reverted_at: string | null;
}

export type WorkshopItemCategory =
  | "tires"
  | "brakes"
  | "fluids"
  | "filters"
  | "chassis"
  | "engine"
  | "electrical"
  | "other"
  /** Снята (263): позиции перенесены в «Прочее»; значение осталось в enum базы, интерфейс его не предлагает. */
  | "consumables";
/** Категории склада, которые предлагает интерфейс, в порядке экрана (263; без снятой «Расходники»). */
export const WORKSHOP_ITEM_CATEGORIES: WorkshopItemCategory[] = [
  "tires",
  "brakes",
  "fluids",
  "filters",
  "chassis",
  "engine",
  "electrical",
  "other",
];
export type WorkshopItemUnit = "pcs" | "set" | "liter";
export const WORKSHOP_ITEM_UNITS: WorkshopItemUnit[] = ["pcs", "set", "liter"];
export type WorkshopMovementKind = "in" | "out";
export type WorkshopEquipmentStatus = "active" | "retired";
export type WorkshopCheckResult = "passed" | "issues";

/**
 * Совместимость позиции склада: модель из парка фирмы; пустой список = подходит всем.
 * `make_key` / `model_key` — нормализованные марка и модель для сверки с машиной,
 * годы необязательны (246).
 */
export interface CompatibleModel {
  make: string;
  model: string;
  make_key: string;
  model_key: string;
  year_from?: number;
  year_to?: number;
}

export interface WorkshopItem {
  id: string;
  /** Фирма-владелец: головная организация (246). */
  company_id: string;
  name: string;
  category: WorkshopItemCategory;
  part_number: string;
  unit: WorkshopItemUnit;
  min_quantity: number;
  compatible_models: CompatibleModel[];
  note: string;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface WorkshopMovement {
  id: string;
  /** Фирма-владелец: головная организация (246). */
  company_id: string;
  item_id: string;
  kind: WorkshopMovementKind;
  quantity: number;
  unit_price: number | null;
  /** Запчасть ремонта, по которой прошло движение; null — приход или расход без записи о работе. */
  repair_part_id: string | null;
  /** Причина расхода без записи о работе — обязательна при `out` без `repair_part_id`. */
  reason: string;
  note: string;
  occurred_on: string;
  recorded_by: string;
  created_at: string;
  /** Поставщик закупки (252), свободный текст; только у прихода без ремонта. */
  supplier: string;
  /** Приход — не закупка (252): начальный остаток, корректировка. В закупки и динамику цен не входит. */
  is_adjustment: boolean;
  /** Сторно (252): это списание отменяет ошибочный приход с таким id. */
  reverses_id: string | null;
  /** Правка закупки (279): эта строка заменяет приход с таким id (у него есть сторно `replaced`). */
  replaces_id: string | null;
  /** Приход проведён из загруженного счёта (282): ссылка на файл счёта; у ручных приходов null. */
  invoice_file_id: string | null;
}

/** Разбор склада по партиям (279): из какой партии сколько ушло движением. Append-only, пишет только база. */
export interface WorkshopLotTake {
  id: string;
  company_id: string;
  item_id: string;
  /** Партия — приход без ремонта. */
  lot_id: string;
  /** Расход или сторно (take) либо возврат из ремонта (return). */
  movement_id: string;
  quantity: number;
  direction: "take" | "return";
  created_at: string;
}

export interface WorkshopEquipment {
  id: string;
  /** Фирма-владелец: головная организация (246). */
  company_id: string;
  name: string;
  description: string;
  purchased_on: string | null;
  purchase_cost: number | null;
  supplier: string;
  serial_number: string;
  warranty_until: string | null;
  uvv_interval_months: number | null;
  status: WorkshopEquipmentStatus;
  created_at: string;
  updated_at: string;
}

export interface WorkshopEquipmentCheck {
  id: string;
  /** Фирма-владелец: головная организация (246). */
  company_id: string;
  equipment_id: string;
  checked_on: string;
  result: WorkshopCheckResult;
  note: string;
  recorded_by: string;
  created_at: string;
  /** Строка-отмена (255): id ошибочной проверки. Читать журнал — только через `liveChecks`. */
  voids_id: string | null;
}

/** Документ покупки оборудования (256): журнал только дописывается. */
export interface WorkshopEquipmentFile {
  id: string;
  /** Фирма-владелец: головная организация (246). */
  company_id: string;
  equipment_id: string;
  /** Путь в бакете documents. */
  file_path: string;
  file_name: string;
  recorded_by: string;
  created_at: string;
}

export type FuelCardStatus = "active" | "blocked" | "lost" | "archived";
export const FUEL_CARD_STATUSES: FuelCardStatus[] = ["active", "blocked", "lost", "archived"];
export type FuelCardHandoverAction = "issued" | "returned";

/** Топливо карты (124): для electric лимит и норма — в кВт·ч. */
export type FuelCardFuelType = "diesel" | "petrol" | "electric" | "adblue";

export interface FuelCard {
  id: string;
  organization_id: string;
  provider: string;
  card_number: string;
  fuel_type: FuelCardFuelType;
  /** Метка «KURIER N»; уникальна среди неархивных карт (151). */
  label: string;
  valid_until: string | null;
  status: FuelCardStatus;
  /** Норма расхода по карте, л/100 км. */
  consumption_norm: number | null;
  /** Месячный лимит, литры; расход считается за текущий календарный месяц. */
  monthly_limit_liters: number | null;
  /** Текущий держатель-водитель; null — карта на базе. */
  current_holder_id: string | null;
  note: string;
  created_at: string;
  updated_at: string;
}

/** Продукт заправки (151): один и тот же список для цен, транзакций и норм. */
export type FuelProduct = "diesel" | "petrol" | "electric" | "adblue" | "other";

/** Причина, по которой заправка ещё не привязана к машине (151). */
export type FuelTransactionResolution = "resolved" | "no_card" | "no_holder" | "no_vehicle" | "override";

/** Станция из выписки провайдера (151): распознаётся по name_raw, дополняется вручную. */
export interface FuelStation {
  id: string;
  organization_id: string;
  provider: string;
  /** Как в выписке, например «Sprint Tankstelle (AP) - Chausseestr. 1, 15745 Wildau». */
  name_raw: string;
  short_name: string;
  address: string;
  postal_code: string;
  city: string;
  is_partner: boolean;
  /** Дубль (231): станция, в которую слита эта; name_raw — псевдоним для следующих загрузок. Без цепочек. */
  merged_into: string | null;
  created_at: string;
  updated_at: string;
}

/** Вид загруженного документа (168): выписка xlsx или счёт PDF. */
export type StatementSourceKind = "umsatzliste_xlsx" | "invoice_pdf";

/** Загруженная выписка провайдера (151): источник строк fuel_transactions. */
export interface FuelStatement {
  id: string;
  organization_id: string;
  provider: string;
  file_name: string;
  file_sha256: string;
  /** Бакет imports; null после чистки через 90 дней. Расширение — по source_kind (168). */
  archive_path: string | null;
  period_from: string;
  period_to: string;
  rows_total: number;
  rows_new: number;
  rows_known: number;
  uploaded_by: string;
  uploaded_at: string;
  /** 168: из какого документа строки. По умолчанию выписка. */
  source_kind: StatementSourceKind;
  /** Номер счёта; у выписки пусто. Уникален в организации там, где он есть (168). */
  invoice_no: string;
  invoice_date: string | null;
  /** Дата первой/последней строки ДОКУМЕНТА (справочно): ось модуля — половины месяца. */
  doc_period_from: string | null;
  doc_period_to: string | null;
}

/** Заправка как событие из выписки (151), с производной привязкой к машине и цене. */
export interface FuelTransaction {
  id: string;
  organization_id: string;
  statement_id: string;
  provider: string;
  card_number_raw: string;
  card_label_raw: string;
  /** «2026-08-20T17:16» как в файле, в поясе организации. */
  occurred_local: string;
  occurred_at: string;
  liters: number;
  product: FuelProduct;
  product_raw: string;
  /** Betrag gem. Säulenpreis из выписки; в счёте цены на колонке нет вовсе — null (168). */
  pump_amount_gross: number | null;
  station_id: string;
  tx_key: string;
  card_id: string | null;
  employee_id: string | null;
  vehicle_id: string | null;
  resolution: FuelTransactionResolution;
  resolved_at: string | null;
  /** Ручная привязка к машине (решение 10). */
  vehicle_override_id: string | null;
  override_note: string;
  override_by: string | null;
  override_at: string | null;
  price_id: string | null;
  net_price: number | null;
  net_amount: number | null;
  /** Аннулирование построчно (решение 15): снять нельзя. */
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string;
  created_at: string;
  /**
   * 168: счёт, подтвердивший строку. statement_id при этом НЕ меняется — счёт не
   * перевешивает строку выписки, а только дописывает ей денежные колонки документа.
   * Все пять doc_* пишутся один раз (write-once), обнуляет их только откат счёта.
   */
  doc_statement_id: string | null;
  doc_net_price: number | null;
  doc_net_amount: number | null;
  doc_gross_amount: number | null;
  doc_vat_rate: number | null;
}

/** Договорная цена по периоду счёта (151): базовая или для конкретной станции. */
export interface FuelPrice {
  id: string;
  organization_id: string;
  provider: string;
  product: FuelProduct;
  valid_from: string;
  valid_to: string;
  /** null — базовая цена, не для конкретной станции. */
  station_id: string | null;
  net_price: number;
  note: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

/** Итог счёта провайдера за период, для сверки (151). */
export interface FuelInvoice {
  id: string;
  organization_id: string;
  provider: string;
  period_from: string;
  period_to: string;
  invoice_no: string;
  net_total: number;
  gross_total: number | null;
  note: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  /** 168: счёт, из которого итог разобран. null — итог заведён руками. */
  statement_id: string | null;
  source: "manual" | "invoice_pdf";
  /** Сборы счёта (Servicegebühr и прочее) отдельно от топлива (168). */
  fee_total: number;
  /** Литры по продукту из итогов счёта: ключи — FuelProduct (168). */
  liters_by_product: Record<string, number>;
}

/** Важность находки аудита (158): hard — разбирать обязательно, info — «ещё не настроено». */
export type FuelAuditSeverity = "hard" | "soft" | "info";

/** К чему привязана находка аудита (158): к строке выписки, к машине за период, к карте за период. */
export type FuelAuditSubjectKind = "transaction" | "vehicle_period" | "card_period";

/**
 * Решение по находке (158; аудит по месяцам, § 3.6): `ok` — в порядке, `wrong_vehicle` — не та
 * машина, `violation` — нарушение; любое возвращается в `open`. `checked` и `explained` —
 * старые значения: код читает их как `ok` и больше не пишет, из базы они уходят следующим релизом.
 */
export type FuelAuditFindingStatus = "open" | "ok" | "wrong_vehicle" | "violation" | "checked" | "explained";

/**
 * Находка аудита топлива (158). Живёт по натуральному ключу dedupe_key, а не по id:
 * перезагруженная выписка даёт строкам новые id, а отметка «уже смотрели» переживает
 * пересчёт. Находки не удаляются — переставшая срабатывать получает resolved_gone.
 * Пересчёт (служебный ключ) пишет details, severity, last_seen_at, resolved_gone;
 * сессия человека — только status, note, status_by, status_at (страж БД).
 */
export interface FuelAuditFinding {
  id: string;
  organization_id: string;
  /** Код правила (A1…, P, N) — только в данных; человеку показывается название из словаря. */
  rule: string;
  severity: FuelAuditSeverity;
  subject_kind: FuelAuditSubjectKind;
  transaction_id: string | null;
  vehicle_id: string | null;
  card_id: string | null;
  period_from: string | null;
  period_to: string | null;
  /** Числа для текста на экране: литры, бак, часы, расход, границы интервала. */
  details: Record<string, string | number>;
  /** Правило + натуральный ключ объекта, например «A1:tx:<tx_key>» или «N:veh:<id>:2026-09-H2». */
  dedupe_key: string;
  status: FuelAuditFindingStatus;
  note: string;
  status_by: string | null;
  status_at: string | null;
  first_seen_at: string;
  last_seen_at: string;
  /** Правило больше не срабатывает: находка остаётся с пометкой, а не стирается. */
  resolved_gone: boolean;
  /**
   * Снимок `details` на момент решения: ведёт страж БД (решение — копия, возврат в open —
   * null), человек не пишет. null и у решений, вынесенных до появления колонки.
   */
  decided_details: Record<string, string | number> | null;
}

/** Событие журнала месяца аудита топлива (§ 3.3 спека аудита по месяцам). */
export type FuelAuditMonthEventKind =
  | "closed"
  | "reopened"
  | "vehicle_excluded"
  | "vehicle_included"
  | "half_accepted"
  | "half_unaccepted";

/**
 * Журнал месяца аудита топлива: только добавление, лежит в головной организации. Статус
 * месяца и действующие пометки вычисляются по последним событиям, в базе их нет.
 */
export interface FuelAuditMonthEvent {
  id: string;
  organization_id: string;
  /** Первое число месяца: «2026-09-01». */
  month: string;
  kind: FuelAuditMonthEventKind;
  /** Половина счёта — только у `half_*`. */
  half: 1 | 2 | null;
  /** Только у `vehicle_*`. Внешнего ключа нет: машину могут удалить, номер — в `details.plate`. */
  vehicle_id: string | null;
  /** Код причины системного события; у человека — `manual` или `verdict_returned`. */
  reason_code: string;
  /** Текст человека; у системных событий пуст — причина собирается на экране из кода и `details`. */
  reason: string;
  /**
   * Числа и подписи события. У любого события, записанного человеком, — `actor_name?: string`:
   * имя автора на момент записи (переживает уход из команды и удаление аккаунта). Ключ ставит
   * БАЗА по `actor_id` (триггер 250), приложение его не пишет; у системных событий его нет. Остальные
   * ключи — по виду: `plate` (vehicle_*), `net_diff` либо `no_invoice` (half_accepted),
   * `excluded` / `no_consumption` / `accepted_halves` (closed), числа причины (reopened).
   */
  details: Record<string, unknown>;
  /** null — событие записала система (или аккаунт автора удалён: тогда `reason_code` ручной). */
  actor_id: string | null;
  created_at: string;
}

/**
 * Пороги правил аудита на организацию (158, решения 20 и 38). Строки может не быть:
 * у фирмы без заправок она появляется при первом сохранении, и до тех пор действуют
 * умолчания кода, совпадающие с умолчаниями схемы. Фирмам, у которых заправки уже были,
 * строку создала миграция аудита по месяцам (с началом аудита и умолчаниями схемы).
 */
export interface FuelAuditSettings {
  id: string;
  organization_id: string;
  a1_hours: number;
  a2_tank_percent: number;
  a3_min_liters: number;
  /** «05:00» — начало рабочего окна суток. */
  a6_from: string;
  a6_to: string;
  /** Рабочие дни по ISO (1 — понедельник); умолчание — пн–сб. */
  work_days: number[];
  plausible_min: number;
  plausible_max: number;
  norm_tolerance_percent: number;
  p_min_days: number;
  p_min_km: number;
  km_tolerance_percent: number;
  group_min_size: number;
  rule_weights: { hard: number; soft: number; info: number };
  /** Первое число месяца, с которого ведётся аудит; null — берётся месяц первой заправки. */
  audit_start_month: string | null;
  /** Сверяем ли счета Hoyer: false убирает шаг «Счета» из месяца. */
  reconcile_invoices: boolean;
  /** Когда в последний раз меняли пороги правил (не любое сохранение формы); null — не меняли. */
  thresholds_changed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface FuelCardHandover {
  id: string;
  organization_id: string;
  card_id: string;
  action: FuelCardHandoverAction;
  employee_id: string | null;
  occurred_on: string;
  signature_path: string | null;
  /** Подпись стороны фирмы (181): null у записей до 181 и у системных. */
  company_signature_path: string | null;
  company_signer_name: string | null;
  note: string;
  /** Кто записал. Пусто ТОЛЬКО у строк `source = "system"` (161). */
  recorded_by: string | null;
  /** Человек оформил или программа — ночное освобождение по дате увольнения (161). */
  source: "human" | "system";
  created_at: string;
  /** Замена карты: две строки одной операции (124). */
  operation_id: string | null;
  /** Запись отменена как ошибочная (198): остаётся в журнале, держателя не определяет. */
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string | null;
}

/** Перенос карты в другую локацию компании (198); имена локаций — снимком текста. */
export interface FuelCardMove {
  id: string;
  organization_id: string;
  card_id: string;
  from_org_id: string | null;
  to_org_id: string | null;
  /** Пусто — основная локация без своего имени («Основная»). */
  from_name: string;
  to_name: string;
  /** Метка, снятая из-за занятости в целевой локации; пусто — не снимали. */
  label_before: string;
  /** Метка, возвращённая при переносе обратно (198, QA 28.09 U4); пусто — не возвращали. */
  label_restored?: string;
  /** null — учётную запись переносившего удалили (198: on delete set null). */
  moved_by: string | null;
  created_at: string;
}

// ── Digitaler Fahrzeugschein (283) ──────────────────────────────────────────

/** Состояние цифрового оригинала машины в i-Kfz-App (283). Строки нет — оригинала нет. */
export type DfzState = "none" | "qr_issued" | "active" | "invalid";
export const DFZ_STATES: DfzState[] = ["none", "qr_issued", "active", "invalid"];

/** Событие журнала DFZ (283): оригинал или копия у сотрудника (`copy_*`). */
export type DfzEventKind =
  | "qr_issued"
  | "qr_discarded"
  | "activated"
  | "invalidated"
  | "holder_phone_changed"
  | "copy_issued"
  | "copy_confirmed"
  | "copy_revoked"
  | "copy_waived";
export const DFZ_EVENT_KINDS: DfzEventKind[] = [
  "qr_issued",
  "qr_discarded",
  "activated",
  "invalidated",
  "holder_phone_changed",
  "copy_issued",
  "copy_confirmed",
  "copy_revoked",
  "copy_waived",
];

/** Состояние DFZ машины (283) — производное от журнала, пересчитывается при отмене. */
export interface VehicleDfz {
  vehicle_id: string;
  organization_id: string;
  state: DfzState;
  /** Когда получен QR-код (живёт 10 дней). */
  qr_issued_on: string | null;
  activated_on: string | null;
  invalidated_on: string | null;
  /** На каком телефоне оригинал: «офисный телефон, Диспетчер». */
  holder_note: string;
  note: string;
  updated_at: string;
  /** null — учётную запись удалили (on delete set null). */
  updated_by: string | null;
}

/** Журнал DFZ (283), append-only: ошибка — voided_*, не удаление. */
export interface VehicleDfzEvent {
  id: string;
  organization_id: string;
  vehicle_id: string;
  kind: DfzEventKind;
  /** Держатель копии — обязателен для `copy_*`. */
  employee_id: string | null;
  occurred_on: string;
  /** Ссылка ушла через кнопку WhatsApp (только false → true, dfz_mark_link_sent). */
  link_sent: boolean;
  /** Только `copy_issued`: подмена до (срок напоминания, не копии). */
  relief_until: string | null;
  /** Событие из акта передачи. */
  handover_id: string | null;
  /** Системный ребёнок (`copy_revoked` при invalidated / holder_phone_changed) → родитель. */
  parent_event_id: string | null;
  note: string;
  source: "human" | "system";
  /** null — учётную запись удалили (on delete set null). */
  recorded_by: string | null;
  created_at: string;
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string | null;
}

export interface FuelCardPinAccess {
  id: string;
  organization_id: string;
  card_id: string;
  user_id: string;
  occurred_at: string;
}

export type ComplaintType = "damage" | "loss" | "delay" | "other";
export type ComplaintClientStatus = "open" | "submitted" | "accepted" | "rejected";
export type ComplaintInternalStatus = "open" | "in_progress" | "resolved";

/** Тип KEPwise (257). Старый `type` — его образ, синхронизирует триггер в БД. */
export type ComplaintKind =
  | "information"
  | "not_received"
  | "wrong_delivery"
  | "ase_place"
  | "parcelshop"
  | "not_delivered"
  | "redirect_ignored"
  | "pickup"
  | "damage"
  | "other";
/** Статус (257). Старые `client_status` / `internal_status` синхронизирует триггер в БД. */
export type ComplaintStatus = "open" | "waiting_client" | "resolved" | "lost" | "no_consequence" | "archived";
/** Итог закрытия. */
export type ComplaintResolution = "signature" | "lost" | "answered";
/** Откуда взят водитель жалобы. */
export type ComplaintDriverSource =
  | "client_name"
  | "plan"
  | "flex_help"
  | "regular_logged"
  | "regular_current"
  | "manual";
/** Ermahnung / Befragung / «Geodaten stimmen überein» с бумаги заказчика. */
export type ClientFlags = { warning?: boolean; interview?: boolean; geo_match?: boolean };

/** Строка таблицы событий задачи с Task Report (снимок бумаги). */
export interface ComplaintTaskEvent {
  at?: string;
  location?: string;
  event_no?: string;
  code?: string;
  cause?: string;
  info?: string;
  type?: string;
}

/** Строка Pakethistorie (снимок бумаги). */
export interface ComplaintParcelEvent {
  at?: string;
  location?: string;
  event_no?: string;
  event?: string;
  cause?: string;
  info?: string;
}

export interface Complaint {
  id: string;
  organization_id: string;
  parcel_number: string;
  /** Номер посылки без пробелов: 12 цифр → первые 11 (generated). */
  parcel_base: string;
  driver_id: string | null;
  /** «Дата поступления» (колонку не переименовываем). */
  occurred_on: string;
  /** @deprecated образ `kind`, пишет триггер; снос — отдельной миграцией. */
  type: ComplaintType;
  kind: ComplaintKind;
  description: string;
  /** @deprecated образ `status`, пишет триггер. */
  client_status: ComplaintClientStatus;
  /** @deprecated образ `status`, пишет триггер. */
  internal_status: ComplaintInternalStatus;
  status: ComplaintStatus;
  resolution: ComplaintResolution | null;
  closed_at: string | null;
  /** Срок ответа; null — срока нет (Information и старые записи). */
  due_at: string | null;
  /** Срок взят из Fälligkeits-Datum и при правке не пересчитывается. */
  due_from_document: boolean;
  /** Старая незакрытая запись до 257 — «старая, без срока». */
  due_legacy: boolean;
  /** Тур, к которому относится рекламация (Vision предзаполняет по Tour-Nr). */
  tour_id: string | null;
  /** Снимок Tour-Nr. с бумаги; по нему определяется водитель. */
  client_tour_no: string;
  /** Fahrzeug-Nr. с бумаги — тоже номер тура заказчика. */
  client_vehicle_no: string;
  delivered_at: string | null;
  delivered_info: string;
  delivery_address: string;
  carrier: string;
  carrier_category: string;
  carrier_reason: string;
  client_task_no: string | null;
  /** upper(без пробелов) от client_task_no; unique в организации (generated). */
  client_task_key: string | null;
  client_task_status: string;
  client_driver_name: string;
  client_flags: ClientFlags;
  info_raw: string;
  handwritten_note: string;
  task_events: ComplaintTaskEvent[];
  parcel_events: ComplaintParcelEvent[];
  driver_source: ComplaintDriverSource | null;
  /** Даты доставки не было — водитель найден по дате поступления, «проверить». */
  driver_by_received_date: boolean;
  value: number;
  comment: string;
  /** Ключи фото бумаг-первоисточников в бакете documents ([] — внесена вручную). */
  source_photo_paths: string[];
  recorded_by: string;
  recorded_at: string;
  updated_at: string;
}

/** Дополнительная посылка жалобы (основная — `complaints.parcel_number`). */
export interface ComplaintParcel {
  id: string;
  organization_id: string;
  complaint_id: string;
  parcel_number: string;
  parcel_base: string;
  created_at: string;
}

/** Комментарий ленты жалобы: append-only, ошибочный отменяется (removed_at). */
export interface ComplaintComment {
  id: string;
  organization_id: string;
  complaint_id: string;
  author_id: string | null;
  /** У отменённого — пустой. */
  body: string;
  /** Ключи в бакете documents под `<org>/complaints/`; у отменённого — []. */
  file_paths: string[];
  created_at: string;
  removed_at: string | null;
  removed_by: string | null;
}

// ─── Warenschaden / UHB (267): требования заказчика по потерянным и повреждённым посылкам ───

/** expected — бумаги ещё нет (рождено итогом жалобы «потеряна»); остальные — после UHB. */
export type WarenschadenStatus = "expected" | "open" | "found" | "lost" | "rejected" | "no_consequence";
/** Крестик на бумаге: Verlust / Beschädigung. */
export type WarenschadenKind = "lost" | "damaged";
export type WarenschadenDriverSource = "complaint" | "plan" | "manual";
/** Степень вины водителя при его доле (light / medium / gross / intent). */
export type WarenschadenFault = "light" | "medium" | "gross" | "intent";
/** Метка бумаги заказчика в `source_file_kinds`. */
export type WarenschadenFileKind = "uhb" | "paketdaten" | "task_report" | "invoice" | "rve" | "other";

export interface WarenschadenClaim {
  id: string;
  organization_id: string;
  /** Связанная жалоба; удалили жалобу — ссылка пустеет, требование остаётся. */
  complaint_id: string | null;
  parcel_number: string;
  /** Номер посылки без пробелов: 12 цифр → первые 11 (generated). */
  parcel_base: string;
  status: WarenschadenStatus;
  status_changed_at: string;
  /** Дата поступления бумаги; у `expected` — null. */
  received_on: string | null;
  /** Конец срока поиска (received_on + 3 р. д.) в поясе фирмы; у `expected` — null. */
  search_due_at: string | null;
  closed_at: string | null;
  closing_note: string;
  kind: WarenschadenKind | null;
  /** Forderung; у `expected` — null. */
  amount_eur: number | null;
  /** Forderung и «Euro …» на бумаге разошлись — «проверить». */
  amount_mismatch: boolean;
  client_claim_no: string | null;
  /** upper(без пробелов) от client_claim_no, пустой → null; unique в организации (generated). */
  client_claim_key: string | null;
  letter_date: string | null;
  apl_date: string | null;
  weight_kg: number | null;
  delivery_address: string;
  invoice_note: string;
  addressee: string;
  creditor_no: string;
  depot_code: string;
  /** Снимок номера тура: из жалобы или вручную. */
  client_tour_no: string;
  driver_id: string | null;
  driver_source: WarenschadenDriverSource | null;
  /** Жалобы по посылке не было (красное). */
  no_prior_complaint: boolean;
  /** Жалоба закрыта «подпись получена» (жёлтое, «оспорить»). */
  prior_signature: boolean;
  /** Бумаги заказчика под `<org>/warenschaden/`. */
  source_file_paths: string[];
  /** Путь → метка бумаги. */
  source_file_kinds: Record<string, WarenschadenFileKind>;
  /** Подпись клиента для `found`. */
  proof_file_paths: string[];
  /** Кто погасил — только при `lost`; сумма долей = amount_eur (держит action). */
  company_eur: number | null;
  driver_eur: number | null;
  fault_level: WarenschadenFault | null;
  split_comment: string;
  split_file_paths: string[];
  split_decided_by: string | null;
  split_decided_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

/** Дополнительная посылка требования (основная — `warenschaden_claims.parcel_number`). */
export interface WarenschadenParcel {
  id: string;
  organization_id: string;
  claim_id: string;
  parcel_number: string;
  parcel_base: string;
  created_at: string;
}

/** Комментарий ленты требования: append-only, ошибочный отменяется (removed_at). */
export interface WarenschadenComment {
  id: string;
  organization_id: string;
  claim_id: string;
  author_id: string | null;
  /** У отменённого — пустой. */
  body: string;
  /** Ключи в бакете documents под `<org>/warenschaden/`; у отменённого — []. */
  file_paths: string[];
  created_at: string;
  removed_at: string | null;
  removed_by: string | null;
}

/** «Оплачено фирмой за месяц»: одна строка на организацию и месяц. Итоги не хранятся. */
export interface WarenschadenMonth {
  id: string;
  organization_id: string;
  /** Первое число месяца, YYYY-MM-01. */
  month: string;
  company_paid_eur: number;
  paid_on: string | null;
  note: string;
  file_paths: string[];
  entered_by: string | null;
  entered_at: string;
  updated_at: string;
}

export interface OrganizationMember {
  id: string;
  organization_id: string;
  user_id: string;
  is_owner: boolean;
  module_access: ModuleAccess;
  /** Модель ИИ аккаунта: уровень («sonnet») или версия («claude-opus-4-7»);
   *  null = дефолт. Белый список — src/lib/assistant/model.ts. */
  ai_model: string | null;
  is_active: boolean;
  created_at: string;
}

export type VehicleDocumentType =
  | "registration"
  | "accounting_control"
  | "insurance"
  | "tuv_hu"
  | "leasing"
  | "other"
  | "warranty"
  | "maintenance_package";

export const VEHICLE_DOCUMENT_TYPES: VehicleDocumentType[] = [
  "registration",
  "accounting_control",
  "insurance",
  "tuv_hu",
  "leasing",
  "other",
  "warranty",
  "maintenance_package",
];

/**
 * Вид Kfz-полиса в КОРОТКОЙ записи — так его пишут в колонке файла импорта.
 * В реестре страховок у видов полные имена с приставкой `kfz_` (см.
 * `src/lib/insurance/kinds.ts`): туда же попадают виды, к машинам отношения
 * не имеющие, и без приставки они бы перемешались.
 */
export type InsuranceKind = "haftpflicht" | "teilkasko" | "vollkasko";
export const INSURANCE_KINDS: InsuranceKind[] = ["haftpflicht", "teilkasko", "vollkasko"];

export type PremiumPeriod = "month" | "year";

export interface VehicleDocument {
  id: string;
  organization_id: string;
  vehicle_id: string;
  doc_type: VehicleDocumentType;
  provider: string | null;
  number: string | null;
  issued_on: string | null;
  expires_on: string | null;
  file_path: string | null;
  retention_until: string | null;
  created_at: string;
  updated_at: string;
}

// История закреплений водителя за машиной (vehicle_assignments). released_at null —
// закрепление открыто. start_known = false — строка заведена миграцией 150 без
// реального начала: assigned_at тогда момент миграции, досье так и подписывает.
export interface VehicleAssignment {
  id: string;
  organization_id: string;
  vehicle_id: string;
  employee_id: string;
  assigned_at: string;
  released_at: string | null;
  assigned_by: string;
  comment: string;
  start_known: boolean;
  end_known: boolean;
}

export type VehicleTaskStatus = "open" | "done";
export type VehicleTaskType =
  | "tires"
  | "prepare_sale"
  | "cleaning"
  | "inspection_prep"
  | "document"
  | "other";

export const VEHICLE_TASK_TYPES: VehicleTaskType[] = [
  "tires",
  "prepare_sale",
  "cleaning",
  "inspection_prep",
  "document",
  "other",
];

export interface VehicleTask {
  id: string;
  organization_id: string;
  vehicle_id: string;
  title: string;
  description: string;
  task_type: VehicleTaskType;
  status: VehicleTaskStatus;
  assigned_to: string | null;
  /** Второй исполнитель (271): равен первому, необязателен. */
  co_assigned_to: string | null;
  due_date: string | null;
  created_by: string | null;
  done_at: string | null;
  done_by: string | null;
  created_at: string;
  updated_at: string;
}

// Обход авто (осмотр раз в 2 месяца).
export type InspectionEquipmentKey =
  | "driver_folder"
  | "cargo_net"
  | "warning_triangle"
  | "first_aid_kit"
  | "hand_truck"
  | "fire_extinguisher"
  | "safety_shoes"
  | "safety_vest";

// Огнетушитель — последним (29.09): у него своя строка со сроком проверки, и в
// нижнем ряду она не разрывает сетку галочек.
export const INSPECTION_EQUIPMENT: InspectionEquipmentKey[] = [
  "driver_folder",
  "cargo_net",
  "warning_triangle",
  "first_aid_kit",
  "hand_truck",
  "safety_shoes",
  "safety_vest",
  "fire_extinguisher",
];

export interface VehicleInspection {
  id: string;
  organization_id: string;
  vehicle_id: string;
  inspected_on: string;
  odometer: number | null;
  condition: number | null;
  equipment: Partial<Record<InspectionEquipmentKey, boolean>>;
  notes: string;
  inspected_by: string | null;
  created_at: string;
  /**
   * Огнетушитель: «Nächste Prüfung» с наклейки, последний день месяца (211). Текущий
   * срок машины — по последнему живому обходу, правило в `lib/inspection/extinguisher.ts`.
   */
  fire_extinguisher_due: string | null;
  /** Аннулирование по ошибке (191): строка остаётся в истории, из сроков выпадает. */
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string;
  /**
   * 'transfer' — срок огнетушителя, перенесённый передачей из связанной фирмы (237):
   * это не обход, в «обходах» и счётчиках его нет. Пометку ставит только функция передачи.
   */
  origin: "inspection" | "transfer";
}

export interface OrgResponsibility {
  id: string;
  organization_id: string;
  category: ResponsibilityCategory;
  member_id: string;
  /** Место в разделе (271): до двух равных ответственных. */
  slot: 1 | 2;
  created_at: string;
  updated_at: string;
}

export interface Employee {
  id: string;
  organization_id: string;
  full_name: string;
  employee_code: string | null;
  /** Производное от job_role — поддерживается триггером в БД, руками не пишется. */
  is_driver: boolean;
  job_role: JobRole;
  /** FLEX-водитель («универсальный»): перемещается по разным турам со своей машиной. */
  is_flex: boolean;
  /** Как водитель попадает в район (159): через депо за машиной или сразу из дома. */
  route_type: "via_depot" | "direct_home" | null;
  /** Километры вне тура за день (159). 0 — законный ноль, null — не заполнено: день не считается. */
  extra_km: number | null;
  is_active: boolean;
  employment_type: EmploymentType;
  first_name: string;
  last_name: string;
  phone: string;
  /** Контактная почта. НЕ почта входа: та живёт в auth.users и принадлежит человеку (178). */
  email: string;
  /** Старый адрес одной строкой. С 215 не читается и не пишется; удаление — позже. */
  address: string;
  /** Straße und Hausnummer inkl. Zusatz (215). */
  address_street: string;
  /** PLZ (215); 5 цифр для DE — проверка в коде, не в CHECK. */
  address_postal_code: string;
  /** Ort (215). */
  address_city: string;
  /** Geburtsname, если отличается (215). */
  birth_name: string;
  /** Geburtsort, -land свободным текстом (215). */
  birth_place: string;
  /** Geschlecht (215); null — не указано. */
  gender: "m" | "w" | "d" | null;
  /** Staatsangehörigkeit, ISO-2 (215); null — не указано. */
  nationality: string | null;
  /** Probezeit (215); null — не указано, а не «нет». */
  probation: boolean | null;
  /** Длительность Probezeit, 1–6 месяцев (215). */
  probation_months: number | null;
  /** Weitere Beschäftigung (215); null — не указано. */
  other_employment: boolean | null;
  /** Weitere Beschäftigung geringfügig (215); осмысленно при other_employment. */
  other_employment_marginal: boolean | null;
  birth_date: string | null;
  employed_since: string | null;
  /** Начало практики (стажировки); в стаж и отпуск не идёт. */
  internship_started_on: string | null;
  /** Уволен с (дата); null = работает. Питает среднегодовые PQ-KEP-счётчики. */
  employed_until: string | null;
  notes: string;
  /** Steuerliche Identifikationsnummer — 11 цифр без разделителей. */
  tax_id: string;
  /** Sozialversicherungsnummer, она же Rentenversicherungsnummer — один номер DRV. */
  social_security_number: string;
  /** Krankenkasse — название кассы свободным текстом. */
  health_insurance: string;
  /** Код кассы из справочника (210); подбирает база по тексту, если руками не задан. */
  health_insurer_code?: string | null;
  /** Personengruppenschlüssel из Lohnabrechnung (210); null — не указан. */
  personengruppe?: string | null;
  /** Частная страховка (PKV) — справка кассы не нужна (210). */
  private_insured?: boolean;
  /** Leiharbeit: кто одолжил работника (210). */
  agency_name?: string;
  weekly_hours?: number | null;
  /** IBAN без пробелов, верхний регистр. */
  iban: string;
  /** Число детей: Kinderfreibeträge и надбавка Pflegeversicherung у бездетных. null — не указано. */
  children_count: number | null;
  /** Категории водительского удостоверения (2006/126/EG). Рабочие данные, не кадровые. */
  licence_categories: string[];
  /** Страна выдачи удостоверения, ISO 3166-1 alpha-2. */
  licence_country: string | null;
  vacation_days_per_year: number | null;
  /** Служебная поправка остатка: считается из введённого остатка, не вводится руками. */
  vacation_days_adjustment: number;
  /** Год поправки (129); null — поправки нет или она старая. */
  vacation_adjustment_year: number | null;
  /** За год приёма начислять пропорционально (1/12 за месяц). */
  vacation_prorated: boolean;
  photo_path: string | null;
  // Привязанный аккаунт (organization_members.user_id); null = без доступа в приложение.
  user_id: string | null;
  onboarding: Record<string, unknown>;
  /**
   * Время ПЕРВОЙ отметки пункта приёма (205): ключ → ISO или null (отметка без даты).
   * Ведёт триггер; читает только правило освобождения `exemptItemKeys`. Не отметка.
   */
  onboarding_first_marks: Record<string, unknown>;
  archived_at: string | null;
  archived_by: string | null;
  archive_reason: string | null;
  /**
   * Человек сам удалил свой аккаунт (273): дата для строки в секции доступа.
   * Карточка при этом остаётся у фирмы; снимается при новой выдаче доступа.
   */
  account_self_deleted_at: string | null;
  /** Основание ухода (146); null — работает или архивирован без основания. */
  termination_type: TerminationType | null;
  created_at: string;
  updated_at: string;
}

/**
 * Данные здоровья сотрудника (215) — ст. 9 DSGVO. Только модуль hr, провайдеру
 * закрыто политикой. Не в ai.*, не в досье; в audit_log — без значения.
 */
export interface EmployeeHrHealth {
  id: string;
  organization_id: string;
  employee_id: string;
  /** Schwerbehinderung; null — не указано, а не «нет». */
  severe_disability: boolean | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Отпуск сотрудника за год (214). Строка на (сотрудник, год); нет строки — всё по расчёту.
 */
export interface EmployeeVacationYear {
  id: string;
  organization_id: string;
  employee_id: string;
  year: number;
  /** Снимок права года; null — текущее право с карточки. */
  entitlement_days: number | null;
  /** Legacy-поправка, перенесённая из employees.vacation_days_adjustment (129); новые не пишутся. */
  adjustment: number;
  /** Якорь «осталось на дату»: задан вместе с balance_as_of или не задан вовсе. */
  balance_days: number | null;
  /** Дата якоря, всегда внутри `year`. */
  balance_as_of: string | null;
  /** Ручной перенос из прошлого года, ≥ 0; null — расчёт, а не ноль. */
  carryover_override: number | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

// Основание ухода сотрудника (146): Kündigung durch AG / AN, Aufhebungsvereinbarung.
// internship_end (281, 29.10): стажировка кончилась, а договора не было — не Kündigung.
export type TerminationType = "employer" | "employee" | "mutual_agreement" | "internship_end";
export const TERMINATION_TYPES: TerminationType[] = ["employer", "employee", "mutual_agreement", "internship_end"];

export interface EmployeeDocument {
  id: string;
  organization_id: string;
  employee_id: string;
  doc_type: DocumentType;
  provider: string | null;
  number: string | null;
  issued_on: string | null;
  expires_on: string | null;
  file_path: string | null;
  retention_until: string | null;
  created_at: string;
  updated_at: string;
}

export interface SickLeave {
  id: string;
  organization_id: string;
  employee_id: string;
  starts_on: string;
  ends_on: string | null;
  note: string;
  /**
   * @deprecated Скан Krankenschein (182). С 186 сканы — в `sick_leave_certificates`;
   * код колонку не читает и не пишет (мост-триггер переносит пути старого кода).
   */
  certificate_path: string | null;
  /** Отметка «Скана не будет» (186): гасит напоминание «Krankenschein fehlt». */
  no_certificate_at: string | null;
  no_certificate_by: string | null;
  no_certificate_reason: SickNoCertificateReason | null;
  /** Пояснение только к `other`, 1–300 знаков. Не диагноз. */
  no_certificate_note: string | null;
  created_at: string;
  created_by: string | null;
}

/** Почему скана не будет (186). */
export type SickNoCertificateReason = "eau" | "original_in_office" | "not_required" | "other";

/** Первичный Krankenschein или продление (Folgebescheinigung), 186. */
export type SickCertificateKind = "initial" | "follow_up";

/** Скан Krankenschein у больничного (186). Данные о здоровье: hr|scheduling. */
export interface SickLeaveCertificate {
  id: string;
  organization_id: string;
  sick_leave_id: string;
  file_path: string;
  kind: SickCertificateKind;
  created_by: string | null;
  created_at: string;
}

export interface Vehicle {
  id: string;
  organization_id: string;
  fleet_number: string;
  plate_number: string;
  vehicle_type: VehicleType;
  vehicle_class: VehicleClass;
  /** Полная масса zGM, кг (210): класс ≤/>3,5 т для Marktzugang. */
  gross_weight_kg?: number | null;
  ownership?: "own" | "leasing" | "rent" | null;
  /** В парке с (210); у машин до v2 пусто — прошлое не выдумываем. */
  in_fleet_since?: string | null;
  used_for_kep?: boolean;
  make: string;
  model: string;
  year: number | null;
  /** Исполнение: поколение, рестайлинг, кузов (123). */
  trim: string | null;
  vin: string | null;
  /** Объём бака в литрах: нужен, чтобы перевести проценты с датчика в литры. */
  tank_liters: number | null;
  /** Бак AdBlue в литрах (157): без него правило «залито больше бака» молчит. */
  adblue_tank_liters: number | null;
  /** Ёмкость батареи, кВт·ч (157) — тот же бак для электро. */
  battery_kwh: number | null;
  current_odometer: number;
  last_service_odometer: number;
  service_interval_km: number;
  status: VehicleStatus;
  fuel_type: VehicleFuelType;
  avg_fuel_consumption: number | null;
  /**
   * Нормы по продуктам (157, решение 28): правило «перерасход» берёт норму по продукту
   * строки выписки. Одна колонка на все продукты означала бы, что для электро и AdBlue
   * правило молчит по построению.
   */
  avg_kwh_consumption: number | null;
  avg_adblue_consumption: number | null;
  assigned_employee_id: string | null;
  client_tour_number: string | null;
  tour_id: string | null;
  postal_code: string | null;
  geo_zone: string | null;
  warranty_expires_at: string | null;
  warranty_dealer_name: string | null;
  has_scanner: boolean;
  has_fire_extinguisher: boolean;
  has_cargo_net: boolean;
  has_blaue_mappe: boolean;
  // Остальной список обхода (147): что машине положено, не что нашли в день проверки.
  has_warning_triangle: boolean;
  has_first_aid_kit: boolean;
  has_hand_truck: boolean;
  has_safety_shoes: boolean;
  has_safety_vest: boolean;
  equipment_custom: Record<string, unknown>;
  is_archived: boolean;
  archived_at: string | null;
  replacement_suggested_vehicle_id: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * След источника пробега (266): откуда число в акте, осмотре, ремонте и т.д. —
 * с трекера или вписано человеком. Append-only; у `authenticated` доступа нет,
 * читает и пишет только сервер служебным ключом.
 */
export interface OdometerReadingTrace {
  id: string;
  organization_id: string;
  vehicle_id: string;
  process:
    | "handover"
    | "inspection"
    | "repair_open"
    | "repair_finish"
    | "service_point"
    | "monthly_round"
    | "manual";
  record_id: string;
  odometer: number;
  source: "telematics" | "manual";
  telematics_km: number | null;
  telematics_at: string | null;
  recorded_by: string | null;
  created_at: string;
}

/**
 * Точка одометра (append-only). Строку не правят: ошибочную аннулируют. Точку
 * телематики страж БД аннулировать не даст (157) — это показание прибора. Точку акта
 * передачи с 221 аннулируют, но только вместе с верным числом — исправлением пробега
 * на самом акте (`correctHandoverOdometer`); сам акт и его PDF не меняются.
 */
export interface VehicleOdometerEntry {
  id: string;
  organization_id: string;
  vehicle_id: string;
  odometer: number;
  recorded_at: string;
  recorded_by: string | null;
  comment: string;
  /**
   * monthly_round — месячный обход одометра (157); transfer — стартовая точка машины,
   * пришедшей из связанной фирмы (237), её пишет только функция передачи; repair — точка
   * ремонта мастерской (248), её пишут только функции repair_*.
   */
  source: "manual" | "telematics" | "handover" | "monthly_round" | "transfer" | "repair";
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string;
  /**
   * Акт передачи, к которому относится точка (221). У `handover` — точка самого акта;
   * у `manual` — исправление пробега этого акта (верное число вместо аннулированного).
   */
  handover_id: string | null;
}

export interface VehicleHealth {
  id: string;
  organization_id: string;
  fleet_number: string;
  plate_number: string;
  status: VehicleStatus;
  current_odometer: number;
  last_service_odometer: number;
  service_interval_km: number;
  km_until_service: number;
  health_status: HealthStatus;
  next_service_odometer: number;
}

export interface Notification {
  id: string;
  organization_id: string;
  vehicle_id: string | null;
  kind: string;
  title: string;
  body: string;
  meta: Record<string, unknown>;
  is_read: boolean;
  created_at: string;
}

export interface AuditLog {
  id: string;
  organization_id: string;
  entity_type: string;
  entity_id: string | null;
  action: string;
  actor_id: string | null;
  payload: Record<string, unknown>;
  created_at: string;
}

export interface AiUsage {
  id: string;
  organization_id: string;
  period_month: string;
  conversation_count: number;
  input_tokens: number;
  output_tokens: number;
  created_at: string;
  updated_at: string;
}

// Статистика активности (миграция 130): присутствие и журнал событий. Читает только платформа.
export type ActivityDevice = "phone" | "desktop";
export type UsageEventKind = "view" | "click" | "action";

export interface Presence {
  user_id: string;
  organization_id: string;
  company_id: string;
  last_seen_at: string;
  path: string;
  device: ActivityDevice;
  updated_at: string;
}

export interface UsageEvent {
  id: string;
  organization_id: string;
  company_id: string;
  user_id: string | null;
  kind: UsageEventKind;
  name: string;
  path: string;
  device: ActivityDevice;
  meta: Record<string, unknown>;
  created_at: string;
}

export interface FeedbackMessage {
  id: string;
  organization_id: string;
  user_id: string | null;
  kind: "problem" | "idea";
  message: string;
  photo_paths: string[];
  handled: boolean;
  created_at: string;
}

// Запрос платформенного оператора на доступ к данным организации (миграция 062).
export interface PlatformAccessRequest {
  id: string;
  organization_id: string;
  requested_by: string;
  reason: string;
  status: "pending" | "approved" | "rejected";
  decided_by: string | null;
  decided_at: string | null;
  created_at: string;
}

// ===== Подписки · гейт доступа · скидки (миграция 072) =====

export type SubscriptionStatus = "trialing" | "active" | "read_only";
export type BillingCycle = "monthly" | "annual";
export type DiscountKind = "percent" | "fixed";
// Уровень доступа орг: full (триал/оплачено) или read_only (истекло — только просмотр).
export type AccessLevel = "full" | "read_only";

export interface Subscription {
  id: string;
  organization_id: string;
  status: SubscriptionStatus;
  billing_cycle: BillingCycle;
  billable_vehicle_count: number;
  // Снимок цены: null ⇒ берём из config (src/lib/billing/pricing.ts).
  base_price_cents: number | null;
  per_vehicle_price_cents: number | null;
  currency: string;
  trial_ends_at: string | null;
  current_period_start: string | null;
  current_period_end: string | null;
  grace_ends_at: string | null;
  read_only_since: string | null;
  cancel_at_period_end: boolean;
  canceled_at: string | null;
  intro_price_cents: number | null;
  intro_ends_at: string | null;
  /** Годовой договор до 01.10.2026: оплачено до этого момента, месячного счёта нет (213). */
  annual_paid_until: string | null;
  manual_discount_kind: DiscountKind | null;
  manual_discount_value: number | null;
  manual_discount_note: string | null;
  coupon_id: string | null;
  provider: "paddle" | "stripe" | null;
  provider_subscription_id: string | null;
  provider_customer_id: string | null;
  created_at: string;
  updated_at: string;
}

// Ежедневный замер парка компании (142): основание для счёта. Пишет только крон
// через сервисный ключ, читает админ компании и платформа.
export interface OrganizationVehicleDay {
  // Ключ — (organization_id, day); суррогатного id у таблицы нет.
  organization_id: string;
  /** Календарная дата замера в поясе компании, YYYY-MM-DD. */
  day: string;
  live_count: number;
  recent_archived_count: number;
  counted: number;
  measured_at: string;
  /** Подписка «Активна» на момент замера (213): только такие дни идут в счёт. */
  billable: boolean;
}

// Исключение дня замера из счёта платформой (213), append-only: последнее событие дня решает.
export interface OrganizationVehicleDayEvent {
  id: string;
  organization_id: string;
  day: string;
  action: "exclude" | "include";
  reason: string;
  actor_id: string;
  created_at: string;
}

// Регламент обслуживания по модели (143). Интервал по километрам обязателен,
// по месяцам — необязательное дополнение: срабатывает то, что наступит раньше.
export type ServicePlanIcon =
  | "belt"
  | "oil"
  | "filter"
  | "brake"
  | "tire"
  | "coolant"
  | "spark"
  | "wrench";

export interface ServicePlanItem {
  id: string;
  /** Головная организация: регламент живёт на компании, не на локации. */
  company_id: string;
  make: string;
  model: string;
  /** Нормализованные ключи — по ним машина попадает в пункт, а не по написанию. */
  make_key: string;
  model_key: string;
  title: string;
  title_key: string;
  icon: ServicePlanIcon;
  /** Рестайлинг = диапазон годов выпуска; null с обеих сторон — все годы. */
  year_from: number | null;
  year_to: number | null;
  interval_km: number;
  interval_months: number | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

/** Снимок точки отсчёта, который хранит ремонт (149). */
export interface ServicePointSnapshot {
  /** false — точки до ремонта не было: откат удаляет строку. */
  existed: boolean;
  last_done_odometer: number | null;
  last_done_on: string | null;
  set_by_repair_id: string | null;
  skipped_at: string | null;
  skip_reason: string;
}

export interface VehicleServicePoint {
  company_id: string;
  vehicle_id: string;
  item_id: string;
  /** null — «не задано»: пункт по этой машине молчит. */
  last_done_odometer: number | null;
  last_done_on: string | null;
  /** Какой ремонт поставил точку — чтобы ошибочный выбор можно было откатить. */
  set_by_repair_id: string | null;
  /** Заполнено — пункт этой машине не нужен (у неё цепь вместо ремня). */
  skipped_at: string | null;
  skip_reason: string;
  created_at: string;
  updated_at: string;
}

export interface Coupon {
  id: string;
  code: string;
  kind: DiscountKind;
  value: number; // percent 1..100 | fixed центы
  currency: string;
  applies_to: BillingCycle | "both";
  max_redemptions: number | null;
  redeemed_count: number;
  valid_from: string | null;
  valid_until: string | null;
  active: boolean;
  note: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface CouponRedemption {
  id: string;
  coupon_id: string;
  organization_id: string;
  redeemed_at: string;
  redeemed_by: string | null;
}

export interface SubscriptionEvent {
  id: string;
  organization_id: string;
  subscription_id: string | null;
  event_type: string;
  from_status: string | null;
  to_status: string | null;
  actor_user_id: string | null;
  source: "platform" | "cron" | "webhook" | "system";
  metadata: Record<string, unknown>;
  created_at: string;
}

// История списаний (леджер платежей, миграция 073).
export type ChargeStatus = "paid" | "pending" | "refunded" | "failed";
export interface SubscriptionCharge {
  id: string;
  organization_id: string;
  subscription_id: string | null;
  amount_cents: number;
  currency: string;
  status: ChargeStatus;
  method: "manual" | "paddle" | "stripe" | null;
  period_start: string | null;
  period_end: string | null;
  note: string | null;
  charged_at: string;
  provider_charge_id: string | null;
  created_by: string | null;
  created_at: string;
}

// Выведенный биллинг-контекст (чистая логика src/lib/billing/access.ts).
export interface BillingContext {
  status: SubscriptionStatus | "none";
  accessLevel: AccessLevel;
  inTrial: boolean;
  inGrace: boolean;
  needsPayment: boolean;
  daysLeft: number | null; // до ближайшей границы (конец триала/грейса)
  trialEndsAt: string | null;
  graceEndsAt: string | null;
  readOnlySince: string | null;
  grandfathered: boolean; // true = строки подписки нет ⇒ полный доступ
}

export interface SessionContext {
  userId: string;
  email: string;
  profile: Profile | null;
  membership: OrganizationMember | null;
  organization: Organization | null;
  // Платформенный (системный) админ — доступ над всеми организациями.
  isPlatformAdmin: boolean;
  // Платформенный админ в ЧУЖОЙ организации (без членства) — только чтение.
  observerMode: boolean;
  // Активная сессия поддержки для активной организации (разрешает запись).
  supportMode: boolean;
  // Конец сессии поддержки (ISO) — для обратного отсчёта в баннере.
  supportExpiresAt: string | null;
  // Биллинг-контекст активной орг (гейт доступа). null для платформенного кабинета без активной орг.
  billing: BillingContext | null;
  /** Компания активной организации (головная); null без активной орг. */
  company: CompanyInfo | null;
  /** Депо человека внутри компании (только с членством), головная первой. */
  depots: DepotInfo[];
  /**
   * Фирмы, где у человека есть членство (23.09). Один человек работает и в
   * одной фирме, и в другой — аккаунт при этом ОДИН, а права в каждой фирме
   * свои. Список нужен шапке: она показывает текущую фирму и переключает.
   * Одна фирма — список из одной строки, и переключатель не рисуется.
   */
  companies: { id: string; name: string }[];
  /**
   * Метка «Все локации» (07.10): обычный режим — одна активная локация;
   * общий режим — только чтение по всем депо человека в компании. `eligible` —
   * может ли человек включить общий режим прямо сейчас (те же условия, что
   * принимают куку "all"; см. src/lib/auth/scope.ts).
   */
  scope: SessionScope;
  /**
   * Кука «all» есть, а общий вид не принят (/qa 08.10, T2): оболочка один раз
   * тихо снимает куку. Необязательное — частичные сессии тестов без него.
   */
  staleScope?: boolean;
  /**
   * Права человека в каждой локации фирмы, где он состоит (не только в активной). По ним
   * разделы, общие на фирму (мастерская), решают, показывать ли вход — `companyModuleLevel`.
   */
  companyAccess?: Record<string, { is_owner: boolean; module_access: Record<string, unknown> | null }>;
  /**
   * Действующее согласие человека на ИИ-функции (272): дата или null. Из профиля;
   * у демо-посетителя — из куки браузера. Гард `hasAiConsent` смотрит только сюда,
   * один и тот же для всех. Необязательное — частичные сессии тестов без него
   * читаются как «согласия нет» (fail closed).
   */
  aiConsentAt?: string | null;
}

/** Права человека в одном депо — для отбора локаций по модулю в общем режиме. */
export type ScopeAccess = { is_owner: boolean; module_access: Record<string, unknown> | null };

/**
 * Вид «вся фирма». С 12.10 его включает сама головная локация («Hauptstandort» = вся фирма,
 * `viaHead`): правка открыта, разделы по одной локации работают по головной. `pick` —
 * человеку без членства в головной доступен отдельный пункт («Meine Standorte», кука
 * `kepwise-scope`); открытый так вид (`viaHead` нет) — прежний режим «только смотреть».
 */
export type SessionScope =
  | { all: false; eligible: boolean; pick?: boolean }
  | { all: true; eligible: true; viaHead?: boolean; pick?: boolean; orgIds: string[]; access: Record<string, ScopeAccess> };

// ===== Marktzugang v2 (ТЗ Victorin 28.09; миграции 207–210) =====
// Реестр — у КОМПАНИИ (головной организации): документы выдаются юрлицу, не депо.
// Списки требований, типы и сроки — справочники в базе (208), не код.

/** Код типа документа — строка справочника `ma_doc_types` (208). */
export type MaDocTypeCode = string;

export type MaValiditySource = "issue_date" | "explicit_until" | "on_change";
export type MaInstanceKind = "none" | "insurer" | "director" | "gemeinde";
export type MaSensitivity = "normal" | "high";

export interface MaDocType {
  code: MaDocTypeCode;
  name_de: string;
  name_key: string;
  issuer_hint: string;
  validity_source: MaValiditySource;
  default_max_age_months: number | null;
  default_max_age_days: number | null;
  instance_kind: MaInstanceKind;
  superseded_by: MaDocTypeCode | null;
  sensitivity: MaSensitivity;
  sort_order: number;
  active_from: string;
  active_to: string | null;
}

export type MaListCode = "BNETZA" | "PQKEP" | "AUFTRAGGEBER" | (string & {});
/** Получатель отметки «подано» (270): "GLS" — только старые отметки, история не переписывается. */
export type MaExportRecipient = "BNETZA" | "PQKEP" | "AUFTRAGGEBER" | "GLS" | "OTHER";

export interface MaList {
  code: MaListCode;
  name_de: string;
  name_key: string;
  version: string;
  source_url: string;
  /** Закон (штраф) — только BNETZA. */
  is_statutory: boolean;
  /** Договорный список: показывать, если заказчик фирмы такой. */
  client_code: string | null;
  sort_order: number;
  valid_from: string;
  valid_to: string | null;
}

export type MaItemCondition =
  | "has_employees"
  | "no_employees"
  | "has_heavy_vehicles"
  | "route_documents"
  | "route_license"
  | "legal_person"
  | "bnetza_filed";

export interface MaListItem {
  id: string;
  list_code: MaListCode;
  doc_type: MaDocTypeCode;
  /** Альтернативы: любой документ группы закрывает пункт. */
  group_code: string | null;
  mandatory: boolean;
  condition: MaItemCondition | null;
  max_age_months: number | null;
  max_age_days: number | null;
  /** «Не старше N месяцев на момент проверки» — счётчик к отправке, не цвет. */
  max_age_at_check_months: number | null;
  warn_days: number;
  sort_order: number;
  note_key: string | null;
  active_from: string;
  active_to: string | null;
}

export interface HealthInsurer {
  code: string;
  name: string;
  kind: "aok" | "bkk" | "ikk" | "ersatzkasse" | "knappschaft" | "lkk" | "minijob" | "pkv";
  aliases: string[];
  active_to: string | null;
  merged_into: string | null;
}

/** Статус регистрации в Anbieterverzeichnis; `unknown` — «не указано» (207, умолчание). */
export type MaRegistrationStatus =
  | "unknown"
  | "not_submitted"
  | "submitted"
  | "provisional"
  | "registered"
  | "rejected";

export type MaLegalForm = "gmbh" | "ug" | "ag" | "gmbh_co_kg" | "kg" | "ohg" | "gbr" | "ek" | "einzel" | "other";

export interface MaCompanyProfile {
  id: string;
  organization_id: string;
  /** Прежний свободный текст; источник правды с 209 — `legal_form_code`. */
  legal_form: string;
  legal_form_code: MaLegalForm | null;
  hr_registered: boolean;
  hr_number: string;
  hr_court: string;
  street: string;
  postal_code: string;
  city: string;
  homepage: string;
  branches: { street: string; postal_code: string; city: string }[];
  clients: string[];
  contact_name: string;
  contact_function: string;
  contact_phone: string;
  contact_email: string;
  betriebsnummer: string;
  steuernummer: string;
  ust_id: string;
  ihk_ident: string;
  bg_number: string;
  pq_reg_nr: string;
  pq_next_check_on: string | null;
  /** yes / no / null — не указано (П16). */
  has_employees: "yes" | "no" | null;
  bnetza_status: MaRegistrationStatus;
  bnetza_applied_on: string | null;
  bnetza_stammnummer: string;
  bnetza_registered_on: string | null;
  bnetza_provisional_until: string | null;
  bnetza_note: string;
  /** Вариант заявки: лицензия GüKG/EU (A) или четыре документа (B); null — не выбран. */
  bnetza_route: "license" | "documents" | null;
  elster_ready: boolean;
  /** Vfg. 42/2026 Z. 2: заказчик сообщён в BNetzA. */
  bnetza_customer_reported_on: string | null;
  bnetza_confirmation_doc_id: string | null;
  /** Firmenname laut Handelsregister — эталон сверки адресата (этап 4). */
  legal_name: string;
  /** Betriebsnummer площадок (у депо бывают свои). */
  extra_betriebsnummern: string[];
  created_at: string;
  updated_at: string;
}

export interface MaSubcontractor {
  id: string;
  organization_id: string;
  name: string;
  address: string;
  drivers_count: number | null;
  pq_reg_nr: string;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export type MaDocumentStatus = "processing" | "needs_confirmation" | "ok" | "rejected_quality";

export interface MaDocument {
  id: string;
  organization_id: string;
  doc_type: MaDocTypeCode;
  /** Ключ до v2 (32 позиции листа, 137) — для перенесённых записей. */
  legacy_doc_type: string | null;
  /** Экземпляр: код кассы / id Geschäftsführer / община; null у типов без экземпляров. */
  instance_key: string | null;
  label: string;
  issued_on: string | null;
  valid_until: string | null;
  file_path: string | null;
  file_name: string;
  note: string;
  batch_id: string | null;
  page_from: number | null;
  page_to: number | null;
  issuer_name: string;
  extracted: Record<string, unknown>;
  confidence: number | null;
  confirmed_at: string | null;
  confirmed_by: string | null;
  status: MaDocumentStatus;
  supersedes_id: string | null;
  /** Высокая чувствительность (ставит база по типу): строку видит только админ компании. */
  restricted: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface MaUploadBatch {
  id: string;
  organization_id: string;
  /** null — исходник удалён после разрезки на документы (этап 3). */
  file_path: string | null;
  file_name: string;
  file_hash: string;
  pages: number | null;
  status: "uploaded" | "processing" | "done" | "failed";
  /**
   * Итог распознавания (этап 3): `split` — пакет разрезан на файлы документов,
   * исходник удалён; счёт ok/check/unknown; `error` — код сбоя.
   */
  result: {
    split?: boolean;
    total?: number;
    ok?: number;
    check?: number;
    unknown?: number;
    model?: string;
    pages?: number;
    error?: string;
  };
  discarded_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface MaItemMark {
  id: string;
  organization_id: string;
  list_code: MaListCode;
  doc_type: MaDocTypeCode;
  instance_key: string | null;
  reason: string;
  created_by: string | null;
  created_at: string;
  removed_at: string | null;
}

export interface MaDirector {
  id: string;
  organization_id: string;
  full_name: string;
  employee_id: string | null;
  since: string | null;
  until: string | null;
  /** Führungszeugnis Belegart O заказан (сам файл не храним). */
  fz_ordered_on: string | null;
  created_at: string;
  updated_at: string;
}

export interface MaRegistrationEvent {
  id: string;
  organization_id: string;
  status: MaRegistrationStatus;
  happened_on: string | null;
  stammnummer: string;
  note: string;
  recorded_by: string | null;
  recorded_at: string;
}

// --- Телематика (миграция 075) ---

export type TelematicsProvider = "none" | "reveal" | "geotab";

export interface TelematicsConnection {
  id: string;
  organization_id: string;
  provider: TelematicsProvider;
  enabled: boolean;
  config: Record<string, string>;
  last_sync_at: string | null;
  last_sync_status: string;
  last_sync_message: string;
  last_manual_sync_at: string | null;
  // Синк точек для карты (179) — отдельно от синка пробегов: разная частота,
  // падают независимо. `positions_synced_at` двигает только успех.
  positions_synced_at: string | null;
  positions_error_at: string | null;
  positions_status: string;
  positions_message: string;
  positions_manual_at: string | null;
  created_at: string;
  updated_at: string;
}

/** Последняя точка машины провайдера (179). Перезаписывается кроном; не история. */
export interface VehiclePosition {
  id: string;
  organization_id: string;
  external_id: string;
  plate: string;
  vehicle_id: string | null;
  lat: number;
  lon: number;
  course_deg: number | null;
  speed_kmh: number | null;
  ignition: boolean | null;
  moving: boolean | null;
  fixed_at: string | null;
  fetched_at: string;
  // Телеметрия (183). null везде = провайдер не знает.
  /** Реле поднято — запуск заблокирован. */
  relay: boolean | null;
  power_v: number | null;
  fuel_percent: number | null;
  charge_percent: number | null;
  charging: boolean | null;
  /** Трекер на связи; null — статус неизвестен (не «офлайн»). */
  online: boolean | null;
  /** Последний контакт трекера (device.lastUpdate). */
  last_update_at: string | null;
  /** Пробег с CAN-шины; totalDistance Traccar сюда не пишется. */
  odometer_km: number | null;
  /** Пометка ночного графика — мета расписания, не состояние реле. */
  blocked_by_schedule_at: string | null;
  /** Данные шины CAN (184): объект `can` из /v1/positions; null — шина молчит. */
  can: VehicleCan | null;
  created_at: string;
  updated_at: string;
}

/** Исход команды KEPgeo (183); `pending` — до ответа провайдера. */
export type KepgeoCommandOutcome = "pending" | "ok" | "queued" | "refused" | "unconfirmed" | "error";

/** Команды из KEPwise в KEPgeo; справочник — в коде, без CHECK в базе. */
export type KepgeoCommand = "block" | "unblock" | "refresh" | "share" | "share_revoke" | "zone" | "schedule" | "tracker";

/** Журнал команд KEPgeo (183): append-only, пишет только сервисный ключ. */
export interface KepgeoCommandLog {
  id: string;
  organization_id: string;
  vehicle_id: string | null;
  external_id: string;
  plate: string;
  command: KepgeoCommand;
  actor_user_id: string | null;
  actor_name: string;
  requested_at: string;
  finished_at: string | null;
  outcome: KepgeoCommandOutcome;
  message: string;
}

export interface VehicleTelematicsMap {
  id: string;
  organization_id: string;
  vehicle_id: string;
  external_id: string;
  external_name: string;
  created_at: string;
  updated_at: string;
}

// --- Архив импорта (миграция 106) ---

/**
 * Направление загрузки. `mixed` — книга с несколькими листами до 225 (право —
 * кадровое); с 225 смешанная книга пишет состав в имя: `mixed_cards_inventory`
 * (листы по алфавиту, право — на каждый, см. миграцию 225).
 */
export type ImportSheet =
  | "employees"
  | "vehicles"
  | "cards"
  | "inventory"
  | "fines"
  | "mixed"
  | `mixed_${string}`;

export interface ImportRun {
  id: string;
  organization_id: string;
  uploaded_by: string | null;
  sheet: ImportSheet;
  file_name: string;
  /** Путь в бакете `imports`; пусто — файл загрузить не удалось. */
  file_path: string;
  file_size: number | null;
  created_count: number;
  updated_count: number;
  skipped_count: number;
  error_count: number;
  created_at: string;
  finished_at: string | null;
  /** До какого момента храним исходник (90 дней). */
  expires_at: string;
  /** Файл удалён по сроку; строка о загрузке остаётся. */
  file_deleted_at: string | null;
  rolled_back_at: string | null;
  rolled_back_by: string | null;
}

export interface ImportRowSnapshot {
  id: string;
  organization_id: string;
  run_id: string;
  table_name: string;
  record_id: string;
  /** Значения ДО импорта; `null` — записи не было, её создал импорт. */
  before: Record<string, unknown> | null;
  seq: number;
  created_at: string;
}

// --- Штрафы (миграция 162) ---

/** Вид нарушения из постановления (миграция 162). */
export type FineKind = "speed" | "parking" | "phone" | "distance" | "red_light" | "other";

/**
 * Откуда взялся водитель штрафа. `null` — не подставлен.
 * `current` — истории закреплений на тот момент не было, подставлен нынешний
 * водитель: в статистике такие строки отличимы от достоверных (спек § 3.2).
 */
export type FineDriverSource = "plan" | "assignment" | "current" | "manual";

/** Даты исхода, каждая ставится своей кнопкой и отменяется очисткой. */
export type FineStatusDateField = "forwarded_on" | "paid_on" | "appealed_on";

/** Какая дата исхода выставлена приблизительно (миграция 275). */
export type FineEstimatedDate = FineStatusDateField;

export interface Fine {
  id: string;
  organization_id: string;
  /** null — машины нет в парке (импорт истории); тогда номер в plate_text. */
  vehicle_id: string | null;
  occurred_at: string;
  kind: FineKind;
  amount: number | null;
  authority: string;
  case_number: string;
  received_on: string | null;
  /** Срок ответа ИЗ ПИСЬМА; пусто у парковочного штрафа — это норма. */
  hearing_due_on: string | null;
  payment_due_on: string | null;
  driver_id: string | null;
  driver_source: FineDriverSource | null;
  /** «Водитель не установлен, платит фирма» — штатный исход, не недоделка. */
  driver_unresolved: boolean;
  forwarded_on: string | null;
  paid_on: string | null;
  appealed_on: string | null;
  charged_to_driver: boolean;
  charged_amount: number | null;
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string | null;
  note: string;
  /** Снимки письма (275): номер, водитель и место как написаны в документе. */
  plate_text: string;
  driver_name: string;
  location: string;
  speed_excess_kmh: number | null;
  secondary_kind: FineKind | null;
  estimated_dates: FineEstimatedDate[];
  import_run_id: string | null;
  /** История, не работа (276): перенесённое дело вне рабочего списка и напоминаний. */
  is_history: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface FineFile {
  id: string;
  organization_id: string;
  fine_id: string;
  file_path: string;
  title: string;
  created_by: string | null;
  created_at: string;
}

// --- ДТП (миграция 164) ---

/** Чья вина — та же тройка, что у дозаполнения акта повреждений (144). */
export type AccidentFault = "ours" | "third_party" | "unknown";

/** Подпись водителя обязательна для сборки PDF, второй стороны — нет (спек § 2.4). */
export type AccidentSignatureRole = "driver" | "other_party";

/** Свидетель: только имя и контакт — ПДн третьего лица, лишнего не храним. */
export interface Witness {
  name: string;
  contact: string;
}

export interface Accident {
  id: string;
  organization_id: string;
  vehicle_id: string;
  occurred_at: string;
  driver_id: string | null;
  /** Те же значения, что у штрафа: правило подсказки одно на продукт. */
  driver_source: FineDriverSource | null;
  location_text: string;
  lat: number | null;
  lng: number | null;
  description: string;
  police_called: boolean;
  police_case_number: string;
  /** ПДн ТРЕТЬЕГО ЛИЦА: в журнал событий и витрины ассистента не попадает. */
  other_name: string;
  other_address: string;
  other_insurer: string;
  other_policy_number: string;
  other_make: string;
  other_plate: string;
  /** ПДн третьих лиц, см. other_name. */
  witnesses: Witness[];
  fault: AccidentFault;
  policy_id: string | null;
  /** Снимок Selbstbeteiligung на момент ДТП — полис потом меняется. */
  deductible: number | null;
  insurer_amount: number | null;
  company_amount: number | null;
  insurer_reported_on: string | null;
  settled_on: string | null;
  report_path: string | null;
  report_built_at: string | null;
  /** «Своих повреждений нет» — закрывает шаг «Повреждения» без акта; автор и момент. */
  no_own_damage_at: string | null;
  no_own_damage_by: string | null;
  /**
   * «Фото нет» (185) — закрывает шаг «Фото» без снимков: автор, момент и причина
   * словами (печатается в Unfallbericht как «Keine Fotos: …»).
   */
  no_photos_at: string | null;
  no_photos_by: string | null;
  no_photos_reason: string | null;
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string | null;
  note: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface AccidentSignature {
  id: string;
  organization_id: string;
  accident_id: string;
  role: AccidentSignatureRole;
  signer_name: string;
  signature_path: string;
  signed_at: string;
  created_by: string | null;
}

/** Вид снимка ДТП (185) — необязательная подпись; бланк печатает её по-немецки. */
export type AccidentPhotoKind =
  | "scene"
  | "own_vehicle"
  | "other_vehicle"
  | "other_plate_docs"
  | "signs"
  | "other";

/**
 * Фото ДТП (185). Обязательный шаг: без хотя бы одного снимка ни подписи, ни
 * Unfallbericht. Снимок, вшитый в собранный бланк, не удаляется.
 * ПДн третьих лиц (чужой номер, люди в кадре): в журнал и витрины не попадает.
 */
export interface AccidentPhoto {
  id: string;
  organization_id: string;
  accident_id: string;
  file_path: string;
  kind: AccidentPhotoKind | null;
  note: string;
  /** Время съёмки из EXIF; `null` — неизвестно (бланк пишет время загрузки). */
  taken_at: string | null;
  /** Когда вшит в собранный бланк; не `null` — улика, не удаляется и не правится. */
  in_report_at: string | null;
  created_by: string | null;
  created_at: string;
}

export interface AccidentDamageLink {
  id: string;
  organization_id: string;
  accident_id: string;
  inspection_id: string;
  linked_by: string | null;
  linked_at: string;
}

// ===== Чат фирмы (202) =====

/** Как подписано надгробие удалённого сообщения. */
export type ChatDeleteKind = "author" | "admin" | "erasure" | "platform";

/**
 * Сообщение чата компании. `organization_id` — головная организация (компания),
 * `posted_from_org_id` — локация автора для подписи. Удалённое — надгробие:
 * `body` null, `deleted_at` стоит. Запись только функциями `chat_*`.
 */
export interface ChatMessage {
  id: string;
  organization_id: string;
  posted_from_org_id: string | null;
  /** null — автор стёрт по ст. 17 или аккаунт удалён («Gelöschte Person»). */
  author_id: string | null;
  client_id: string;
  body: string | null;
  attachment_count: number;
  created_at: string;
  edited_at: string | null;
  deleted_at: string | null;
  deleted_by: string | null;
  delete_kind: ChatDeleteKind | null;
  updated_at: string;
}

/** Вложение: фото (JPEG, сжато телефоном) или любой файл до 15 МБ (только загрузкой). */
export interface ChatAttachment {
  id: string;
  organization_id: string;
  message_id: string;
  kind: "image" | "file";
  storage_path: string;
  file_name: string;
  size_bytes: number;
  width: number | null;
  height: number | null;
  created_at: string;
}

/**
 * Журнал действий с сообщением (читают только админы компании): кто и когда
 * изменил или удалил. Содержимого нет — прежний текст и файлы не хранятся
 * (решение владельца 28.09).
 */
export interface ChatMessageEvent {
  id: string;
  organization_id: string;
  message_id: string;
  actor_id: string | null;
  action: "edit" | "delete_author" | "delete_admin" | "erasure" | "delete_platform";
  created_at: string;
}

// ===== Жалобы и личный мьют в чате (274) =====

export type ChatReportReason = "abuse" | "threat" | "spam" | "personal_data" | "other";

/**
 * Жалоба на сообщение (append-only). Снимок автора и текста заполняет база
 * при вставке (`chat_reports_fill_snapshot`), клиент пишет только
 * organization_id, message_id, reporter_id, reason, comment. Меняются лишь
 * `hidden` (пожаловавшийся) и `handled_*` (платформа, служебным ключом).
 */
export interface ChatReport {
  id: string;
  organization_id: string;
  /** null — сообщение снято сроком хранения. */
  message_id: string | null;
  /** null — аккаунт пожаловавшегося удалён. */
  reporter_id: string | null;
  reporter_name: string;
  /** null — автор стёрт по ст. 17. */
  author_id: string | null;
  author_name: string | null;
  reason: ChatReportReason;
  comment: string | null;
  body_snapshot: string | null;
  attachment_count: number;
  hidden: boolean;
  handled_at: string | null;
  handled_by: string | null;
  created_at: string;
}

/** Личное «скрыть человека» в чате компании — настройка, не история. */
export interface ChatMute {
  organization_id: string;
  user_id: string;
  muted_user_id: string;
  muted_name: string;
  created_at: string;
}

/** Ручная отметка дня машины на листе «Использование машин» (217), append-only. */
export interface VehicleDayMark {
  id: string;
  organization_id: string;
  vehicle_id: string;
  day: string;
  /** E — Einsatz, W — Werkstatt, S — Standby; null — «авто» (отметка снята). */
  code: "E" | "W" | "S" | null;
  created_by: string | null;
  created_at: string;
}

// ── Связанные фирмы (236–238) ────────────────────────────────────────────────

/** Состояние связки: предложена платформой → оба собственника подтвердили → разорвана. */
export type CompanyLinkStatus = "proposed" | "active" | "declined" | "dissolved";

/** Что передают между фирмами. */
export type TransferKind = "vehicle" | "inventory_item";

/**
 * Связка двух ГОЛОВНЫХ фирм (236). Пара упорядочена: `company_a < company_b`, поэтому
 * «А–Б» и «Б–А» — одна строка. Пишут только функции базы.
 */
export interface CompanyLink {
  id: string;
  company_a: string;
  company_b: string;
  status: CompanyLinkStatus;
  proposed_by: string | null;
  proposed_at: string;
  a_confirmed_by: string | null;
  a_confirmed_at: string | null;
  b_confirmed_by: string | null;
  b_confirmed_at: string | null;
  closed_by: string | null;
  closed_at: string | null;
}

/** Шаг связки (append-only). `organization_id` — сторона шага; null — шаг платформы. */
export interface CompanyLinkEvent {
  id: string;
  link_id: string;
  kind: "proposed" | "confirmed" | "declined" | "dissolved";
  actor_id: string | null;
  organization_id: string | null;
  created_at: string;
}

/**
 * Журнал передач (237, append-only). `object_key` один на объект через всю цепочку
 * А→Б→В→А: по нему возврат находит прежнюю карточку. `source_id`/`target_id` — без
 * внешнего ключа (машина или вещь, смотря на `kind`); имена фирм — снимок на момент
 * передачи, журнал читается и после удаления фирмы.
 */
export interface CompanyTransfer {
  id: string;
  link_id: string | null;
  kind: TransferKind;
  object_key: string;
  source_org: string | null;
  source_id: string;
  target_org: string | null;
  target_id: string;
  source_name: string;
  target_name: string;
  transferred_by: string | null;
  transferred_at: string;
  /** Состав экрана передачи на момент передачи: что уехало, что осталось, что изменилось. */
  manifest: Record<string, unknown>;
  returns_transfer_id: string | null;
}
