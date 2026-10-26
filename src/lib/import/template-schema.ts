// src/lib/import/template-schema.ts — словарь колонок нашего шаблона импорта.
// Единственный источник правды и для генератора xlsx, и для разбора заполненного
// файла: колонка описана техническим ключом (он попадает в скрытый лист-маркер),
// i18n-ключом подписи (шапка на языке скачавшего) и типом значения.
// Без I/O и без React — модуль читают и серверные роуты, и тесты.

import { JOB_ROLE_KEY, JOB_ROLE_ORDER } from "@/lib/personnel/job-roles";

/** Листы шаблона: по одному на направление, которое клиент заполняет отдельно. */
export type TemplateSheetKey = "employees" | "vehicles" | "cards" | "inventory" | "fines";

export type TemplateColumnType = "text" | "number" | "date" | "bool" | "enum";

/**
 * Значение перечисления. В файл пишем локализованную подпись (`labelKey`), при
 * разборе принимаем и её в любой из 6 локалей, и каноническое `value`.
 * Без `labelKey` подпись — само значение (классы N1…M1 одинаковы везде).
 */
export type TemplateOption = { value: string; labelKey?: string };

export type TemplateColumn = {
  /** Технический ключ = имя поля кандидата импорта. */
  key: string;
  /** Ключ i18n для шапки. */
  labelKey: string;
  type: TemplateColumnType;
  /** Обязательная колонка: без неё строку не опознать. Ровно одна на лист. */
  required?: true;
  /** Ширина колонки в xlsx (символы). */
  width: number;
  /** Только для `type: "enum"`. */
  options?: TemplateOption[];
  /**
   * Значения, которые разбор принимает, но список их не предлагает: старые
   * файлы и ручной ввод не должны ломаться из-за того, что мы упростили список.
   */
  accepts?: TemplateOption[];
  /** Служебная колонка: в файле есть, но от глаз скрыта. */
  hidden?: true;
  /**
   * Прежние подписи шапки (все локали), которые разбор по-прежнему узнаёт:
   * файл клиента, выгруженный до переименования, не должен терять колонку.
   */
  legacyLabels?: string[];
  /**
   * Список-подсказка из данных самой организации (марки её парка, её водители).
   * В отличие от `enum` он НЕ запирает ячейку: клиент выбирает из списка или
   * вписывает своё — справочника всех марок мира у нас нет и быть не может.
   */
  suggest?: TemplateSuggest;
};

/** Откуда генератор берёт значения списка-подсказки. */
export type TemplateSuggest = "makes" | "models" | "years" | "drivers" | "plates" | "places";

export type TemplateSheet = {
  key: TemplateSheetKey;
  /** Ключ i18n для имени листа. */
  titleKey: string;
  columns: TemplateColumn[];
};

/**
 * Версия шаблона. Пишется в лист-маркер; разбор старых файлов остаётся
 * возможным, пока технические ключи колонок не менялись.
 */
export const TEMPLATE_VERSION = 1;

/** Подписи логических колонок — те же «Да/Нет», что и в приложении. */
export const BOOL_OPTIONS: TemplateOption[] = [
  { value: "true", labelKey: "yes" },
  { value: "false", labelKey: "no" },
];

// Весь перечень EmploymentType, кроме «unknown»: это не выбор, а отсутствие
// ответа — пустая ячейка. Подписи PQ-KEP уже есть в приложении.
const EMPLOYMENT_OPTIONS: TemplateOption[] = [
  { value: "full_time", labelKey: "fullTime" },
  { value: "part_time", labelKey: "partTime" },
  { value: "mini_job", labelKey: "miniJob" },
  { value: "temporary", labelKey: "maTemporary" },
  { value: "lent_out", labelKey: "maLentOut" },
  { value: "borrowed", labelKey: "maBorrowed" },
  { value: "managing_director", labelKey: "maManagingDir" },
];

// Должности — весь список JobRole. Подписи те же, что в карточке сотрудника.
const JOB_ROLE_OPTIONS: TemplateOption[] = JOB_ROLE_ORDER.map((role) => ({
  value: role,
  labelKey: JOB_ROLE_KEY[role],
}));

// Класс делит парк ровно там, где проходит граница прав и правил: 3,5 т.
// Остальные классы не предлагаем, но принимаем при разборе — см. `accepts`.
const VEHICLE_CLASS_OPTIONS: TemplateOption[] = [
  { value: "N1", labelKey: "tplClassUpTo35" },
  { value: "N2", labelKey: "tplClassOver35" },
];

