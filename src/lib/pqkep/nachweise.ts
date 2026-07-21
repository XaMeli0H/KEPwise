// src/lib/pqkep/nachweise.ts — правила обновления Nachweise (Grundlagen 4.1). No I/O.
import type { PqDocumentType, VehicleClass } from "@/types/database";

export type NachweisCycle = "quarterly" | "yearly" | "on_change" | "until_expiry";
export type NachweisStatus = "ok" | "expiring" | "expired" | "missing" | "not_required";

// Record<PqDocumentType, …> — компилятор требует все 10 типов (см. CATEGORY_SET в headcount.ts).
export const NACHWEIS_RULES: Record<PqDocumentType, { cycle: NachweisCycle; warnDays: number }> = {
  handelsregister: { cycle: "yearly", warnDays: 30 },
  gewerbeanmeldung: { cycle: "on_change", warnDays: 30 },
  bnetza: { cycle: "on_change", warnDays: 30 },
  ihk: { cycle: "yearly", warnDays: 30 },
  finanzamt: { cycle: "yearly", warnDays: 30 },
  krankenkasse: { cycle: "quarterly", warnDays: 14 }, // каждые 3 месяца!
  bg_verkehr: { cycle: "until_expiry", warnDays: 30 },
  gzr: { cycle: "yearly", warnDays: 30 },
  eigenerklaerungen: { cycle: "yearly", warnDays: 30 },
  gueterkraft_lizenz: { cycle: "until_expiry", warnDays: 30 }, // нужна только при N2/N3
};

/** issued + months, день клампится к последнему дню месяца (30.11 + 3 мес = 28/29.02). */
export function addMonthsClamped(dateIso: string, months: number): string {
  const [y, m, d] = dateIso.split("-").map(Number);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = total % 12; // 0-11
  const lastDay = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  const nd = Math.min(d, lastDay);
  return `${ny}-${String(nm + 1).padStart(2, "0")}-${String(nd).padStart(2, "0")}`;
}

type NachweisDoc = { doc_type: PqDocumentType; issued_on: string; valid_until: string | null };

/** Дата, до которой справка действительна; null = срока нет (on_change / неизвестен). */
export function nachweisValidUntil(doc: NachweisDoc): string | null {
  const rule = NACHWEIS_RULES[doc.doc_type];
  switch (rule.cycle) {
    case "quarterly":
      return addMonthsClamped(doc.issued_on, 3);
    case "yearly":
      return addMonthsClamped(doc.issued_on, 12);
    case "until_expiry":
      return doc.valid_until;
    case "on_change":
      return null;
  }
}

function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 86_400_000);
}

export function nachweisStatus(
  latest: NachweisDoc | null,
  today: string,
  required: boolean,
): NachweisStatus {
  if (!required) return "not_required";
  if (!latest) return "missing";
  const until = nachweisValidUntil(latest);
  if (until === null) return "ok";
  const days = daysBetween(today, until);
  if (days < 0) return "expired";
  if (days <= NACHWEIS_RULES[latest.doc_type].warnDays) return "expiring";
  return "ok";
}

/** Güterkraftverkehrslizenz обязательна, если в активном парке есть авто >3,5т (N2/N3). */
export function isGueterkraftRequired(activeClasses: VehicleClass[]): boolean {
  return activeClasses.some((c) => c === "N2" || c === "N3");
}

/** Имя справки → i18n-ключ pqDoc<Type>. Единый источник для reminders/query.ts,
 * nachweis-card.tsx и readiness-страницы (было продублировано в первых двух). */
export const PQ_DOC_NAME_KEY: Record<PqDocumentType, string> = {
  handelsregister: "pqDocHandelsregister",
  gewerbeanmeldung: "pqDocGewerbeanmeldung",
  bnetza: "pqDocBnetza",
  ihk: "pqDocIhk",
  finanzamt: "pqDocFinanzamt",
  krankenkasse: "pqDocKrankenkasse",
  bg_verkehr: "pqDocBgVerkehr",
  gzr: "pqDocGzr",
  eigenerklaerungen: "pqDocEigenerklaerungen",
  gueterkraft_lizenz: "pqDocGueterkraft",
};

/**
 * Свежайшая запись на пару (doc_type, label) — Krankenkasse может иметь
 * несколько касс одновременно, остальные типы имеют один label ("" / null).
 * Вход должен быть уже отсортирован issued_on desc, created_at desc
 * (см. getPqNachweise/reminders блок 9) — функция берёт первое вхождение на ключ.
 */
export function latestByTypeAndLabel<T extends { doc_type: PqDocumentType; label: string | null }>(
  docs: T[],
): Map<string, T> {
  const latest = new Map<string, T>();
  for (const d of docs) {
    const key = `${d.doc_type}:${d.label ?? ""}`;
    if (!latest.has(key)) latest.set(key, d);
  }
  return latest;
}

// Приоритет для сведения статусов нескольких (label-)записей одного типа
// (Krankenkasse — несколько касс) в один общий статус: худший побеждает.
const STATUS_PRIORITY: Record<NachweisStatus, number> = {
  expired: 4,
  missing: 3,
  expiring: 2,
  ok: 1,
  not_required: 0,
};

/** Худший статус из списка (см. STATUS_PRIORITY) — общий для карточки Nachweis
 * (несколько записей одного типа) и для readiness-кольца (один статус на тип). */
export function worstNachweisStatus(list: NachweisStatus[]): NachweisStatus {
  return list.reduce<NachweisStatus>(
    (worst, s) => (STATUS_PRIORITY[s] > STATUS_PRIORITY[worst] ? s : worst),
    "not_required",
  );
}
