// src/lib/marktzugang/readiness.ts — индекс готовности по § 6 PostG. No I/O.
import { MA_DOCUMENT_TYPES } from "@/types/database";
import type { MaDocumentType, MaRegistrationStatus } from "@/types/database";
import { latestByType, nachweisStatus } from "./nachweise";
import type { NachweisStatus } from "./nachweise";
import { exemptionRoute, isDocRequired } from "./exemptions";
import type { ExemptionRoute } from "./exemptions";

export type ReadinessInput = {
  /** Статус свежайшей записи каждого типа с учётом маршрута освобождения. */
  nachweise: Record<MaDocumentType, NachweisStatus>;
  route: ExemptionRoute;
  registration: { status: MaRegistrationStatus; provisionalUntil: string | null };
  driversMissingAusweis: number;
  unknownEmployees: number;
  /** Rechtsform + адрес (street, plz, ort) + Ansprechpartner + ≥1 Auftraggeber. */
  profileComplete: boolean;
  /** Письменные уведомления § 2a SchwarzArbG: сколько активных водителей уже
   * получили уведомление (≥1 запись в employee_ausweis_notices) из скольких всего. */
  noticesCoverage: { notified: number; drivers: number };
  today: string; // YYYY-MM-DD
};

export type ReadinessTask = {
  key: string;
  severity: "red" | "yellow";
  /** i18n-ключ заголовка задачи; для doc-* — ключ maDoc<Type> кладём в docNameKey. */
  labelKey: string;
  docType?: MaDocumentType;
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
 * запросов query.ts, чтобы readiness.ts оставался без I/O-импортов. */
export type ReadinessSourceData = {
  summary: { drivers: { missing: unknown[] } };
  unknownCount: number;
  nachweiseData: {
    /** Все записи организации, свежие первыми (issued_on desc, created_at desc). */
    documents: { doc_type: MaDocumentType; issued_on: string; valid_until: string | null }[];
    gueterkraftRequired: boolean;
  };
  profile: {
    legal_form: string;
    street: string;
    postal_code: string;
    city: string;
    contact_name: string;
    clients: string[];
    bnetza_status: MaRegistrationStatus;
    bnetza_provisional_until: string | null;
  } | null;
  today: string; // YYYY-MM-DD
};

/** Единая сборка входа computeReadiness — страница обзора и печатный отчёт
 * обязаны считать одинаково, поэтому логика живёт здесь, а не в page.tsx.
 * noticesCoverage — отдельным аргументом: считается своим запросом
 * (getAusweisNoticeCoverage, query.ts), не входит в ReadinessSourceData. */
export function buildReadinessInput(
  src: ReadinessSourceData,
  noticesCoverage: { notified: number; drivers: number },
): ReadinessInput {
  const { nachweiseData, profile, today } = src;

  const route = exemptionRoute(nachweiseData.documents, today);
  // Заявление уже подано, только если профиль есть и его статус сдвинулся с
  // «не подано» — bnetza-справка (подтверждение из ведомства) становится
  // обязательной лишь после этого момента.
  const registrationStarted = profile !== null && profile.bnetza_status !== "not_submitted";

  const latestDocs = latestByType(nachweiseData.documents);
  const nachweise = {} as ReadinessInput["nachweise"];
  for (const docType of MA_DOCUMENT_TYPES) {
    const required = isDocRequired(docType, route, {
      gueterkraftRequired: nachweiseData.gueterkraftRequired,
      registrationStarted,
    });
    const latest = latestDocs.get(docType) ?? null;
    nachweise[docType] = nachweisStatus(latest, today, required);
  }

  const profileComplete = Boolean(
    profile &&
      profile.legal_form &&
      profile.street &&
      profile.postal_code &&
      profile.city &&
      profile.contact_name &&
      profile.clients.length > 0,
  );

  // Без профиля регистрации ещё нет — трактуем как «не подано», а не как
  // «всё в порядке» (иначе главный красный пункт § 4 PostG молча пропадёт).
  const registration =
    profile === null
      ? { status: "not_submitted" as MaRegistrationStatus, provisionalUntil: null }
      : { status: profile.bnetza_status, provisionalUntil: profile.bnetza_provisional_until };

  return {
    nachweise,
    route,
    registration,
    driversMissingAusweis: src.summary.drivers.missing.length,
    unknownEmployees: src.unknownCount,
    profileComplete,
    noticesCoverage,
    today,
  };
}

export type RegistrationReminder = {
  key: string;
  severity: "red" | "yellow";
  labelKey: "maTaskNotSubmitted" | "maTaskRejected" | "maTaskProvisional";
  daysUntil: number | null;
};

/**
 * Срочность регистрации для единой ленты напоминаний (src/lib/reminders/query.ts).
 * Ровно те же три случая, что и красная/жёлтая ветка регистрации в computeReadiness
 * ("not_submitted", "rejected" и истекающий/истёкший "provisional", порог 90 дней) —
 * вынесены сюда отдельно, чтобы лента и индекс готовности не могли разойтись
 * в трактовке. "rejected" — самое тяжёлое состояние (оказание услуг запрещено),
 * молчать о нём в ленте нельзя, поэтому оно тоже красное.
 */
export function registrationReminder(
  profile: { bnetza_status: MaRegistrationStatus; bnetza_provisional_until: string | null } | null,
  today: string,
): RegistrationReminder | null {
  // Без профиля регистрация ещё не начата — тот же трактовка, что в buildReadinessInput.
  const status: MaRegistrationStatus = profile?.bnetza_status ?? "not_submitted";
  if (status === "not_submitted") {
    return { key: "ma-registration-not-submitted", severity: "red", labelKey: "maTaskNotSubmitted", daysUntil: null };
  }
  if (status === "rejected") {
    return { key: "ma-registration-rejected", severity: "red", labelKey: "maTaskRejected", daysUntil: null };
  }
  if (status !== "provisional") return null;
  const until = profile?.bnetza_provisional_until ?? null;
  if (until === null) return null;
  const daysUntil = Math.round((Date.parse(until) - Date.parse(today)) / 86_400_000);
  if (daysUntil > 90) return null;
  return {
    key: "ma-registration-provisional",
    severity: daysUntil < 0 ? "red" : "yellow",
    labelKey: "maTaskProvisional",
    daysUntil,
  };
}

export function computeReadiness(input: ReadinessInput): Readiness {
  const tasks: ReadinessTask[] = [];
  let passed = 0;
  let total = 0;

  // Чек-пункты справок: ok/not_required = pass; expiring = yellow; missing/expired = red.
  for (const [docType, status] of Object.entries(input.nachweise) as [MaDocumentType, NachweisStatus][]) {
    total++;
    if (status === "ok" || status === "not_required") {
      passed++;
      continue;
    }
    tasks.push({
      key: `doc-${docType}`,
      severity: status === "expiring" ? "yellow" : "red",
      labelKey: status === "expiring" ? "maTaskDocExpiring" : status === "expired" ? "maTaskDocExpired" : "maTaskDocMissing",
      docType,
      href: "/marktzugang/documents",
    });
  }

  // Водители без действующего Ausweis — красное: штраф-риск § 2a SchwarzArbG.
  total++;
  if (input.driversMissingAusweis === 0) passed++;
  else
    tasks.push({
      key: "ausweis",
      severity: "red",
      labelKey: "maTaskAusweis",
      count: input.driversMissingAusweis,
      href: "/marktzugang",
    });

  // Письменное уведомление § 2a SchwarzArbG: без водителей вопрос неприменим (pass).
  total++;
  if (input.noticesCoverage.drivers === 0 || input.noticesCoverage.notified >= input.noticesCoverage.drivers) {
    passed++;
  } else {
    tasks.push({
      key: "ausweis-notices",
      severity: "yellow",
      labelKey: "maTaskNotices",
      count: input.noticesCoverage.drivers - input.noticesCoverage.notified,
      href: "/employees",
    });
  }

  // Некатегоризированные сотрудники портят матрицу.
  total++;
  if (input.unknownEmployees === 0) passed++;
  else
    tasks.push({
      key: "unknown-employees",
      severity: "yellow",
      labelKey: "maTaskUnknown",
      count: input.unknownEmployees,
      href: "/employees",
    });

  // Полнота профиля фирмы.
  total++;
  if (input.profileComplete) passed++;
  else tasks.push({ key: "profile", severity: "yellow", labelKey: "maTaskProfile", href: "/marktzugang/profile" });

  // Регистрация в Anbieterverzeichnis — главный пункт: без записи в реестре
  // оказание почтовых услуг запрещено (§ 4 PostG), штраф до 500 000 €.
  total++;
  const { status, provisionalUntil } = input.registration;
  const daysLeft =
    provisionalUntil === null
      ? null
      : Math.round((Date.parse(provisionalUntil) - Date.parse(input.today)) / 86_400_000);
  if (status === "not_submitted") {
    tasks.push({ key: "registration", severity: "red", labelKey: "maTaskNotSubmitted", href: "/marktzugang/profile" });
  } else if (status === "rejected") {
    tasks.push({ key: "registration", severity: "red", labelKey: "maTaskRejected", href: "/marktzugang/profile" });
  } else if (daysLeft !== null && daysLeft <= 90) {
    tasks.push({
      key: "registration",
      severity: daysLeft < 0 ? "red" : "yellow",
      labelKey: "maTaskProvisional",
      count: daysLeft,
      href: "/marktzugang/profile",
    });
  } else {
    passed++;
  }

  tasks.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "red" ? -1 : 1));
  return {
    percent: total === 0 ? 100 : Math.round((passed / total) * 100),
    passed,
    total,
    tasks,
  };
}
