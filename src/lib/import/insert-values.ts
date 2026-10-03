// src/lib/import/insert-values.ts — что именно импорт кладёт в базу.
//
// Правило одно: **пишем только то, что было в файле**. Колонки, которых человек
// не заполнил, не упоминаем вовсе — их закроет значение по умолчанию из
// миграции. Так у каждого умолчания один хозяин (схема), а не два, и импорт
// физически не может выдумать данные.
//
// Поводом стал табельный номер: импорт собирал его из имени
// («Ilie Zastinceanu» → «ILIEZASTINCE») и в карточке это выглядело настоящим.
// Той же породы были «последнее ТО = текущий пробег» (машина выглядела только
// что обслуженной) и «поставщик = Hoyer» у любой карты.
//
// Без I/O, поэтому инвариант проверяется тестом, а не глазами.
import { normalizeMakeModel } from "@/lib/fleet/make-normalize";
import { isJobRole } from "@/lib/personnel/job-roles";
import { normalizeIban, normalizeSvNumber, normalizeTaxId, normalizePersonengruppe } from "@/lib/personnel/ids";
import { licenceCountryCode, parseLicenceCategories } from "@/lib/personnel/licence";
import { splitAddressLine } from "@/lib/personnel/address";
import { normalizePersonnelFields, type PersonnelFields } from "@/lib/personnel/personnel-fields";
import { clearPatch } from "./clearing";
import type { EmployeeCandidate, FuelCardCandidate, VehicleCandidate } from "./schema";

type Values = Record<string, unknown>;

/** Кладёт пару в объект, только если значение действительно есть. */
function put(out: Values, key: string, value: unknown) {
  if (value === undefined || value === null) return;
  if (typeof value === "string" && !value.trim()) return;
  out[key] = typeof value === "string" ? value.trim() : value;
}

/** Поля анкеты (215), которые ходят через файл. Schwerbehinderung — нет. */
const PERSONNEL_FILE_KEYS = [
  "address_street",
  "address_postal_code",
  "address_city",
  "birth_name",
  "birth_place",
  "gender",
  "nationality",
  "weekly_hours",
  "probation",
  "probation_months",
  "other_employment",
  "other_employment_marginal",
] as const satisfies readonly (keyof PersonnelFields & keyof EmployeeCandidate)[];

export function employeeValues(orgId: string, r: EmployeeCandidate, fullName: string): Values {
  const out: Values = { organization_id: orgId, full_name: fullName };
  put(out, "first_name", r.first_name);
  put(out, "last_name", r.last_name);
  put(out, "employee_code", r.employee_code);
  put(out, "phone", r.phone);
  put(out, "email", r.email);
  // Старый адрес одной строкой (колонка «Anschrift» до 215, ИИ-разбор) в базу
  // больше не пишется: он разбирается и переписывает ВСЕ ТРИ поля адреса —
  // даже пустыми PLZ и Ort, если строка не разобралась. Иначе неразобранная
  // строка легла бы в улицу рядом со старыми PLZ/Ort другого адреса.
  const legacy = r.address?.trim() ? splitAddressLine(r.address) : null;
  if (legacy) {
    out.address_street = legacy.street;
    out.address_postal_code = legacy.postalCode;
    out.address_city = legacy.city;
  }
  // Поля анкеты — тем же приведением, что и карточка (normalizePersonnelFields):
  // чужое значение — «не указано», зависимые поля без своего «да» — пусто.
  // Только то, что есть в файле: отсутствующий ключ колонку не трогает.
  const personnel = normalizePersonnelFields(
    Object.fromEntries(
      PERSONNEL_FILE_KEYS.filter((k) => r[k] !== undefined && !(legacy && k.startsWith("address_"))).map((k) => [k, r[k]]),
    ),
  );
  for (const [key, value] of Object.entries(personnel)) put(out, key, value);
  put(out, "birth_date", r.birth_date);
  put(out, "employed_since", r.employed_since);
  put(out, "internship_started_on", r.internship_started_on);
  put(out, "employment_type", r.employment_type);
  // Должность вне списка — не наша, лучше дефолт схемы, чем чужое значение.
  if (isJobRole(r.job_role)) out.job_role = r.job_role;
  put(out, "is_flex", r.is_flex);
  // Маршрут и километры вне тура (159). `put` пропускает только undefined и
  // null, поэтому ноль километров доезжает до базы как ноль.
  put(out, "route_type", r.route_type);
  put(out, "extra_km", r.extra_km);
  put(out, "vacation_days_per_year", r.vacation_days_per_year);
  put(out, "vacation_prorated", r.vacation_prorated);
  put(out, "notes", r.notes);
  // Кадровые номера приводим к каноническому виду теми же функциями, что и
  // форма карточки: в базе они лежат нормализованными.
  put(out, "tax_id", r.tax_id && normalizeTaxId(r.tax_id));
  put(out, "social_security_number", r.social_security_number && normalizeSvNumber(r.social_security_number));
  put(out, "health_insurance", r.health_insurance);
  // Нецифровое значение — как есть: ячейку уже подсветила проверка (looksWrong),
  // а пустое вместо него молча потеряло бы то, что человек написал.
  put(out, "personengruppe", r.personengruppe && (normalizePersonengruppe(String(r.personengruppe)) ?? String(r.personengruppe)));
  put(out, "iban", r.iban && normalizeIban(r.iban));
  put(out, "children_count", r.children_count);
  // Категории приводим тем же разбором, что и форма: в файле их пишут как
  // придётся — «B,C1E», «B / CE», «b ce».
  put(out, "licence_categories", r.licence_categories && parseLicenceCategories(r.licence_categories));
  // Непонятая страна («Rumänien») не пишется вовсе — но и строку не роняет:
  // остальные поля сотрудника верны, а страну человек допишет в карточке.
  put(out, "licence_country", r.licence_country && licenceCountryCode(r.licence_country));
  return out;
}

