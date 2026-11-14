// Стирание сотрудника по ст. 17 DSGVO — что держит строку и что из неё
// вычищается. Без I/O: оба списка сверяет тест со схемой из миграций
// (erasure.test.ts), и новая колонка или новая ссылка на сотрудника без решения
// здесь роняет тесты, а не проходит мимо стирания молча.
import { DSGVO_DELETED_REASON } from "@/lib/reports/people";

/**
 * Ссылки на сотрудника, из-за которых строку нельзя удалить — только обезличить.
 *
 * Два рода причин:
 *  • `restrict` — внешний ключ не даст удалить строку: без счётчика удаление
 *    упиралось в ключ, и запрос по ст. 17 падал «Ошибка» (ночной аудит 27.09, H2);
 *  • `journal` — ключ `on delete set null`, но строка — запись append-only
 *    журнала: удаление человека стёрло бы в ней «кому выдали / кто сдал», то
 *    есть испортило бы доказательство, которое фирма хранит 10 лет.
 */
export const ERASURE_KEEP_REFS: readonly { table: string; column: string; why: "restrict" | "journal" }[] = [
  { table: "vehicle_handovers", column: "to_employee_id", why: "restrict" },
  { table: "vehicle_handovers", column: "from_employee_id", why: "journal" },
  { table: "vehicle_assignments", column: "employee_id", why: "restrict" },
  { table: "fines", column: "driver_id", why: "restrict" },
  { table: "accidents", column: "driver_id", why: "restrict" },
  { table: "staff_briefing_participants", column: "employee_id", why: "restrict" },
  { table: "staff_briefings", column: "hire_employee_id", why: "restrict" },
  { table: "fuel_card_handovers", column: "employee_id", why: "journal" },
  // Учёт рабочего времени (232): § 17 MiLoG, хранение 2 года — каскад его не стирает.
  { table: "worktime_days", column: "employee_id", why: "restrict" },
  { table: "worktime_events", column: "employee_id", why: "restrict" },
  { table: "worktime_employee_months", column: "employee_id", why: "restrict" },
  // Digitaler Fahrzeugschein (283): журнал копий у водителей, append-only на 10 лет.
  { table: "vehicle_dfz_events", column: "employee_id", why: "restrict" },
] as const;

/** Строку удалить нельзя, если хоть одна из ссылок выше есть. */
export function mustKeepEmployeeRow(counts: readonly (number | null | undefined)[]): boolean {
  return counts.some((n) => (n ?? 0) > 0);
}

/**
 * Имя человека, записанное ТЕКСТОМ рядом со ссылкой на него. Обезличивание карточки его не
 * задевает: у штрафа стёртого «Gelöschte Person» рядом стояло бы настоящее имя «как в
 * письме». Решение владельца 14.11.2026 (вопрос 82): при стирании такие имена вычищаются.
 *
 * `link` — колонка-ссылка на сотрудника: по ней строки человека и находятся. У жалобы она
 * `on delete set null`, поэтому чистка идёт ДО удаления строки сотрудника — после него
 * жалобу человека уже не найти.
 *
 * Что остаётся и почему: сами письма и сканы (файлы штрафа, фото жалобы) и сырой текст
 * задания заказчика (`complaints.info_raw`) — это документы фирмы со своим сроком хранения.
 */
export const ERASURE_NAME_TEXTS: readonly { table: string; link: string; column: string }[] = [
  // «Водитель, как написано в письме» (275).
  { table: "fines", link: "driver_id", column: "driver_name" },
  // «Водитель по данным заказчика» (257, имя колонки с 270).
  { table: "complaints", link: "driver_id", column: "client_driver_name" },
] as const;

/**
 * Имена текстом, которые стирание НЕ трогает, — с причиной. Каждая колонка-имя из миграций
 * обязана быть либо в `ERASURE_NAME_TEXTS`, либо здесь — это сверяет тест.
 *
 * Все шесть — подпись под актом: имя подписавшего — часть подписанного документа и хранится
 * вместе с ним (акт передачи, осмотр, ДТП, ведомость инструктажа, Inventur, передача
 * карты). Убрать имя значило бы испортить доказательство, ради которого акт и хранят.
 */
export const NAME_TEXTS_KEPT_ON_ERASURE: Readonly<Record<string, string>> = {
  "vehicle_handover_signatures.signer_name": "подпись под актом передачи машины",
  "vehicle_damage_signatures.signer_name": "подпись под актом осмотра повреждений",
  "accident_signatures.signer_name": "подпись под Unfallbericht",
  "staff_briefing_participants.signer_name": "подпись в ведомости инструктажа",
  "inventory_count_signatures.signer_name": "подпись под протоколом Inventur",
  "fuel_card_handovers.company_signer_name": "подпись фирмы под передачей топливной карты",
};