// Виды полиса пишутся по-немецки во всех локалях — это отраслевой термин.
const INSURANCE_KIND_OPTIONS: TemplateOption[] = [
  { value: "haftpflicht", labelKey: "insHaftpflicht" },
  { value: "teilkasko", labelKey: "insTeilkasko" },
  { value: "vollkasko", labelKey: "insVollkasko" },
];

const PREMIUM_PERIOD_OPTIONS: TemplateOption[] = [
  { value: "month", labelKey: "perMonth" },
  { value: "year", labelKey: "perYear" },
];

const FUEL_OPTIONS: TemplateOption[] = [
  { value: "diesel", labelKey: "fuelDiesel" },
  { value: "petrol", labelKey: "fuelPetrol" },
  { value: "electric", labelKey: "fuelElectric" },
];

// Пол — как в карточке и бланке Personalfragebogen: m / w / d. Разбор принимает
// и сами буквы, и подписи на любом из 6 языков («weiblich», «женский»).
const GENDER_OPTIONS: TemplateOption[] = [
  { value: "m", labelKey: "genderM" },
  { value: "w", labelKey: "genderW" },
  { value: "d", labelKey: "genderD" },
];

const CARD_FUEL_OPTIONS: TemplateOption[] = [
  ...FUEL_OPTIONS,
  { value: "adblue", labelKey: "fuelAdblue" },
];

const VEHICLE_STATUS_OPTIONS: TemplateOption[] = [
  { value: "active", labelKey: "active" },
  { value: "at_base", labelKey: "atBase" },
  { value: "in_maintenance", labelKey: "inMaintenance" },
  { value: "out_of_service", labelKey: "outOfService" },
  { value: "reserved", labelKey: "reserved" },
];

const CARD_STATUS_OPTIONS: TemplateOption[] = [
  { value: "active", labelKey: "fcStActive" },
  { value: "blocked", labelKey: "fcStBlocked" },
  { value: "lost", labelKey: "fcStLost" },
  { value: "archived", labelKey: "fcStArchived" },
];

/**
 * Базовый список марок и моделей лёгкого коммерческого транспорта. Не претендует
 * на полноту — это подсказка: список не запирает ячейку, своё вписать можно.
 * К нему генератор добавляет то, что уже заведено в парке самой организации.
 */
export const BASE_MAKES = [
  "Citroën",
  "Fiat",
  "Ford",
  "Hyundai",
  "Iveco",
  "MAN",
  "Maxus",
  "Mercedes-Benz",
  "Nissan",
  "Opel",
  "Peugeot",
  "Renault",
  "Toyota",
  "Volkswagen",
];

export const BASE_MODELS = [
  "Boxer",
  "Combo",
  "Crafter",
  "Daily",
  "Ducato",
  "eSprinter",
  "Jumper",
  "Master",
  "Movano",
  "Proace",
  "Sprinter",
  "TGE",
  "Transit",
  "Transit Custom",
  "Transporter",
  "Vito",
  "Vivaro",
];

/**
 * Скрытая первая колонка каждого листа: идентификатор записи. Пустая в чистом
 * шаблоне и заполненная в выгрузке — по ней возвращённый файл понимает, что
 * строку надо ОБНОВИТЬ, а не завести заново.
 */
const RECORD_ID: TemplateColumn = {
  key: "record_id",
  labelKey: "tplRecordId",
  type: "text",
  width: 10,
  hidden: true,
};

