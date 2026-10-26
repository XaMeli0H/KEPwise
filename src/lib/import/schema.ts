// src/lib/import/schema.ts — shared shapes for import candidates (client + server).
import type { FinePlanNote } from "./fines-rows";
import type {
  EmploymentType,
  FuelCardStatus,
  InsuranceKind,
  JobRole,
  PremiumPeriod,
  VehicleClass,
  VehicleFuelType,
  VehicleStatus,
  VehicleType,
} from "@/types/database";
import type {
  DamageSeverity,
  DamageType,
  VehicleView,
} from "@/types/vehicle-inspection";

/** Разделы результата анализа: файл может содержать несколько сущностей сразу. */
export const IMPORT_SECTIONS = [
  "vehicles",
  "employees",
  "cards",
  "leaves",
  "damages",
  "inventory",
  "fines",
] as const;
export type ImportSection = (typeof IMPORT_SECTIONS)[number];

/** Разделы, которые человек может назначить файлу («что в файле»); карты идут только шаблоном. */
export const IMPORT_HINTS = ["vehicles", "employees", "leaves", "damages"] as const;
export type ImportHint = (typeof IMPORT_HINTS)[number];

/**
 * Серверные пометки анализа: дубль, список незаполненных полезных полей и —
 * для шаблонного разбора — номер строки в файле. По нему предпросмотр находит
 * строку, к которой относится замечание, и даёт исправить ячейку на месте.
 */
type Dup = {
  duplicate?: boolean;
  missing?: string[];
  row?: number;
  /**
   * Идентификатор записи из нашей же выгрузки. Есть — строку надо обновить,
   * нет — завести. Чужому идентификатору не верим: разметка дублей отбрасывает
   * тот, которого нет в этой организации.
   */
  record_id?: string;
  update?: boolean;
  /**
   * Колонки, которые человек опустошил в вернувшейся строке нашей выгрузки, —
   * просьба стереть значение. Заполняется только при наличии record_id.
   */
  cleared?: string[];
};

export type VehicleCandidate = Dup & {
  fleet_number?: string;
  plate_number?: string;
  vin?: string;
  /** Объём бака в литрах — нужен для перевода процентов топлива в литры. */
  tank_liters?: number;
  // Ёмкости и нормы по продуктам (157): электро и AdBlue меряются не литрами
  // дизеля — своя ёмкость и своя норма, иначе правило перерасхода молчит.
  adblue_tank_liters?: number;
  battery_kwh?: number;
  make?: string;
  model?: string;
  vehicle_class?: VehicleClass;
  fuel_type?: VehicleFuelType;
  year?: number;
  current_odometer?: number;
  avg_fuel_consumption?: number;
  avg_kwh_consumption?: number;
  avg_adblue_consumption?: number;
  warranty_until?: string; // YYYY-MM-DD → vehicle_documents (warranty)
  trim?: string; // исполнение
  tuv_until?: string; // YYYY-MM-DD → vehicle_documents (tuv_hu)
  driver_ref?: string; // имя/код водителя → vehicles.assigned_employee_id
  tour_number?: string; // → tours (создаётся при отсутствии) + vehicles.tour_id
  // Ниже — поля, которые заполняет только шаблонный импорт: у ИИ-разбора
  // произвольного файла для них нет надёжного источника.
  vehicle_type?: VehicleType;
  status?: VehicleStatus;
  last_service_odometer?: number;
  service_interval_km?: number;
  warranty_dealer_name?: string;
  postal_code?: string;
  /** «В парке с» (210) — YYYY-MM-DD; пусто — лист «Использование машин» считает с даты заведения. */
  in_fleet_since?: string;
  has_fire_extinguisher?: boolean;
  has_cargo_net?: boolean;
  has_blaue_mappe?: boolean;
  has_warning_triangle?: boolean;
  has_first_aid_kit?: boolean;
  has_hand_truck?: boolean;
  has_safety_shoes?: boolean;
  has_safety_vest?: boolean;
  // Полис: в базе это строка vehicle_documents, в файле — колонки машины.
  insurer?: string;
  policy_number?: string;
  insurance_kind?: InsuranceKind;
  insurance_until?: string; // YYYY-MM-DD
  deductible?: number;
  premium?: number;
  premium_period?: PremiumPeriod;
};

