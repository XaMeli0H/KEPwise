// src/lib/platform/limits.ts — потолки тарифов, от которых зависит стабильность.
//
// Значения — по публичным страницам тарифов на дату сверки; при смене тарифа
// правятся здесь (константы, не таблица: меняются раз в год). Что меряем сами
// (`measured: true`), экран показывает полосой; остальное — цифрой и ссылкой
// «смотреть в дашборде»: egress, bandwidth, вызовы функций и MAU без внешних
// API не измерить.

export const LIMITS_VERIFIED_ON = "2026-09-13";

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
  limits: PlanLimit[];
}

const GB = 1024 ** 3;
const MB = 1024 ** 2;

export const PLANS: Plan[] = [
  {
    key: "supabase",
    name: "Supabase Free",
    dashboardUrl: "https://supabase.com/dashboard/project/qzqvvldtyhbsuvkwfatg/settings/billing/usage",
    limits: [
      { key: "db_bytes", labelKey: "loadLimitDb", value: 500 * MB, unit: "bytes", measured: true },
      { key: "storage_bytes", labelKey: "loadLimitStorage", value: 1 * GB, unit: "bytes", measured: true },
      { key: "egress_bytes", labelKey: "loadLimitEgress", value: 5 * GB, unit: "bytes", measured: false, perMonth: true },
      { key: "mau", labelKey: "loadLimitMau", value: 50_000, unit: "count", measured: false, perMonth: true },
      { key: "connections", labelKey: "loadLimitConnections", value: 0, unit: "count", measured: true },
    ],
  },
  {
    key: "vercel",
    name: "Vercel Hobby",
    dashboardUrl: "https://vercel.com/kep-wise-s-projects/kepwise/usage",
    limits: [
      { key: "bandwidth_bytes", labelKey: "loadLimitBandwidth", value: 100 * GB, unit: "bytes", measured: false, perMonth: true },
      { key: "cpu_hours", labelKey: "loadLimitCpu", value: 4, unit: "hours", measured: false, perMonth: true },
      { key: "invocations", labelKey: "loadLimitInvocations", value: 1_000_000, unit: "count", measured: false, perMonth: true },
      { key: "crons", labelKey: "loadLimitCrons", value: 2, unit: "count", measured: true },
    ],
  },
];

/** Сколько кронов занято в vercel.json — сверяется тестом с самим файлом. */
export const CRONS_USED = 2;

export type Level = "ok" | "warn" | "crit";

/** Доля от лимита → уровень: 70 % предупреждение, 90 % критично. */
export function usageLevel(used: number, limit: number): Level {
  if (limit <= 0) return "ok";
  const share = used / limit;
  if (share >= 0.9) return "crit";
  if (share >= 0.7) return "warn";
  return "ok";
}

/** Пороги скорости и базы (спек 13.09). */
export const THRESHOLDS = {
  /** p95 перехода/ответа, мс — выше красным. */
  p95NavMs: 1500,
  /** Попадание в кэш ниже — красным. */
  cacheHit: 0.95,
  /** Доля занятых соединений выше — красным. */
  connectionsShare: 0.6,
} as const;

export function navLevel(p95: number | null): Level {
  if (p95 == null) return "ok";
  if (p95 > THRESHOLDS.p95NavMs) return "crit";
  if (p95 > THRESHOLDS.p95NavMs * 0.6) return "warn";
  return "ok";
}

export function formatBytes(n: number, locale = "de"): string {
  if (n >= GB) return `${(n / GB).toLocaleString(locale, { maximumFractionDigits: 2 })} GB`;
  if (n >= MB) return `${(n / MB).toLocaleString(locale, { maximumFractionDigits: 1 })} MB`;
  return `${Math.round(n / 1024).toLocaleString(locale)} KB`;
}