const EMPLOYEE_COLUMNS: TemplateColumn[] = [
  RECORD_ID,
  { key: "first_name", labelKey: "firstName", type: "text", required: true, width: 18 },
  { key: "last_name", labelKey: "lastName", type: "text", width: 18 },
  { key: "employee_code", labelKey: "employeeCode", type: "text", width: 14 },
  { key: "phone", labelKey: "phone", type: "text", width: 18 },
  { key: "email", labelKey: "email", type: "text", width: 24 },
  // Анкета (215): адрес тремя колонками — так его просит бланк и так его
  // видит карточка. Старая колонка одной строкой — в LEGACY_COLUMNS ниже.
  { key: "address_street", labelKey: "addressStreet", type: "text", width: 26 },
  { key: "address_postal_code", labelKey: "postalCode", type: "text", width: 10 },
  { key: "address_city", labelKey: "addressCity", type: "text", width: 18 },
  { key: "birth_date", labelKey: "birthDate", type: "date", width: 14 },
  { key: "birth_name", labelKey: "birthName", type: "text", width: 18 },
  { key: "birth_place", labelKey: "birthPlace", type: "text", width: 22 },
  { key: "gender", labelKey: "genderLabel", type: "enum", width: 12, options: GENDER_OPTIONS },
  { key: "nationality", labelKey: "nationality", type: "text", width: 12 },
  {
    key: "employed_since",
    labelKey: "employedSince",
    type: "date",
    width: 14,
    // До 12.09 колонка называлась «Работает с»; старые файлы клиентов — с ней.
    legacyLabels: ["Beschäftigt seit", "Работает с", "Angajat din", "Employed since", "İşe başlama", "Zatrudniony od"],
  },
  { key: "internship_started_on", labelKey: "internshipStartedOn", type: "date", width: 14 },
  {
    key: "employment_type",
    labelKey: "employmentType",
    type: "enum",
    width: 16,
    options: EMPLOYMENT_OPTIONS,
  },
  // Часы и ответы бланка (215): Probezeit и вторая работа — «да / нет», пустая
  // ячейка — «не указано». Месяцы и «geringfügig» осмысленны только при «да».
  { key: "weekly_hours", labelKey: "weeklyHours", type: "number", width: 14 },
  { key: "probation", labelKey: "probation", type: "bool", width: 12 },
  { key: "probation_months", labelKey: "probationMonths", type: "number", width: 14 },
  { key: "other_employment", labelKey: "otherEmployment", type: "bool", width: 14 },
  { key: "other_employment_marginal", labelKey: "otherEmploymentMarginal", type: "bool", width: 14 },
  {
    key: "job_role",
    labelKey: "jobRole",
    type: "enum",
    width: 20,
    options: JOB_ROLE_OPTIONS,
  },
  { key: "tour_number", labelKey: "tour", type: "text", width: 12 },
  { key: "is_flex", labelKey: "tplFlex", type: "bool", width: 10 },
  // Свои километры (159) ходят через файл, как всё остальное в карточке: поле,
  // выпавшее из круга «выгрузка → Excel → загрузка», теряется молча (решение 49).
  // Колонки «через депо / сразу домой» нет с 15.10 — поле убрано из карточки.
  {
    key: "extra_km",
    labelKey: "empExtraKm",
    type: "number",
    width: 24,
    // Прежние подписи шапки (до 15.10): файл, выгруженный раньше, без строки
    // технических ключей узнаётся и по ним.
    legacyLabels: [
      "Wohnort-Depot", "Км дом ↔ депо в день", "Kilometri în afara turei",
      "Km home ↔ depot per day", "Tur dışı kilometre", "Km dom ↔ depot",
    ],
  },
  { key: "licence_categories", labelKey: "licenceCategories", type: "text", width: 18 },
  { key: "licence_country", labelKey: "licenceCountry", type: "text", width: 12 },
  { key: "vehicle_ref", labelKey: "tplVehicleRef", type: "text", width: 18, suggest: "plates" },
  { key: "vacation_days_per_year", labelKey: "vacationEntitlement", type: "number", width: 14 },
  { key: "vacation_prorated", labelKey: "vacationProrated", type: "bool", width: 14 },
  { key: "tax_id", labelKey: "taxId", type: "text", width: 18 },
  { key: "social_security_number", labelKey: "socialSecurityNumber", type: "text", width: 20 },
  { key: "health_insurance", labelKey: "healthInsurance", type: "text", width: 20 },
  { key: "personengruppe", labelKey: "personengruppeLabel", type: "text", width: 12 },
  { key: "iban", labelKey: "ibanLabel", type: "text", width: 26 },
  { key: "children_count", labelKey: "childrenCount", type: "number", width: 10 },
  { key: "notes", labelKey: "notes", type: "text", width: 30 },
];