export type EmployeeCandidate = Dup & {
  /**
   * Пометка предпросмотра (17.10): строка совпала с уже заведённой карточкой и
   * допишет в неё эти пустые поля. Сервер при записи пересчитывает сам, этому
   * списку не верит.
   */
  fill_fields?: string[];
  /** Имя карточки, которую строка дополнит, — человек видит, к кому уйдут данные. */
  fill_name?: string;
  /** Поля файла, которые карточка не примет (там другое значение) — поправить руками. */
  fill_kept?: string[];
  /**
   * Почему совпавшая строка осталась дублем: дописывать нечего, карточек
   * несколько, номер и имя ведут к разным людям, карточка в архиве.
   */
  dup_reason?: "nothing" | "ambiguous" | "conflict" | "archived";
  full_name?: string;
  employee_code?: string;
  phone?: string;
  email?: string;
  employed_since?: string; // YYYY-MM-DD — начало рабочего контракта
  internship_started_on?: string; // YYYY-MM-DD — начало практики
  // Весь перечень, а не три значения: шаблон предлагает все семь, и узкий тип
  // молча ронял бы «Geschäftsführer» при возврате выгруженного файла.
  employment_type?: EmploymentType;
  job_role?: JobRole;
  vehicle_ref?: string; // закреплённая машина (номер/бортовой)
  // Поля шаблонного импорта (см. комментарий у VehicleCandidate).
  first_name?: string;
  last_name?: string;
  /**
   * Адрес одной строкой — только старая колонка файла («Anschrift» до 215) и
   * ИИ-разбор произвольного файла. В базу не пишется: разбирается
   * splitAddressLine и переписывает все три поля адреса.
   */
  address?: string;
  // Поля анкеты (Personalfragebogen, 215). Schwerbehinderung сюда не входит:
  // данные ст. 9, только hr и только в карточке.
  address_street?: string;
  address_postal_code?: string;
  address_city?: string;
  birth_name?: string;
  birth_place?: string;
  gender?: "m" | "w" | "d";
  nationality?: string; // ISO-2; непонятое не пишется (как licence_country)
  weekly_hours?: number;
  probation?: boolean;
  probation_months?: number;
  other_employment?: boolean;
  other_employment_marginal?: boolean;
  birth_date?: string; // YYYY-MM-DD
  is_flex?: boolean;
  tour_number?: string; // тур — свойство водителя, а не машины
  // Километры водителя вне тура (159). Ноль — законное значение («ничего
  // сверх тура не еду»), а не пустота.
  extra_km?: number;
  vacation_days_per_year?: number;
  vacation_prorated?: boolean;
  tax_id?: string;
  social_security_number?: string;
  health_insurance?: string;
  personengruppe?: string;
  iban?: string;
  children_count?: number;
  licence_categories?: string;
  licence_country?: string;
  notes?: string;
};

export type FuelCardCandidate = Dup & {
  card_number?: string;
  provider?: string;
  fuel_type?: "diesel" | "petrol" | "electric" | "adblue";
  valid_until?: string; // YYYY-MM-DD
  status?: FuelCardStatus;
  consumption_norm?: number;
  monthly_limit_liters?: number;
  holder_ref?: string; // держатель: имя/код сотрудника
  note?: string;
};

export type LeaveCandidate = Dup & {
  employee_ref?: string; // имя/код сотрудника
  starts_on?: string; // YYYY-MM-DD
  ends_on?: string; // YYYY-MM-DD
  leave_type?: "vacation" | "unpaid" | "other";
  note?: string;
};

export type DamageCandidate = Dup & {
  vehicle_ref?: string;
  description?: string;
  damage_type?: DamageType;
  view?: VehicleView;
  zone_id?: string; // из каталога зон эскиза
  severity?: DamageSeverity;
  driver_ref?: string;
  noted_on?: string; // YYYY-MM-DD
  resolved?: boolean;
};

/**
 * Строка листа «Inventar». Поля — как их отдал разбор файла: вид, категория и
 * единица могут прийти и непонятым текстом (тогда план строки — ошибка), числа —
 * числом. Решение «создать / обновить / ошибка» принимает сервер
 * (inventory-rows.ts) и кладёт в `plan`.
 */