export function vehicleValues(orgId: string, r: VehicleCandidate, fleet: string): Values {
  // Госномер not null и без умолчания — единственное поле, которое подставляем
  // из ярлыка строки: без него машину вообще не завести.
  const out: Values = { organization_id: orgId, plate_number: (r.plate_number || fleet).trim() };
  // «MB Sprinter» в колонке марки → Mercedes-Benz + Sprinter: логотип и
  // справочник живут по каноническому написанию (make-normalize).
  const mm = normalizeMakeModel(r.make, r.model);
  put(out, "make", r.make ? mm.make : r.make);
  put(out, "model", mm.model || r.model);
  put(out, "year", r.year);
  put(out, "vin", r.vin);
  put(out, "tank_liters", r.tank_liters);
  put(out, "adblue_tank_liters", r.adblue_tank_liters);
  put(out, "battery_kwh", r.battery_kwh);
  put(out, "vehicle_type", r.vehicle_type);
  put(out, "vehicle_class", r.vehicle_class);
  put(out, "fuel_type", r.fuel_type);
  put(out, "current_odometer", r.current_odometer);
  put(out, "last_service_odometer", r.last_service_odometer);
  put(out, "service_interval_km", r.service_interval_km);
  // Статус: если в файле не сказано — «активна». Умолчание схемы («на базе»)
  // здесь неверно: машины заводят файлом, чтобы они сразу поехали.
  out.status = r.status ?? "active";
  put(out, "avg_fuel_consumption", r.avg_fuel_consumption);
  put(out, "avg_kwh_consumption", r.avg_kwh_consumption);
  put(out, "avg_adblue_consumption", r.avg_adblue_consumption);
  put(out, "postal_code", r.postal_code);
  put(out, "in_fleet_since", r.in_fleet_since);
  put(out, "trim", r.trim);
  put(out, "has_fire_extinguisher", r.has_fire_extinguisher);
  put(out, "has_cargo_net", r.has_cargo_net);
  put(out, "has_blaue_mappe", r.has_blaue_mappe);
  put(out, "has_warning_triangle", r.has_warning_triangle);
  put(out, "has_first_aid_kit", r.has_first_aid_kit);
  put(out, "has_hand_truck", r.has_hand_truck);
  put(out, "has_safety_shoes", r.has_safety_shoes);
  put(out, "has_safety_vest", r.has_safety_vest);
  return out;
}