const VEHICLE_COLUMNS: TemplateColumn[] = [
  RECORD_ID,
  { key: "plate_number", labelKey: "plateNumber", type: "text", required: true, width: 16 },
  { key: "make", labelKey: "make", type: "text", width: 16, suggest: "makes" },
  { key: "model", labelKey: "model", type: "text", width: 16, suggest: "models" },
  { key: "trim", labelKey: "trim", type: "text", width: 16 },
  { key: "year", labelKey: "year", type: "number", width: 10, suggest: "years" },
  { key: "vin", labelKey: "vin", type: "text", width: 22 },
  {
    key: "vehicle_class",
    labelKey: "vehicleClass",
    type: "enum",
    width: 14,
    options: VEHICLE_CLASS_OPTIONS,
    accepts: [{ value: "N3" }, { value: "M1" }, { value: "other", labelKey: "optionOther" }],
  },
  { key: "fuel_type", labelKey: "fuelType", type: "enum", width: 14, options: FUEL_OPTIONS },
  { key: "current_odometer", labelKey: "odometer", type: "number", width: 14 },
  { key: "last_service_odometer", labelKey: "lastServiceKm", type: "number", width: 16 },
  { key: "service_interval_km", labelKey: "serviceInterval", type: "number", width: 16 },
  { key: "avg_fuel_consumption", labelKey: "avgConsumption", type: "number", width: 16 },
  // Нормы и ёмкости по продуктам (157): у электро и AdBlue свой бак и своя
  // норма — одна колонка на дизель молчала бы для них по построению.
  { key: "avg_kwh_consumption", labelKey: "avgKwhConsumption", type: "number", width: 18 },
  { key: "avg_adblue_consumption", labelKey: "avgAdblueConsumption", type: "number", width: 20 },
  { key: "tank_liters", labelKey: "tankLiters", type: "number", width: 12 },
  { key: "adblue_tank_liters", labelKey: "adblueTankLiters", type: "number", width: 14 },
  { key: "battery_kwh", labelKey: "batteryKwh", type: "number", width: 16 },
  { key: "status", labelKey: "status", type: "enum", width: 16, options: VEHICLE_STATUS_OPTIONS },
  { key: "driver_ref", labelKey: "driver", type: "text", width: 20, suggest: "drivers" },
  { key: "tour_number", labelKey: "tour", type: "text", width: 12 },
  { key: "tuv_until", labelKey: "vdocTuvHu", type: "date", width: 14 },
  // Страховка живёт в документах авто, но в файле её держат рядом с машиной —
  // как и ТÜV. Иначе полис не переживает круг «выгрузка → Excel → загрузка».
  { key: "insurer", labelKey: "insurer", type: "text", width: 18 },
  { key: "policy_number", labelKey: "policyNumber", type: "text", width: 18 },
  {
    key: "insurance_kind",
    labelKey: "insuranceKind",
    type: "enum",
    width: 18,
    options: INSURANCE_KIND_OPTIONS,
  },
  { key: "insurance_until", labelKey: "insuranceUntil", type: "date", width: 14 },
  { key: "deductible", labelKey: "deductible", type: "number", width: 14 },
  { key: "premium", labelKey: "insurancePremium", type: "number", width: 14 },
  {
    key: "premium_period",
    labelKey: "premiumPeriod",
    type: "enum",
    width: 12,
    options: PREMIUM_PERIOD_OPTIONS,
  },
  { key: "warranty_until", labelKey: "warranty", type: "date", width: 14 },
  { key: "postal_code", labelKey: "postalCode", type: "text", width: 10 },
  // «В парке с» (210): у парка из импорта даты нет, и лист «Использование машин»
  // считал бы машину с даты заведения в системе — прошлые месяцы пусты.
  { key: "in_fleet_since", labelKey: "vehInFleetSince", type: "date", width: 14 },
  { key: "has_fire_extinguisher", labelKey: "fireExtinguisher", type: "bool", width: 12 },
  { key: "has_cargo_net", labelKey: "cargoNet", type: "bool", width: 12 },
  { key: "has_blaue_mappe", labelKey: "blaueMappe", type: "bool", width: 12 },
  { key: "has_warning_triangle", labelKey: "inspWarningTriangle", type: "bool", width: 12 },
  { key: "has_first_aid_kit", labelKey: "inspFirstAidKit", type: "bool", width: 12 },
  { key: "has_hand_truck", labelKey: "inspHandTruck", type: "bool", width: 12 },
  { key: "has_safety_shoes", labelKey: "inspSafetyShoes", type: "bool", width: 12 },
  { key: "has_safety_vest", labelKey: "inspSafetyVest", type: "bool", width: 12 },
];

