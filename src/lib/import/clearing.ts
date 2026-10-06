// src/lib/import/clearing.ts — очистка значений через возврат нашей выгрузки.
//
// Файл всегда приезжает к человеку заполненным. Значит опустевшая ячейка в
// вернувшейся строке — не «не знаю», а «убери это». Раньше импорт такую ячейку
// игнорировал, и стереть телефон или VIN через файл было нельзя вовсе.
//
// Правило работает только на строках нашей выгрузки (есть record_id). Чужой
// файл ничего не стирает: там пустая ячейка по-прежнему означает «нет данных».
//
// Три поля защищены навсегда: имя сотрудника, госномер машины, номер карты —
// по ним запись ищут и сверяют дубли, без них строка перестаёт существовать.
//
// Часть колонок стереть нельзя в принципе: у статуса, класса или пробега в
// схеме not null и нет осмысленной пустоты. Их пропускаем молча — «пусто» там
// значит «оставь как есть».
import type { TemplateSheetKey } from "./template-schema";

/** По этим полям запись находят — очистке не подлежат никогда. */
export const CLEAR_PROTECTED = [
  "first_name",
  "last_name",
  "full_name",
  "plate_number",
  "card_number",
  "record_id",
  "row",
] as const;

/**
 * Колонка файла названа не так, как колонка таблицы. Патч уходит в базу, значит
 * имя в нём должно быть базы: `warranty_until` PostgREST просто не примет и
 * уронит обновление всей строки.
 */
const DB_COLUMN: Record<string, string> = {
  warranty_until: "warranty_expires_at",
};

/**
 * Чем закрывается опустевшая колонка. `""` — у not null text, `null` — у
 * необязательных, `[]` — у массива (колонка `not null default '{}'`, туда
 * нельзя писать null). Ключ — колонка ФАЙЛА. Всё, чего здесь нет, очистить
 * нельзя: либо это связь (водитель, тур), либо колонка без осмысленной
 * пустоты, либо поле соседней таблицы (полис живёт в vehicle_documents).
 */
type ClearValue = "" | null | readonly string[];

const CLEARS: Record<TemplateSheetKey, Record<string, ClearValue>> = {
  employees: {
    employee_code: null,
    phone: "",
    email: "",
    // Анкета (215). Старой колонки «Anschrift» здесь нет: её пустая ячейка в
    // старом файле не стирает ничего — новые три поля стираются своими колонками.
    address_street: "",
    address_postal_code: "",
    address_city: "",
    birth_name: "",
    birth_place: "",
    gender: null,
    nationality: null,
    weekly_hours: null,
    probation: null,
    probation_months: null,
    other_employment: null,
    other_employment_marginal: null,
    birth_date: null,
    employed_since: null,
    internship_started_on: null,
    vacation_days_per_year: null,
    notes: "",
    tax_id: "",
    social_security_number: "",
    health_insurance: "",
    personengruppe: null,
    iban: "",
    children_count: null,
    licence_categories: [],
    licence_country: null,
    // Маршрут и километры вне тура (159): пустая ячейка стирает значение, а
    // «0» — законный ноль километров. Без этой пары возврат файла не мог бы
    // снять однажды проставленный маршрут (решение 49).
    route_type: null,
    extra_km: null,
  },
  vehicles: {
    make: "",
    model: "",
    year: null,
    vin: null,
    avg_fuel_consumption: null,
    // Нормы по продуктам (157) — та же клеточка семантики, что у avg_fuel_consumption.
    // Ёмкости (adblue_tank_liters, battery_kwh) сюда не идут — как и сам tank_liters,
    // которого в этом списке тоже нет.
    avg_kwh_consumption: null,
    avg_adblue_consumption: null,
    postal_code: null,
  },
  cards: {
    valid_until: null,
    consumption_norm: null,
    monthly_limit_liters: null,
    note: "",
  },
  // «Инвентарь» (225): пустая ячейка не стирает ничего (спек 6.1 п. 2). Вещь
  // правят в карточке — там журнал правки и Inventursperre.
  inventory: {},
};

/**
 * Зависимые поля: стёрт главный ответ — стирается и уточнение к нему. Месяцы
 * Probezeit без самой Probezeit — мусор, который печатался бы в анкете.
 */
const DEPENDENT: Partial<Record<TemplateSheetKey, Record<string, string[]>>> = {
  employees: {
    probation: ["probation_months"],
    other_employment: ["other_employment_marginal"],
  },
};

/** Колонки шаблона, которые вообще можно очистить на этом листе. */
export function clearableColumns(sheet: TemplateSheetKey): string[] {
  return Object.keys(CLEARS[sheet]);
}

/**
 * Патч для UPDATE из списка опустевших колонок. Всё непонятное отбрасывается,
 * поэтому вызывающему не нужно ничего проверять заранее.
 */
export function clearPatch(sheet: TemplateSheetKey, columns: string[]): Record<string, ClearValue> {
  const allowed = CLEARS[sheet];
  const out: Record<string, ClearValue> = {};
  for (const key of columns) {
    if ((CLEAR_PROTECTED as readonly string[]).includes(key)) continue;
    if (!(key in allowed)) continue;
    out[DB_COLUMN[key] ?? key] = allowed[key];
    for (const dep of DEPENDENT[sheet]?.[key] ?? []) out[dep] = allowed[dep];
  }
  return out;
}

/**
 * Оставляет в пометке «очистить» только те колонки, где в базе действительно
 * что-то лежит. Без этого предпросмотр пугает: в вернувшейся выгрузке пустых
 * ячеек всегда много (у половины сотрудников нет адреса или IBAN), и человек
 * читает «будет стёрто в 40 строках» там, где не пропадёт ничего.
 *
 * Правит массив на месте: строки предпросмотра — те же объекты, что уйдут в
 * запись, и расхождение между показанным и записанным недопустимо.
 */
export function pruneCleared(
  rows: { record_id?: string; cleared?: string[] }[],
  current: Map<string, Record<string, unknown>>,
): void {
  for (const row of rows) {
    if (!row.cleared) continue;
    const now = row.record_id ? current.get(row.record_id) : undefined;
    if (!now) {
      delete row.cleared; // новой записи стирать нечего
      continue;
    }
    const real = row.cleared.filter((key) => {
      const value = now[key];
      // 0 и false — значения, а не пустота: их стирание настоящее.
      return value !== undefined && value !== null && value !== "";
    });
    if (real.length) row.cleared = real;
    else delete row.cleared;
  }
}