/**
 * Патч обновления сотрудника из вернувшейся выгрузки — те же колонки и та же
 * нормализация, что у вставки. Отдельный список полей в ветке обновления уже
 * разъехался однажды молча: почта (178) доезжала до новой карточки, но правка
 * почты в файле пропадала без следа. Теперь список один.
 */
export function employeeUpdatePatch(r: EmployeeCandidate, fullName: string): Values {
  const patch = employeeValues("", r, fullName);
  delete patch.organization_id;
  return patch;
}

/**
 * Патч обновления машины. Отличия от вставки осознанные:
 * - `current_odometer` колонкой не пишем — это производная журнала (157), число
 *   уходит точкой пробега;
 * - госномер — только из самой колонки, без подстановки ярлыка строки;
 * - статус — только если он в файле: умолчание «активна» хорошо для новой машины,
 *   а у существующей оно молча вывело бы её из ремонта.
 */
export function vehicleUpdatePatch(r: VehicleCandidate): Values {
  const patch = vehicleValues("", r, r.plate_number ?? "");
  delete patch.organization_id;
  delete patch.current_odometer;
  delete patch.plate_number;
  delete patch.status;
  put(patch, "plate_number", r.plate_number);
  put(patch, "status", r.status);
  return patch;
}

const hasValue = (v: unknown) => v !== undefined && v !== null && v !== "";

/**
 * Что строка файла обязана СТЕРЕТЬ, хотя ячейки не пусты. updateRow выбрасывает
 * из патча пустое ("" и null), поэтому такие значения идут очисткой:
 * - старая колонка «Anschrift» не разобралась — PLZ и Ort пустые (все три поля
 *   адреса переписываются строкой целиком);
 * - «нет» у Probezeit или второй работы — месяцы и «geringfügig» снимаются, как
 *   в карточке.
 */
function employeeForcedClears(r: EmployeeCandidate, patch: Values): Record<string, "" | null> {
  const out: Record<string, "" | null> = {};
  for (const key of ["address_street", "address_postal_code", "address_city"]) {
    if (patch[key] === "") out[key] = "";
  }
  if (r.probation === false) out.probation_months = null;
  if (r.other_employment === false) out.other_employment_marginal = null;
  return out;
}

/**
 * Очистка при обновлении строки сотрудника: опустевшие ячейки вернувшейся
 * выгрузки (clearPatch) и вынужденные очистки строки. Ключ, которому файл
 * тут же даёт значение, не стирается.
 */
export function employeeRowClears(
  r: EmployeeCandidate,
  patch: Values,
): Record<string, "" | null | readonly string[]> {
  const out: Record<string, "" | null | readonly string[]> = {
    ...clearPatch("employees", r.cleared ?? []),
    ...employeeForcedClears(r, patch),
  };
  for (const key of Object.keys(out)) if (hasValue(patch[key])) delete out[key];
  return out;
}

/**
 * Каким станет право отпуска после записи строки: число из патча, `null` — если
 * ячейку опустошили (очистка), `undefined` — файл право не трогает. По нему
 * импорт решает, снимать ли прошлые годы (entitlement-snapshot.ts), — как
 * карточка, которая снимает и при смене на «не указано».
 */
export function entitlementFromRow(
  patch: Values,
  clears: Record<string, unknown>,
): number | null | undefined {
  const v = patch.vacation_days_per_year;
  if (typeof v === "number") return v;
  return "vacation_days_per_year" in clears ? null : undefined;
}

/**
 * Колонки листа, которые пишутся НЕ патчем строки, а своей дорогой — и где
 * именно. Сторож `insert-values.test.ts` требует, чтобы каждая колонка шаблона
 * была либо в патче, либо здесь: новая колонка, забытая в ветке обновления,
 * уронит тест, а не пропадёт молча у клиента.
 */
export const EMPLOYEE_SIDE_COLUMNS = {
  record_id: "ключ строки",
  tour_number: "import.ts attachTours — туры водителя (tours.assigned_employee_id)",
  vehicle_ref: "import.ts assignVehicles — машина следует за водителем",
} as const;