const CARD_COLUMNS: TemplateColumn[] = [
  RECORD_ID,
  { key: "card_number", labelKey: "fcNumber", type: "text", required: true, width: 22 },
  { key: "provider", labelKey: "fcProvider", type: "text", width: 14 },
  { key: "fuel_type", labelKey: "fuelType", type: "enum", width: 12, options: CARD_FUEL_OPTIONS },
  { key: "valid_until", labelKey: "fcValidUntil", type: "date", width: 14 },
  { key: "status", labelKey: "status", type: "enum", width: 14, options: CARD_STATUS_OPTIONS },
  { key: "consumption_norm", labelKey: "fcNorm", type: "number", width: 14 },
  { key: "monthly_limit_liters", labelKey: "fcLimit", type: "number", width: 16 },
  { key: "holder_ref", labelKey: "driver", type: "text", width: 20, suggest: "drivers" },
  { key: "note", labelKey: "note", type: "text", width: 30 },
];

// «Инвентарь» (спек 06.10, 6.1 п. 2). Вид, категория и единица — списком: в базе
// они кодами, а в файле человек видит подпись на своём языке. Разбор узнаёт и
// подпись на любом из 6 языков, и сам код; непонятное — ошибка строки в
// предпросмотре (inventory-rows.ts), а не молча «Sonstiges».
export const INVENTORY_KIND_OPTIONS: TemplateOption[] = [
  { value: "piece", labelKey: "invTplKindPiece" },
  { value: "stock", labelKey: "invTplKindStock" },
];

export const INVENTORY_CATEGORY_OPTIONS: TemplateOption[] = [
  { value: "it", labelKey: "invTplCatIt" },
  { value: "office", labelKey: "invTplCatOffice" },
  { value: "furniture", labelKey: "invTplCatFurniture" },
  { value: "kitchen", labelKey: "invTplCatKitchen" },
  { value: "tools", labelKey: "invTplCatTools" },
  { value: "safety", labelKey: "invTplCatSafety" },
  { value: "workwear", labelKey: "invTplCatWorkwear" },
  { value: "consumables", labelKey: "invTplCatConsumables" },
  { value: "other", labelKey: "invTplCatOther" },
];

export const INVENTORY_UNIT_OPTIONS: TemplateOption[] = [
  { value: "pcs", labelKey: "invTplUnitPcs" },
  { value: "pack", labelKey: "invTplUnitPack" },
  { value: "box", labelKey: "invTplUnitBox" },
  { value: "ream", labelKey: "invTplUnitReam" },
  { value: "pair", labelKey: "invTplUnitPair" },
  { value: "set", labelKey: "invTplUnitSet" },
  { value: "roll", labelKey: "invTplUnitRoll" },
  { value: "liter", labelKey: "invTplUnitLiter" },
  { value: "kg", labelKey: "invTplUnitKg" },
];

/**
 * Ключ строки — инвентарный номер (он на наклейке): номер этой локации
 * обновляет вещь, а не задваивает её. Скрытый record_id выручает, только когда
 * номер в ячейке стёрли. Место и количество в файле есть (выгрузка их пишет),
 * но у существующей вещи импорт их не меняет — это делают перемещение и
 * приход/расход с журналом и Inventursperre.
 */
const INVENTORY_COLUMNS: TemplateColumn[] = [
  RECORD_ID,
  { key: "inventory_number", labelKey: "invTplNumber", type: "text", width: 16 },
  { key: "name", labelKey: "invTplName", type: "text", required: true, width: 28 },
  { key: "kind", labelKey: "invTplKind", type: "enum", width: 18, options: INVENTORY_KIND_OPTIONS },
  {
    key: "category",
    labelKey: "invTplCategory",
    type: "enum",
    width: 18,
    options: INVENTORY_CATEGORY_OPTIONS,
  },
  { key: "place", labelKey: "invTplPlace", type: "text", width: 18, suggest: "places" },
  { key: "place_detail", labelKey: "invTplPlaceDetail", type: "text", width: 18 },
  { key: "quantity", labelKey: "invTplQuantity", type: "number", width: 10 },
  { key: "unit", labelKey: "invTplUnit", type: "enum", width: 14, options: INVENTORY_UNIT_OPTIONS },
  { key: "min_quantity", labelKey: "invTplMinQuantity", type: "number", width: 14 },
  { key: "serial_number", labelKey: "invTplSerial", type: "text", width: 18 },
  { key: "manufacturer", labelKey: "invTplManufacturer", type: "text", width: 16 },
  { key: "model", labelKey: "invTplModel", type: "text", width: 16 },
  { key: "purchased_on", labelKey: "invTplPurchasedOn", type: "date", width: 14 },
  { key: "unit_cost_net", labelKey: "invTplUnitCost", type: "number", width: 16 },
  { key: "supplier", labelKey: "invTplSupplier", type: "text", width: 18 },
  { key: "invoice_number", labelKey: "invTplInvoice", type: "text", width: 16 },
  { key: "warranty_until", labelKey: "invTplWarranty", type: "date", width: 14 },
  { key: "note", labelKey: "invTplNote", type: "text", width: 30 },
];

