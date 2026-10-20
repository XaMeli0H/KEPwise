// Явный список колонок карточки сотрудника вместо `select("*")` (спек 01.10,
// «Карточка сотрудника»).
//
// Зачем: `*` тащил в страницу всё, что когда-либо добавят в `employees`, — и
// данные, которых экран не показывает. А обратная ошибка — колонку забыли —
// раньше была бы тихим `undefined` (`vacation_prorated` → считался бы `true`).
// Поэтому тип строки выводится из этого же списка: страница, обратившаяся к
// колонке не из списка, не собирается (`tsc`), а не показывает пустоту.
//
// Старой колонки `address` (одной строкой) здесь нет намеренно: с 215 код её не
// читает — адрес тремя полями. `route_type` («через депо / сразу домой») убран
// из карточки 15.10 — колонка в базе осталась, экран её не читает.
import type { Employee } from "@/types/database";

export const EMPLOYEE_CARD_COLUMN_LIST = [
  "id",
  "organization_id",
  "created_at",
  "full_name",
  "first_name",
  "last_name",
  "employee_code",
  "photo_path",
  "user_id",
  "is_active",
  "is_driver",
  "job_role",
  "is_flex",
  "employment_type",
  "extra_km",
  "phone",
  "email",
  // Анкета (215)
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
  // Кадровые номера
  "tax_id",
  "social_security_number",
  "health_insurance",
  "private_insured",
  "personengruppe",
  "iban",
  "children_count",
  "licence_categories",
  "licence_country",
  // Даты и уход
  "birth_date",
  "internship_started_on",
  "employed_since",
  "employed_until",
  "termination_type",
  "archived_at",
  "archive_reason",
  // Человек сам удалил аккаунт (273) — строка в секции доступа
  "account_self_deleted_at",
  // Отпуск
  "vacation_days_per_year",
  "vacation_prorated",
  // Приём
  "onboarding",
  "onboarding_first_marks",
  "notes",
] as const satisfies readonly (keyof Employee)[];

export type EmployeeCardColumn = (typeof EMPLOYEE_CARD_COLUMN_LIST)[number];

/** Строка карточки: ровно те колонки, что выбраны, — обязательные, без `?`. */
export type EmployeeCardRow = { [K in EmployeeCardColumn]-?: Exclude<Employee[K], undefined> };

export const EMPLOYEE_CARD_COLUMNS = EMPLOYEE_CARD_COLUMN_LIST.join(", ");