export const VEHICLE_SIDE_COLUMNS = {
  record_id: "ключ строки",
  current_odometer: "import.ts writeVehicleOdometer — точка журнала пробега",
  driver_ref: "import.ts setVehicleDriver / вставка — закрепление водителя",
  tour_number: "производная от водителя; тур закрепляют в листе сотрудников",
  tuv_until: "import.ts saveTuv — документ tuv_hu",
  warranty_until: "import.ts saveWarranty — документ warranty",
  insurer: "import.ts saveInsurance — реестр полисов",
  policy_number: "import.ts saveInsurance",
  insurance_kind: "import.ts saveInsurance",
  insurance_until: "import.ts saveInsurance",
  deductible: "import.ts saveInsurance",
  premium: "import.ts saveInsurance — ступень взноса",
  premium_period: "import.ts saveInsurance — ступень взноса",
} as const;

/**
 * Норма и лимит карты из файла. 0 — «нормы/лимита нет», как в форме (`cardPositiveOrNull`):
 * схема (080) требует `> 0`, и ноль из файла падал строкой «не сошлись даты». Пустая ячейка —
 * undefined (ничего не пишем); 0 — null. При обновлении null идёт в очистку поля
 * (`cardAmountClears`), а не отбрасывается: 0 в ячейке — явное «убрать норму».
 */
export function cardAmountFromFile(value: number | null | undefined): number | null | undefined {
  if (value == null) return undefined;
  return value === 0 ? null : value;
}

/** Поля карты, которые файл обнуляет явным 0 — для очистки при обновлении строки. */
export function cardAmountClears(r: Pick<FuelCardCandidate, "consumption_norm" | "monthly_limit_liters">): Record<string, null> {
  const out: Record<string, null> = {};
  if (r.consumption_norm === 0) out.consumption_norm = null;
  if (r.monthly_limit_liters === 0) out.monthly_limit_liters = null;
  return out;
}

export function cardValues(
  orgId: string,
  r: FuelCardCandidate,
  cardNumber: string,
  holderId?: string,
): Values {
  const out: Values = { organization_id: orgId, card_number: cardNumber };
  put(out, "provider", r.provider);
  put(out, "fuel_type", r.fuel_type);
  put(out, "valid_until", r.valid_until);
  put(out, "status", r.status);
  put(out, "consumption_norm", cardAmountFromFile(r.consumption_norm));
  put(out, "monthly_limit_liters", cardAmountFromFile(r.monthly_limit_liters));
  put(out, "current_holder_id", holderId);
  put(out, "note", r.note);
  return out;
}

/**
 * Поля полиса из строки листа машин. Полис живёт в реестре страховок
 * (`insurance_policies`), а в файле стоит рядом с машиной — как ТÜV, иначе он
 * не переживёт круг «выгрузка → Excel → загрузка».
 *
 * Имена приходится переводить: `insurer` → `insurer`, `policy_number` →
 * `policy_number`, `insurance_until` → `expires_on`. Вид полиса в файле назван
 * коротко («vollkasko»), а в реестре — полным немецким именем с приставкой
 * `kfz_`: там же лежат виды, к машинам отношения не имеющие.
 *
 * Пустой объект значит, что про страховку в файле не сказано ничего, — тогда
 * полис не трогаем вовсе. Цена сюда не попадает: она ступень истории взносов,
 * отдельной строкой, см. premiumFromRow.
 */
const POLICY_KIND: Record<string, string> = {
  haftpflicht: "kfz_haftpflicht",
  teilkasko: "kfz_teilkasko",
  vollkasko: "kfz_vollkasko",
};

export function policyValues(r: VehicleCandidate): Values {
  const out: Values = {};
  put(out, "insurer", r.insurer);
  put(out, "policy_number", r.policy_number);
  put(out, "expires_on", r.insurance_until);
  put(out, "deductible", r.deductible);
  if (r.insurance_kind && POLICY_KIND[r.insurance_kind]) {
    out.kind = POLICY_KIND[r.insurance_kind];
  }
  return out;
}

/**
 * Взнос из строки файла. В реестре цена — не поле полиса, а история: каждое
 * подорожание отдельной ступенью. Из файла мы знаем только текущую цену,
 * поэтому дату начала ставит вызывающий (день загрузки), а здесь решается
 * лишь то, есть ли что записывать.
 */
export function premiumFromRow(r: VehicleCandidate): { amount: number; period: string } | null {
  if (r.premium == null) return null;
  return { amount: r.premium, period: r.premium_period ?? "year" };
}