/**
 * «Bußgelder»: клиент переносит свою таблицу штрафов колонка в колонку, без
 * нашей предобработки, — шапки совпадают с их заголовками (Aktenzeichen,
 * Verstoßart, Ort, Datum, Uhrzeit, Kennzeichen, Fahrer, Bußgeld, Status,
 * Versand Datum). Всё распознавание — при импорте (fines-parse.ts), поэтому
 * сумма и статус — текст: «40,00 €», «?», «Fragebogen» доезжают нетронутыми.
 * Лист — только вход, выгрузки строк нет.
 */
const FINE_COLUMNS: TemplateColumn[] = [
  RECORD_ID,
  { key: "occurred_on", labelKey: "finesTplDate", type: "date", required: true, width: 14 },
  { key: "occurred_time", labelKey: "finesTplTime", type: "text", width: 10 },
  { key: "case_number", labelKey: "fineCaseNumber", type: "text", width: 24 },
  {
    key: "violation",
    labelKey: "finesTplViolation",
    type: "text",
    width: 28,
    legacyLabels: ["Verstößart", "Verstoss", "Verstoßart"],
  },
  { key: "location", labelKey: "finesTplLocation", type: "text", width: 22 },
  { key: "plate", labelKey: "finesTplPlate", type: "text", width: 16, suggest: "plates", legacyLabels: ["Kennz."] },
  { key: "driver", labelKey: "driver", type: "text", width: 22, suggest: "drivers", legacyLabels: ["Fahrer/in"] },
  { key: "amount", labelKey: "finesTplAmount", type: "text", width: 14 },
  { key: "status", labelKey: "finesTplStatus", type: "text", width: 18 },
  {
    key: "status_on",
    labelKey: "finesTplStatusOn",
    type: "date",
    width: 14,
    legacyLabels: ["Datum Status", "Versanddatum"],
  },
  { key: "note", labelKey: "note", type: "text", width: 30 },
];

export const TEMPLATE_SHEETS: TemplateSheet[] = [
  { key: "employees", titleKey: "employees", columns: EMPLOYEE_COLUMNS },
  { key: "vehicles", titleKey: "fleet", columns: VEHICLE_COLUMNS },
  { key: "cards", titleKey: "fcTitle", columns: CARD_COLUMNS },
  { key: "inventory", titleKey: "inventory", columns: INVENTORY_COLUMNS },
  { key: "fines", titleKey: "finesTplSheet", columns: FINE_COLUMNS },
];

/**
 * Колонки, которые разбор узнаёт, а генератор больше не пишет: старые файлы
 * клиента (и выгрузки до переименования) не должны терять данные. Адрес одной
 * строкой («Anschrift», до 215) разбирается splitAddressLine и переписывает все
 * три поля адреса — см. insert-values.ts.
 */
const LEGACY_COLUMNS: Partial<Record<TemplateSheetKey, TemplateColumn[]>> = {
  employees: [{ key: "address", labelKey: "address", type: "text", width: 30 }],
};

export function legacyColumnsOf(key: TemplateSheetKey): TemplateColumn[] {
  return LEGACY_COLUMNS[key] ?? [];
}

export function templateSheet(key: TemplateSheetKey): TemplateSheet | undefined {
  return TEMPLATE_SHEETS.find((s) => s.key === key);
}

/**
 * Все i18n-ключи, которые генератор пишет в файл: имена листов, шапки колонок и
 * подписи значений. Тест держит их паритет по 6 локалям — без него шаблон на
 * польском вышел бы с пустой шапкой.
 */
export function labelKeysOf(): string[] {
  const keys = new Set<string>();
  for (const sheet of TEMPLATE_SHEETS) {
    keys.add(sheet.titleKey);
    for (const col of sheet.columns) {
      keys.add(col.labelKey);
      const options = col.type === "bool" ? BOOL_OPTIONS : (col.options ?? []);
      for (const o of options) if (o.labelKey) keys.add(o.labelKey);
    }
  }
  return [...keys];
}