/** Имя в карточке после обезличивания (ст. 17 DSGVO): по нему другие экраны узнают стёртого человека. */
export const ERASED_EMPLOYEE_NAME = "Gelöschte Person";

/**
 * Что пишется в строку при обезличивании. Каждая колонка `employees` обязана
 * быть либо здесь, либо в `EMPLOYEE_COLUMNS_KEPT_ON_ERASURE` — это сверяет тест.
 */
export function erasedEmployeePatch(actorId: string, now: string): Record<string, unknown> {
  return {
    full_name: ERASED_EMPLOYEE_NAME,
    first_name: "",
    last_name: "",
    employee_code: null,
    phone: "",
    // Контактная почта (178) — личные данные, до 27.09 переживала стирание (S3-M3).
    email: "",
    address: "",
    // Анкета (215): адрес тремя полями, данные рождения, пол, гражданство —
    // называют человека прямо или вместе с датой рождения. Probezeit и вторая
    // работа — его трудовые обстоятельства; численность прошлых лет от них не
    // зависит, держать незачем.
    address_street: "",
    address_postal_code: "",
    address_city: "",
    birth_name: "",
    birth_place: "",
    gender: null,
    nationality: null,
    probation: null,
    probation_months: null,
    other_employment: null,
    other_employment_marginal: null,
    birth_date: null,
    tax_id: "",
    social_security_number: "",
    health_insurance: "",
    // Код кассы (210) — тот же факт, что текст; триггер базы и сам обнулил бы его
    // вслед за текстом, пишем явно.
    health_insurer_code: null,
    personengruppe: null,
    iban: "",
    notes: "",
    photo_path: null,
    licence_categories: [],
    licence_country: null,
    children_count: null,
    // Маршрут и километры от дома до депо — косвенно адрес.
    route_type: null,
    extra_km: null,
    // Отметки приёма хранят автора и время — это уже не про стёртого, но и не нужно.
    onboarding: {},
    // Время первых отметок (205) — туда же; триггер базы очищает его и сам по archive_reason.
    onboarding_first_marks: {},
    user_id: null,
    // Отметка «сам удалил аккаунт» (273) — след события о стёртом человеке, туда же.
    account_self_deleted_at: null,
    is_active: false,
    archived_at: now,
    archived_by: actorId,
    archive_reason: DSGVO_DELETED_REASON,
  };
}

/**
 * Колонки, которые остаются: служебные, и то, без чего не сходятся учёт и
 * отчёты за прошлые периоды (среднегодовая численность PQ-KEP по датам и виду
 * занятости, отпускной расчёт закрытых лет). Ни одна из них сама по себе
 * человека не называет.
 */
export const EMPLOYEE_COLUMNS_KEPT_ON_ERASURE = [
  "id",
  "organization_id",
  "created_at",
  "updated_at",
  "is_driver",
  "employment_type",
  "job_role",
  "is_flex",
  "employed_since",
  "employed_until",
  "internship_started_on",
  // С какого дня в должности (200) — такая же служебная дата, как начало
  // работы: человека не называет, а первый год темы 8 считается по ней.
  "job_role_since",
  "termination_type",
  "vacation_days_per_year",
  "vacation_days_adjustment",
  "vacation_adjustment_year",
  "vacation_prorated",
  // Marktzugang (210): частная страховка, агентство Leiharbeit, часы в неделю —
  // человека не называют, а численность прошлых лет по категориям для
  // Eigenerklärung PQ-KEP без них не сходится.
  "private_insured",
  "agency_name",
  "weekly_hours",
] as const;

/**
 * Вход человека в фирму при стирании (стыки 28.09, п. 3). Вход — ответ
 * `close_access_on_dismissal` (197): для уволенного — после попытки закрыть,
 * для действующего — проверка без изменений.
 *  • `none`    — открытого входа нет или он не про эту карточку (другая
 *                действующая карточка того же аккаунта, провайдер, владелец —
 *                их вход кадрами не закрывается и в списке уволенных их нет);
 *  • `close`   — уволенному вход закрыт (или будет закрыт);
 *  • `blocked` — уволенному закрыть не вышло: стирание отказывает, иначе
 *                аккаунт остался бы открытым и пропал бы из напоминаний;
 *  • `stays`   — действующий сотрудник с открытым входом: вход останется.
 */
export type ErasureAccessPlan = "none" | "close" | "blocked" | "stays";

export function erasureAccessPlan(dismissed: boolean, status: string): ErasureAccessPlan {
  if (dismissed) {
    if (status === "closed" || status === "will_close") return "close";
    if (status === "last_admin" || status === "held" || status === "error" || status === "not_found") return "blocked";
    return "none";
  }
  // Действующему функция отвечает «что будет при увольнении»: will_close,
  // last_admin и owner — открытый вход в фирму, который стирание оставит.
  if (status === "will_close" || status === "last_admin" || status === "owner") return "stays";
  return "none";
}
