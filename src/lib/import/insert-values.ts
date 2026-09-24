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
import { normalizeIban, normalizeSvNumber, normalizeTaxId } from "@/lib/personnel/ids";
import { licenceCountryCode, parseLicenceCategories } from "@/lib/personnel/licence";
import type { EmployeeCandidate, FuelCardCandidate, VehicleCandidate } from "./schema";

type Values = Record<string, unknown>;

/** Кладёт пару в объект, только если значение действительно есть. */
function put(out: Values, key: string, value: unknown) {
  if (value === undefined || value === null) return;
  if (typeof value === "string" && !value.trim()) return;
  out[key] = typeof value === "string" ? value.trim() : value;
}

export function employeeValues(orgId: string, r: EmployeeCandidate, fullName: string): Values {
  const out: Values = { organization_id: orgId, full_name: fullName };
  put(out, "first_name", r.first_name);
  put(out, "last_name", r.last_name);
  put(out, "employee_code", r.employee_code);
  put(out, "phone", r.phone);
  put(out, "email", r.email);
  put(out, "address", r.address);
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
  put(out, "consumption_norm", r.consumption_norm);
  put(out, "monthly_limit_liters", r.monthly_limit_liters);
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
