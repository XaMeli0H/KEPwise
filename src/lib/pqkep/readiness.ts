// src/lib/pqkep/readiness.ts — индекс готовности к преквалификации. No I/O.
import { PQ_DOCUMENT_TYPES } from "@/types/database";
import type { PqDocumentType } from "@/types/database";
import { latestByTypeAndLabel, nachweisStatus, worstNachweisStatus } from "./nachweise";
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
  /** Письменные уведомления § 2a SchwarzArbG: сколько активных водителей уже
   * получили уведомление (≥1 запись в employee_ausweis_notices) из скольких всего. */
  noticesCoverage: { notified: number; drivers: number };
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

/** Сырьё для сборки ReadinessInput — структурные подмножества результатов
 * getPqKepSummary/getPqYearData/getPqNachweise/getPqProfile (query.ts), чтобы
 * readiness.ts оставался без I/O-импортов. */
export type ReadinessSourceData = {
  summary: { drivers: { missing: unknown[] } };
  yearData: {
    years: [number, number, number]; // [N-2, N-1, N]
    revenues: Record<number, { total_cents: number | null; kep_cents: number | null } | null>;
    unknownCount: number;
  };
  nachweiseData: {
    /** Все записи организации, свежие первыми (issued_on desc, created_at desc). */
    documents: { doc_type: PqDocumentType; label: string | null; issued_on: string; valid_until: string | null }[];
    gueterkraftRequired: boolean;
  };
  profile: {
    legal_form: string;
    street: string;
    postal_code: string;
    city: string;
    contact_name: string;
    clients: string[];
  } | null;
  today: string; // YYYY-MM-DD
};

/** Единая сборка входа computeReadiness — страница /pqkep и печатный отчёт
 * обязаны считать одинаково, поэтому логика живёт здесь, а не в page.tsx.
 * noticesCoverage — отдельным аргументом: считается своим запросом
 * (getAusweisNoticeCoverage, query.ts), не входит в ReadinessSourceData. */
export function buildReadinessInput(
  src: ReadinessSourceData,
  noticesCoverage: { notified: number; drivers: number },
): ReadinessInput {
  const { yearData, nachweiseData, profile, today } = src;

  // Один статус на doc_type — худший из (label-)записей этого типа (см. nachweis-card.tsx).
  const latestDocs = latestByTypeAndLabel(nachweiseData.documents);
  const nachweise = {} as ReadinessInput["nachweise"];
  for (const docType of PQ_DOCUMENT_TYPES) {
    const required = docType === "gueterkraft_lizenz" ? nachweiseData.gueterkraftRequired : true;
    const entries = [...latestDocs.values()].filter((d) => d.doc_type === docType);
    nachweise[docType] =
      entries.length === 0
        ? nachweisStatus(null, today, required)
        : worstNachweisStatus(entries.map((d) => nachweisStatus(d, today, required)));
  }

  // Обороты: N-2/N-1/N — «прошлый» = N-1 (индекс 1), «текущий» = N (индекс 2).
  const revPrev = yearData.revenues[yearData.years[1]];
  const revCurrent = yearData.revenues[yearData.years[2]];

  const profileComplete = Boolean(
    profile &&
      profile.legal_form &&
      profile.street &&
      profile.postal_code &&
      profile.city &&
      profile.contact_name &&
      profile.clients.length > 0,
  );

  return {
    nachweise,
    driversMissingAusweis: src.summary.drivers.missing.length,
    unknownEmployees: yearData.unknownCount,
    revenueYearsFilled: {
      previous: Boolean(revPrev && revPrev.total_cents !== null && revPrev.kep_cents !== null),
      current: Boolean(revCurrent && revCurrent.total_cents !== null && revCurrent.kep_cents !== null),
    },
    profileComplete,
    noticesCoverage,
  };
}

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

  // Письменное уведомление § 2a SchwarzArbG: без водителей вопрос неприменим (pass).
  total++;
  if (input.noticesCoverage.drivers === 0 || input.noticesCoverage.notified >= input.noticesCoverage.drivers) {
    passed++;
  } else {
    tasks.push({
      key: "ausweis-notices",
      severity: "yellow",
      labelKey: "pqTaskNotices",
      count: input.noticesCoverage.drivers - input.noticesCoverage.notified,
      href: "/employees",
    });
  }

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
