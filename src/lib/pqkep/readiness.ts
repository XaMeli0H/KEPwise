// src/lib/pqkep/readiness.ts — индекс готовности к преквалификации. No I/O.
// § 2a-покрытие добавится этапом 5 (уведомления) отдельным чек-пунктом.
import type { PqDocumentType } from "@/types/database";
import type { NachweisStatus } from "./nachweise";

export type ReadinessInput = {
  /** Статус свежайшей записи каждого типа (worst-of по кассам для krankenkasse). */
  nachweise: Record<PqDocumentType, NachweisStatus>;
  driversMissingAusweis: number;
  unknownEmployees: number;
  /** Заполнены ли обороты прошлого и текущего года (total и kep не null). */
  revenueYearsFilled: { previous: boolean; current: boolean };
  /** Rechtsform + адрес (street, plz, ort) + Ansprechpartner + ≥1 Auftraggeber. */
  profileComplete: boolean;
};

export type ReadinessTask = {
  key: string;
  severity: "red" | "yellow";
  /** i18n-ключ заголовка задачи; для doc-* — ключ pqDoc<Type> кладём в docNameKey. */
  labelKey: string;
  docType?: PqDocumentType;
  count?: number;
  href: string;
};

export type Readiness = {
  percent: number;
  passed: number;
  total: number;
  tasks: ReadinessTask[]; // red первыми
};

export function computeReadiness(input: ReadinessInput): Readiness {
  const tasks: ReadinessTask[] = [];
  let passed = 0;
  let total = 0;

  // 10 чек-пунктов справок: ok/not_required = pass; expiring = yellow; missing/expired = red.
  for (const [docType, status] of Object.entries(input.nachweise) as [PqDocumentType, NachweisStatus][]) {
    total++;
    if (status === "ok" || status === "not_required") {
      passed++;
      continue;
    }
    tasks.push({
      key: `doc-${docType}`,
      severity: status === "expiring" ? "yellow" : "red",
      labelKey: status === "expiring" ? "pqTaskDocExpiring" : status === "expired" ? "pqTaskDocExpired" : "pqTaskDocMissing",
      docType,
      href: "/pqkep/documents",
    });
  }

  // Водители без действующего Ausweis — красное: штраф-риск § 2a SchwarzArbG.
  total++;
  if (input.driversMissingAusweis === 0) passed++;
  else
    tasks.push({
      key: "ausweis",
      severity: "red",
      labelKey: "pqTaskAusweis",
      count: input.driversMissingAusweis,
      href: "/pqkep",
    });

  // Некатегоризированные сотрудники портят матрицу анкеты.
  total++;
  if (input.unknownEmployees === 0) passed++;
  else
    tasks.push({
      key: "unknown-employees",
      severity: "yellow",
      labelKey: "pqTaskUnknown",
      count: input.unknownEmployees,
      href: "/pqkep/data",
    });

  // Обороты прошлого и текущего года (один чек-пункт).
  total++;
  if (input.revenueYearsFilled.previous && input.revenueYearsFilled.current) passed++;
  else tasks.push({ key: "revenue", severity: "yellow", labelKey: "pqTaskRevenue", href: "/pqkep/data" });

  // Полнота профиля фирмы.
  total++;
  if (input.profileComplete) passed++;
  else tasks.push({ key: "profile", severity: "yellow", labelKey: "pqTaskProfile", href: "/pqkep/profile" });

  tasks.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "red" ? -1 : 1));
  return {
    percent: total === 0 ? 100 : Math.round((passed / total) * 100),
    passed,
    total,
    tasks,
  };
}
