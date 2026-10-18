// src/lib/platform/limits.ts — потолки тарифов, от которых зависит стабильность.
//
// Значения — по публичным страницам тарифов на дату сверки; при смене тарифа
// правятся здесь (константы, не таблица: меняются раз в год). Что меряем сами
// (`measured: true`), экран показывает полосой; остальное — цифрой и ссылкой
// «смотреть в дашборде»: egress, bandwidth и MAU без внешних API не измерить.
//
// С 24.09 оба тарифа платные (перенос на аккаунт компании), и смысл цифр
// изменился: на бесплатных тарифах это были СТЕНЫ — база перестаёт принимать,
// крон не разворачивается. На платных перерасход тарифицируется, а не
// отключает. Поэтому у Vercel убраны CPU-часы и вызовы функций: на Pro это не
// потолки, а расход из ежемесячного кредита 20 $ — про него говорит подпись
// `noteKey`, а следить за ним надо в дашборде, не полосой на экране.

export const LIMITS_VERIFIED_ON = "2026-09-24";

export type LimitUnit = "bytes" | "count" | "hours";

export interface PlanLimit {
  key: string;
  /** Ключ i18n подписи. */
  labelKey: string;
  value: number;
  unit: LimitUnit;
  /** Меряем сами (полоса) или нет (только цифра). */
  measured: boolean;
  /** Период лимита: месяц или всегда. */
  perMonth?: boolean;
}

export interface Plan {
  key: "supabase" | "vercel";
  name: string;
  dashboardUrl: string;
  /** Ключ i18n подписи под карточкой: чего цифры не показывают. */
  noteKey?: string;
  limits: PlanLimit[];
}

const TB = 1024 ** 4;
const GB = 1024 ** 3;
const MB = 1024 ** 2;

export const PLANS: Plan[] = [
  {
    key: "supabase",
    name: "Supabase Pro",
    dashboardUrl: "https://supabase.com/dashboard/project/qzqvvldtyhbsuvkwfatg/settings/billing/usage",
    limits: [
      { key: "db_bytes", labelKey: "loadLimitDb", value: 8 * GB, unit: "bytes", measured: true },
      { key: "storage_bytes", labelKey: "loadLimitStorage", value: 100 * GB, unit: "bytes", measured: true },
      { key: "egress_bytes", labelKey: "loadLimitEgress", value: 250 * GB, unit: "bytes", measured: false, perMonth: true },
      { key: "mau", labelKey: "loadLimitMau", value: 100_000, unit: "count", measured: false, perMonth: true },
      // Предел соединений даёт сама база (`max_connections`), а не тариф: он
      // зависит от размера машины и меняется при переходе Nano → Micro.
      { key: "connections", labelKey: "loadLimitConnections", value: 0, unit: "count", measured: true },
    ],
  },
  {
    key: "vercel",
    name: "Vercel Pro",
    dashboardUrl: "https://vercel.com/kepwise/kepwise/usage",
    noteKey: "loadVercelCredit",
    limits: [
      { key: "bandwidth_bytes", labelKey: "loadLimitBandwidth", value: 1 * TB, unit: "bytes", measured: false, perMonth: true },
      { key: "cdn_requests", labelKey: "loadLimitCdnRequests", value: 1_000_000, unit: "count", measured: false, perMonth: true },
      // 100 на проект на любом тарифе; платный меняет не число, а частоту:
      // на Hobby крон разрешён раз в сутки и с точностью ±59 минут, на Pro —
      // раз в минуту и по минутам.
      { key: "crons", labelKey: "loadLimitCrons", value: 100, unit: "count", measured: true },
    ],
  },
];

/** Сколько кронов занято в vercel.json — сверяется тестом с самим файлом. */
export const CRONS_USED = 10;

export type Level = "ok" | "warn" | "crit";

/** Доля от нормы → уровень (решение владельца 13.09): 75 % жёлтый, 90 % красный. */
export function usageLevel(used: number, limit: number): Level {
  if (limit <= 0) return "ok";
  const share = used / limit;
  if (share >= 0.9) return "crit";
  if (share >= 0.75) return "warn";
  return "ok";
}

/**
 * Нормы (правый край полосы). Всё на экране «Нагрузка» — полоска слева
 * направо до нормы, цвет по usageLevel.
 */
export const NORMS = {
  /** p95 перехода по клику внутри приложения, мс. */
  navMs: 1500,
  /**
   * p95 открытия приложения с нуля (иконка на экране «Домой», новая вкладка): код
   * приложения грузится целиком, сервер может «проснуться». Мерить его нормой
   * перехода нельзя — стартовая страница («Автопарк») краснела от холодных
   * запусков, хотя переходы на неё шли за 40 мс (02.10).
   */
  openMs: 3000,
  /** Промахи кэша базы: 5 % — норма, выше плохо. */
  cacheMiss: 0.05,
  /** p95 круга «функция → база», мс. */
  dbRoundtripMs: 200,
} as const;

/**
 * Меньше этого числа замеров — цифру не красим. p95 на трёх замерах это просто
 * худший из трёх: один переход, сделанный на слабом 5G или с телефона, который
 * человек убрал в карман, рисовал красную полосу на здоровом приложении.
 */
export const MIN_PERF_SAMPLES = 20;

export function navLevel(p95: number | null): Level {
  return p95 == null ? "ok" : usageLevel(p95, NORMS.navMs);
}

export function formatBytes(n: number, locale = "de"): string {
  // Терабайты появились с платным тарифом: 1 ТБ трафика Vercel без этой ветки
  // читался бы как «1024 GB».
  if (n >= TB) return `${(n / TB).toLocaleString(locale, { maximumFractionDigits: 2 })} TB`;
  if (n >= GB) return `${(n / GB).toLocaleString(locale, { maximumFractionDigits: 2 })} GB`;
  if (n >= MB) return `${(n / MB).toLocaleString(locale, { maximumFractionDigits: 1 })} MB`;
  return `${Math.round(n / 1024).toLocaleString(locale)} KB`;
}
