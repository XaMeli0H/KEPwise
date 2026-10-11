// src/lib/fuel-audit/audit-settings.ts — пороги аудита топлива: умолчания и разбор строки.
//
// Строка `fuel_audit_settings` создаётся только при первом сохранении (решение 20):
// у большинства организаций её нет вовсе, а у ранних она заполнена наполовину. Значит
// разбор — не формальность, а главный путь исполнения, и он обязан отдавать полный
// набор порогов всегда.
//
// Почему мусор заменяется умолчанием, а не пробрасывается: NaN в пороге не падает и
// не пишет в лог — `liters < NaN` просто всегда ложь. Движок замолчал бы на всём
// парке при зелёных тестах и исправном экране, и заметили бы это по отсутствию
// находок через месяц. Умолчание в худшем случае даёт находку не по той границе —
// это видно и обсуждаемо.
export type RuleWeights = { hard: number; soft: number; info: number };

export type AuditSettings = {
  /** A1: две заправки одной карты подряд внутри этого числа часов. */
  a1Hours: number;
  /** A2: доля бака, выше которой залив невозможен физически. */
  a2TankPercent: number;
  /** A3: литров меньше этого — «на глазок», не заправка. */
  a3MinLiters: number;
  /** A6: рабочее окно, «ЧЧ:ММ» в поясе организации. */
  a6From: string;
  a6To: string;
  /** A4: рабочие дни недели, 1 = понедельник … 7 = воскресенье (как в ISO и Postgres). */
  workDays: number[];
  /** P: коридор правдоподобия расхода — детектор мусора, а не норма (решение 23). */
  plausibleMin: number;
  plausibleMax: number;
  /** N: допуск к норме машины, % (решение 23; тот же порог читает «Учёт по машинам», решение 32). */
  normTolerancePercent: number;
  /** P: короткие интервалы не считаем — телематика делает из них шум (решение 33). */
  pMinDays: number;
  pMinKm: number;
  /** K (фаза 4): допуск факта пробега к ожиданию, %. */
  kmTolerancePercent: number;
  /** A11 (фаза 5): меньше машин в группе — сравнение с группой не имеет смысла. */
  groupMinSize: number;
  /** Рейтинг (§ 5.6): вклад одной находки в счёт объекта. */
  ruleWeights: RuleWeights;
  /** Первый месяц аудита, «2026-09»; null — с начала данных (§ 3.2). */
  auditStartMonth: string | null;
  /** false — фирма без счетов Hoyer: шаг «Счета» месяца не показывается (решение 13). */
  reconcileInvoices: boolean;
};

export const DEFAULT_AUDIT_SETTINGS: AuditSettings = {
  a1Hours: 6,
  a2TankPercent: 100,
  a3MinLiters: 15,
  a6From: "05:00",
  a6To: "19:00",
  workDays: [1, 2, 3, 4, 5, 6],
  plausibleMin: 5,
  plausibleMax: 35,
  normTolerancePercent: 15,
  pMinDays: 7,
  pMinKm: 200,
  kmTolerancePercent: 15,
  // Шесть — наименьшая группа, где сравнение вообще что-то ловит: по Тьюки на 4–5
  // машинах верхний квартиль совпадает с самой прожорливой, и граница ей не по зубам.
  groupMinSize: 6,
  ruleWeights: { hard: 3, soft: 1, info: 0 },
  auditStartMonth: null,
  reconcileInvoices: true,
};

/** Время из колонки `time` приходит как «05:00:00»; сравнение ведём по «ЧЧ:ММ». */
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

/**
 * Порог, у которого ноль бессмыслен: бак в 0 %, окно в 0 часов, группа из 0 машин,
 * коридор расхода от 0. Такие значения не выключают правило, а ломают его — поэтому
 * мусор здесь подменяется умолчанием. numeric из PostgREST приходит числом, а через
 * jsonb и формы — строкой; «15» и 15 обязаны дать один порог.
 */
function threshold(value: unknown, fallback: number): number {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value.trim()) : Number.NaN;
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/**
 * Порог, у которого ноль — ЗАКОННЫЙ выбор человека, а не мусор. «Допуск к норме 0 %»
 * значит «ловить любой перерасход», «мелкий долив 0 л» — «не считать доливы мелкими»,
 * «минимальный отрезок 0» — «проверять правдоподобие на любом интервале». База такие
 * значения принимает (check `>= 0` в 158), форма их сохраняет и показывает — и если бы
 * разбор подменял их умолчанием, человек видел бы в поле свой ноль, а правила считали
 * бы по 15 %. Настройка, которая молча не действует, хуже настройки, которой нет.
 */
function nonNegative(value: unknown, fallback: number): number {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value.trim()) : Number.NaN;
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/** Вес правила, как и допуск, законно равен нулю: info в рейтинг не идёт. */
const weight = nonNegative;

function time(value: unknown, fallback: string): string {
  return typeof value === "string" && TIME_RE.test(value.trim()) ? value.trim().slice(0, 5) : fallback;
}

/**
 * Список дней чиним целиком, а не по элементам: «вторник и суббота», собранные из
 * мусора, — это выдумка, по которой человек получит находки без объяснения. Умолчание
 * он хотя бы видит на экране настроек.
 */