export type InventoryCandidate = Dup & {
  inventory_number?: string;
  name?: string;
  kind?: string;
  category?: string;
  place?: string;
  place_detail?: string;
  quantity?: number | string;
  unit?: string;
  min_quantity?: number | string;
  serial_number?: string;
  manufacturer?: string;
  model?: string;
  purchased_on?: string;
  unit_cost_net?: number | string;
  supplier?: string;
  invoice_number?: string;
  warranty_until?: string;
  note?: string;
  plan?: InventoryPlanNote;
};

/**
 * Строка листа «Bußgelder» ровно как в файле: сумма и статус — текст («40,00 €»,
 * «?», «Fragebogen»), время — «9:37». Разбирает и решает судьбу строки импорт
 * (fines-parse.ts, план строки — Task 5), результат ложится в `plan`.
 */
export type FineCandidate = Dup & {
  occurred_on?: string;
  occurred_time?: string;
  case_number?: string;
  violation?: string;
  location?: string;
  plate?: string;
  driver?: string;
  amount?: string | number;
  status?: string;
  status_on?: string;
  note?: string;
  plan?: FinePlanNote;
};

/** Что будет со строкой «Inventar» — пометка предпросмотра. Ключи кодов — inventory-rows.ts. */
export type InventoryPlanNote = {
  action: "create" | "update" | "error";
  /** Код ошибки строки (`number_taken_company`, `place_ambiguous`, `stock_quantity_required`, …). */
  code?: string;
  /** Коды предупреждений (`place_ignored`, `quantity_ignored`, `place_created`, …). */
  warnings: string[];
  /** Номер, с которым вещь будет заведена или найдена. */
  number?: string | null;
};

export type AnalyzeResult = {
  confidence: number; // 0..1
  notes: string;
  vehicles: VehicleCandidate[];
  employees: EmployeeCandidate[];
  cards: FuelCardCandidate[];
  leaves: LeaveCandidate[];
  damages: DamageCandidate[];
  inventory: InventoryCandidate[];
  fines: FineCandidate[];
};

/**
 * Что шаблонный разбор не смог взять. Тип живёт здесь, а не рядом с разбором:
 * его показывает клиентский предпросмотр, а `template-parse.ts` тянет exceljs.
 */
export type TemplateIssue = {
  sheet: "employees" | "vehicles" | "cards" | "inventory" | "fines";
  /** Номер строки в файле — тот же, что видит клиент в Excel. */
  row: number;
  column: string;
  /**
   * `required` — строка пропущена, `value` — значение не разобрано и поле
   * оставлено пустым, `duplicate` — водитель уже занят, `suspect` — значение
   * взято как есть, но похоже на опечатку и человеку стоит на него взглянуть.
   */
  reason: "required" | "value" | "duplicate" | "suspect";
};

export type SectionSummary = {
  inserted: number;
  /** Сколько строк обновлено — это строки, вернувшиеся из нашей выгрузки. */
  updated?: number;
  /** Сколько существующих карточек дополнено пустыми полями из файла (17.10). */
  filled?: number;
  skipped: number;
  /** Что пропущено именно как дубль (человекочитаемые ссылки). */
  duplicates: string[];
  errors: string[];
  /**
   * Что реально создано: id и подпись. Нужны, чтобы из отчёта об импорте можно
   * было открыть карточку и дозаполнить или поправить — после записи правки
   * идут уже в карточке, а не в мастере.
   */
  created?: { id: string; label: string }[];
};

export type ImportSummary = Partial<Record<ImportSection, SectionSummary>>;

/** Отфильтрованный по чекбоксам набор кандидатов на запись. */
export type ImportPayload = {
  vehicles: VehicleCandidate[];
  employees: EmployeeCandidate[];
  cards: FuelCardCandidate[];
  leaves: LeaveCandidate[];
  damages: DamageCandidate[];
  inventory: InventoryCandidate[];
  fines?: FineCandidate[];
  /**
   * Лист «Bußgelder» — история, а не работа (276). Умолчание true: старый клиент
   * без поля и перенос таблицы фирмы — всегда история; галочку снимают, когда
   * грузят текущие дела.
   */
  finesHistory?: boolean;
};