function workDays(value: unknown, fallback: number[]): number[] {
  if (!Array.isArray(value) || value.length === 0) return [...fallback];
  const days = value.map((d) => (typeof d === "number" ? d : Number(d)));
  const valid = days.every((d) => Number.isInteger(d) && d >= 1 && d <= 7);
  if (!valid) return [...fallback];
  return [...new Set(days)].sort((a, b) => a - b);
}

/** Колонка date («2026-09-01») → «2026-09»; не дата или не месяц → null. */
function startMonth(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const m = /^(\d{4})-(0[1-9]|1[0-2])(-\d{2})?$/.exec(value.trim());
  return m ? `${m[1]}-${m[2]}` : null;
}

/**
 * Настройки из строки базы (snake_case) или из ничего. Возвращает всегда полный набор
 * и всегда СВОИ массив и объект весов: умолчания раздаются всем организациям одного
 * процесса Next, и общий массив означал бы, что правка у одной фирмы меняет пороги у
 * остальных.
 */
export function parseAuditSettings(row: unknown): AuditSettings {
  const d = DEFAULT_AUDIT_SETTINGS;
  if (typeof row !== "object" || row === null || Array.isArray(row)) {
    return { ...d, workDays: [...d.workDays], ruleWeights: { ...d.ruleWeights } };
  }
  const r = row as Record<string, unknown>;
  const rw = typeof r.rule_weights === "object" && r.rule_weights !== null ? (r.rule_weights as Record<string, unknown>) : {};

  return {
    a1Hours: threshold(r.a1_hours, d.a1Hours),
    a2TankPercent: threshold(r.a2_tank_percent, d.a2TankPercent),
    // Ноль здесь — выбор человека, а не мусор: «мелкий долив 0 л» значит «не считать
    // доливы мелкими», «допуск 0 %» — «ловить любой перерасход», «отрезок от 0» —
    // «проверять правдоподобие на любом интервале». База их принимает, форма показывает.
    a3MinLiters: nonNegative(r.a3_min_liters, d.a3MinLiters),
    a6From: time(r.a6_from, d.a6From),
    a6To: time(r.a6_to, d.a6To),
    workDays: workDays(r.work_days, d.workDays),
    plausibleMin: threshold(r.plausible_min, d.plausibleMin),
    plausibleMax: threshold(r.plausible_max, d.plausibleMax),
    normTolerancePercent: nonNegative(r.norm_tolerance_percent, d.normTolerancePercent),
    pMinDays: nonNegative(r.p_min_days, d.pMinDays),
    pMinKm: nonNegative(r.p_min_km, d.pMinKm),
    kmTolerancePercent: nonNegative(r.km_tolerance_percent, d.kmTolerancePercent),
    groupMinSize: threshold(r.group_min_size, d.groupMinSize),
    ruleWeights: {
      hard: weight(rw.hard, d.ruleWeights.hard),
      soft: weight(rw.soft, d.ruleWeights.soft),
      info: weight(rw.info, d.ruleWeights.info),
    },
    auditStartMonth: startMonth(r.audit_start_month),
    reconcileInvoices: typeof r.reconcile_invoices === "boolean" ? r.reconcile_invoices : d.reconcileInvoices,
  };
}

/**
 * Изменились ли ПОРОГИ ПРАВИЛ между прежней строкой настроек и новой. Месяц начала аудита и
 * «счета сверяем» порогами не считаются: на находки они не влияют. Обе стороны идут через
 * `parseAuditSettings`, поэтому сравниваются действующие значения: строки нет — умолчания
 * кода, «05:00:00» и «05:00» — одно время, дни недели — набором, numeric строкой и числом —
 * одно число. По ответу ставится отметка `thresholds_changed_at`, от которой считается
 * заморозка закрытых месяцев (`frozenMonths`).
 */
export function thresholdsChanged(before: unknown, after: unknown): boolean {
  const a = parseAuditSettings(before);
  const b = parseAuditSettings(after);
  const scalars: (keyof AuditSettings)[] = [
    "a1Hours", "a2TankPercent", "a3MinLiters", "plausibleMin", "plausibleMax", "normTolerancePercent",
    "pMinDays", "pMinKm", "kmTolerancePercent", "groupMinSize", "a6From", "a6To",
  ];
  if (scalars.some((k) => a[k] !== b[k])) return true;
  if (a.workDays.join(",") !== b.workDays.join(",")) return true;
  return a.ruleWeights.hard !== b.ruleWeights.hard || a.ruleWeights.soft !== b.ruleWeights.soft
    || a.ruleWeights.info !== b.ruleWeights.info;
}

/**
 * Месяц начала аудита из поля формы → значение колонки date (первое число) либо null.
 * Пусто — null («с начала данных»). Будущий месяц и мусор отвергаются: аудит «с будущего»
 * оставил бы список месяцев пустым без объяснения. `currentMonth` — «ГГГГ-ММ» в поясе
 * организации (вызывающий берёт его из todayIn, не из UTC).
 */
export function parseStartMonthInput(
  raw: unknown,
  currentMonth: string,
): { ok: true; value: string | null } | { ok: false } {
  if (raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "")) {
    return { ok: true, value: null };
  }
  if (typeof raw !== "string") return { ok: false };
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(raw.trim());
  if (!m) return { ok: false };
  const month = `${m[1]}-${m[2]}`;
  return month <= currentMonth ? { ok: true, value: `${month}-01` } : { ok: false };
}
