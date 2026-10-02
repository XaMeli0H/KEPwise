// src/lib/reports/personalfragebogen/build-server.ts — выгрузка Personalfragebogen.
//
// GET /api/reports/personalfragebogen?employee=<id> → { url, fileName }. Маршрут
// только подставляет зависимости; вся логика и порядок — здесь.
//
// Порядок неизменен (fail-closed):
//   сессия (401) → id (400) → граница локаций (403) → сотрудник в границе (403)
//   → право в ЕГО локации (403) → чтение → журнал (503: ни файла, ни загрузки)
//   → рендер → хранилище и ссылка (500).
//
// ПРАВО — по локации САМОГО сотрудника (урок досье 20.09): кадровик с `hr` в
// Берлине и одним автопарком в Гамбурге не выгружает гамбургского водителя.
// Скачать — это чтение: `hr: view` достаточно, и read-only подписка не мешает.
// Провайдер скачивает, но без Schwerbehinderung (ст. 9 DSGVO, политика 215
// закрывает ему таблицу; сервисный ключ её обходит — поэтому правило здесь).
//
// ПЕРСОНАЛЬНЫЕ ДАННЫЕ. Бланк — ровно то, что фирма передаёт своему Lohnbüro
// (ст. 6(1)(b), § 26 BDSG). В журнал (audit_log) идут только кто, когда, на
// кого и было ли здоровье в составе — без единого значения.
//
// Данные читаются сервисным ключом только ПОСЛЕ гарда и только явным списком
// колонок; ключ не создаётся вовсе, пока не проверены сессия и адрес.
import { allowedReportOrgIds } from "@/lib/auth/report-access";
import { todayIn } from "@/lib/i18n/datetime";
import { t } from "@/lib/i18n/messages";
import { fileCompanyLabel, storageDownloadName } from "@/lib/export/file-name";
import { companyLegalName, employerCompanyId } from "@/lib/personnel/company-legal-name-server";
import { companyIdOf } from "@/lib/auth/active-org";
import { personalfragebogenGaps, pfbNameParts, type PfbEmployee } from "@/lib/personnel/personalfragebogen-gaps";
import { removeStaleExports, REPORT_EXPORTS_BUCKET } from "@/lib/reports/export-storage-server";
import type { recordReportExport } from "@/lib/reports/audit-server";
import type { DossierMembership } from "@/lib/reports/employee/rights";
import { holidaysBetween, resolveFederalState } from "@/lib/scheduling/holidays";
import { factYearOf, vacationYearBalance } from "@/lib/scheduling/vacation-ledger";
import { DSGVO_DELETED_REASON } from "@/lib/reports/people";
import { loadVacationLedgers } from "@/lib/scheduling/vacation-ledger-server";
import type { createAdminClient } from "@/lib/supabase/admin";
import type { SessionContext, VacationWeek } from "@/types/database";
import { deDate, pfbFields, pfbSheet, type PfbFieldsInput, type PfbSheet } from "./fields";
import { personalfragebogenFileName } from "./file-name";

export { pfbFields, pfbSheet, type PfbFields, type PfbFieldsInput, type PfbSheet } from "./fields";

export type AdminDb = ReturnType<typeof createAdminClient>;

/** Срок подписанной ссылки — как у досье. */
export const SIGNED_URL_SECONDS = 600;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Отказ с HTTP-статусом и кодом словаря (KNOWN_ACTION_ERRORS) — маршрут отдаёт его JSON'ом. */
export class PfbExportError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
    this.name = "PfbExportError";
  }
}

export type PfbRights = { download: boolean; health: boolean };

/**
 * Право на анкету по членству в КОНКРЕТНОЙ локации (зеркало
 * `dossierRightsOfMembership`). Скачивает `hr` (view или edit) и админ фирмы;
 * здоровье видят они же, провайдер — без него. Нет членства или оно выключено —
 * ничего: «не нашли строку» значит «не открываем».
 */
export function pfbRightsOfMembership(
  membership: DossierMembership | null,
  opts: { isPlatformAdmin: boolean },
): PfbRights {
  if (opts.isPlatformAdmin) return { download: true, health: false };
  if (!membership || !membership.is_active) return { download: false, health: false };
  const access = membership.module_access ?? {};
  const admin = membership.is_owner || access.admin === "edit";
  const hr = access.hr === "view" || access.hr === "edit";
  const ok = admin || hr;
  return { download: ok, health: ok };
}

/** Что собрал сборщик: строка сотрудника, здоровье, фирма, отпуск года. */
export type PfbCollected = Omit<PfbFieldsInput, "employee"> & {
  employee: PfbFieldsInput["employee"] & { id: string; organization_id: string };
  timezone: string;
  /** archive_reason = DSGVO_DELETED_REASON — выгрузки нет. */
  erased?: boolean;
};

export type PfbCollectArgs = {
  employeeId: string;
  orgId: string;
  /** Головная компания сессии (employerCompanyId) — работодатель на листе. */
  companyId: string;
  withHealth: boolean;
  now: Date;
};

/** Готовое для document.tsx: лист и дата («Stand», подвал). */
export type PfbDocData = { sheet: PfbSheet; createdOn: string };

/**
 * Лист из собранного: строки и «Fehlende Angaben» — той же функцией пробелов,
 * что и блок карточки, чтобы лист и экран не расходились.
 */
export function pfbDocData(data: PfbCollected, createdOn: string): PfbDocData {
  const gaps = personalfragebogenGaps(
    data.employee,
    data.severeDisability === "hidden" ? "hidden" : { severe_disability: data.severeDisability },
    { legal_name: data.legalName },
  );
  return { sheet: pfbSheet(pfbFields(data), gaps), createdOn };
}

export type PfbExportDeps = {
  /** Фабрика, а не клиент: до гарда сервисный ключ не создаётся. */
  adminDb: () => AdminDb;
  findEmployeeOrg: (db: AdminDb, employeeId: string, orgIds: string[]) => Promise<string | null>;
  findMembership: (db: AdminDb, userId: string, orgId: string) => Promise<DossierMembership | null>;
  collect: (db: AdminDb, args: PfbCollectArgs) => Promise<PfbCollected | null>;
  audit: typeof recordReportExport;
  render: (data: PfbDocData) => Promise<Buffer>;
  now: () => Date;
  uuid: () => string;
};

export async function buildPersonalfragebogenFile(
  session: SessionContext | null,
  employeeId: string,
  deps: PfbExportDeps,
): Promise<{ url: string; fileName: string }> {
  if (!session) throw new PfbExportError(401, "errSessionExpired");
  if (!UUID.test(employeeId ?? "")) throw new PfbExportError(400, "rptErrParams");
  // Граница — локации человека в компании (у провайдера — организация открытой
  // сессии поддержки). Пусто — и читать негде.
  const orgIds = allowedReportOrgIds(session);
  // Отказы прав — своим кодом (/qa 01.10): «нет права „Berichte“» звал не к тому
  // праву — анкета открывается правом «Personal» в локации сотрудника.
  if (!orgIds.length) throw new PfbExportError(403, "pfbErrNoRight");
  // Работодатель на листе — головная компания сессии; без организации её нет.
  const organization = session.organization;
  if (!organization) throw new PfbExportError(403, "pfbErrNoRight");

  let db: AdminDb;
  try {
    db = deps.adminDb();
  } catch (e) {
    console.error("[reports/personalfragebogen] admin client:", e instanceof Error ? e.name : "unknown");
    throw new PfbExportError(500, "rptErrBuild");
  }

  let data: PfbCollected | null;
  let rights: PfbRights;
  try {
    const targetOrg = await deps.findEmployeeOrg(db, employeeId, orgIds);
    // Человека нет в границе — отказ тем же кодом, что и «нет права»: подробности
    // границы наружу не отдаём.
    if (!targetOrg) throw new PfbExportError(403, "pfbErrNoRight");
    rights = pfbRightsOfMembership(
      session.isPlatformAdmin ? null : await deps.findMembership(db, session.userId, targetOrg),
      { isPlatformAdmin: Boolean(session.isPlatformAdmin) },
    );
    if (!rights.download) throw new PfbExportError(403, "pfbErrNoRight");
    data = await deps.collect(db, {
      employeeId,
      orgId: targetOrg,
      companyId: employerCompanyId({ company: session.company, organization }),
      withHealth: rights.health,
      now: deps.now(),
    });
  } catch (e) {
    if (e instanceof PfbExportError) throw e;
    console.error("[reports/personalfragebogen] collect:", e instanceof Error ? e.message : String(e));
    throw new PfbExportError(500, "rptErrBuild");
  }
  if (!data) throw new PfbExportError(404, "notFound");
  // Стёрт по ст. 17 DSGVO: обезличен, данных для Lohnbüro нет и быть не должно —
  // лист из «—» с пометкой о выгрузке в журнале был бы хуже отказа (/qa 01.10).
  if (data.erased) throw new PfbExportError(410, "pfbErrErased");

  const org = data.employee.organization_id;
  // Журнал — до рендера и загрузки: незаписанная выгрузка не оставляет файла нигде.
  const logged = await deps.audit(session, {
    organizationId: org,
    entityType: "employee",
    entityId: data.employee.id,
    report: "personalfragebogen",
    details: { health: rights.health },
  });
  if (!logged) throw new PfbExportError(503, "errReportAuditFailed");

  const today = todayIn(data.timezone, deps.now());
  let file: Buffer;
  try {
    file = await deps.render(pfbDocData(data, deDate(today) ?? today));
  } catch (e) {
    console.error("[reports/personalfragebogen] render:", e instanceof Error ? e.message : e);
    throw new PfbExportError(500, "rptErrBuild");
  }

  // Имя — тем же разбором, что лист и форма: у старых записей заполнено
  // только full_name, и файл иначе назывался бы просто «Personalfragebogen.pdf».
  const name = pfbNameParts(data.employee);
  // «Что» немецкое: бланк немецкий на любом языке интерфейса (спек 02.10 § 2).
  const fileName = personalfragebogenFileName({
    what: t("de", "pfbTitle"),
    last: name.last,
    first: name.first,
    company: fileCompanyLabel(session),
    date: today,
  });
  const prefix = `${org}/personalfragebogen`;
  const path = `${prefix}/${deps.uuid()}.pdf`;
  const bucket = db.storage.from(REPORT_EXPORTS_BUCKET);
  try {
    const up = await bucket.upload(path, file, { contentType: "application/pdf", upsert: false });
    if (up.error) throw new Error(`upload: ${up.error.message}`);
    const signed = await bucket.createSignedUrl(path, SIGNED_URL_SECONDS, { download: storageDownloadName(fileName) });
    if (signed.error || !signed.data?.signedUrl) throw new Error(`sign: ${signed.error?.message ?? "no url"}`);
    // Уборка старых выгрузок; ночной крон убирает и за теми, кто не выгружает.
    await removeStaleExports(bucket, prefix, deps.now());
    return { url: signed.data.signedUrl, fileName };
  } catch (e) {
    console.error("[reports/personalfragebogen] storage:", e instanceof Error ? e.message : e);
    throw new PfbExportError(500, "rptErrStorage");
  }
}

// ── Сборщик ───────────────────────────────────────────────────────────────────

/** Ровно те колонки, что печатает бланк, плюс входы гроссбуха отпуска. */
const EMPLOYEE_COLUMNS =
  "id, organization_id, created_at, full_name, first_name, last_name, employee_code, job_role, " +
  "employment_type, address_street, address_postal_code, address_city, birth_name, birth_place, gender, " +
  "nationality, birth_date, social_security_number, tax_id, health_insurance, private_insured, iban, " +
  "employed_since, internship_started_on, employed_until, weekly_hours, vacation_days_per_year, " +
  "vacation_prorated, other_employment, other_employment_marginal, probation, probation_months, " +
  "children_count, archive_reason";

type OrgRow = {
  id: string;
  parent_id: string | null;
  timezone: string;
  vacation_week: string;
  federal_state: string | null;
};

type EmployeeRow = PfbEmployee & {
  id: string;
  organization_id: string;
  created_at: string;
  private_insured: boolean | null;
  employed_until: string | null;
  vacation_prorated: boolean;
  archive_reason: string | null;
};

/**
 * Сервисным ключом, после гарда. Сотрудник ищется в его организации (её нашёл
 * гард), здоровье — только при праве: не «прочитали и не напечатали», а не
 * прочитали вовсе. Сбой чтения здоровья или фирмы — исключение: пустая графа
 * выглядела бы как «не указано». Сбой гроссбуха отпуска — без строки
 * Resturlaub: неизвестный перенос не печатаем и так.
 */
export async function collectPersonalfragebogen(db: AdminDb, args: PfbCollectArgs): Promise<PfbCollected | null> {
  // Одна волна: сотрудник, его организация с головной (одним запросом — головную
  // знает сессия), здоровье и имя фирмы. До 01.10 организации читались цепочкой
  // ступеньками, а имя — ещё одной ступенью после неё.
  const [empRes, orgsRes, healthRes, legalName] = await Promise.all([
    db.from("employees").select(EMPLOYEE_COLUMNS).eq("id", args.employeeId).eq("organization_id", args.orgId).maybeSingle(),
    db
      .from("organizations")
      .select("id, parent_id, timezone, vacation_week, federal_state")
      .in("id", [...new Set([args.orgId, args.companyId])]),
    args.withHealth
      ? db
          .from("employee_hr_health")
          .select("severe_disability")
          .eq("employee_id", args.employeeId)
          .eq("organization_id", args.orgId)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    companyLegalName(db, args.companyId),
  ]);
  if (empRes.error) throw new Error(`employee: ${empRes.error.message}`);
  if (orgsRes.error) throw new Error(`organizations: ${orgsRes.error.message}`);
  if (healthRes.error) throw new Error(`health: ${healthRes.error.message}`);
  const e = empRes.data as unknown as EmployeeRow | null;
  if (!e) return null;

  const orgRows = (orgsRes.data ?? []) as OrgRow[];
  const org = orgRows.find((o) => o.id === args.orgId);
  const root = orgRows.find((o) => o.id === args.companyId);
  // Организация человека обязана принадлежать головной компании сессии: иначе
  // на листе оказался бы чужой работодатель. Гард уже ограничил организации
  // сессией — это страховка, а не граница.
  if (!org || !root || companyIdOf(org) !== root.id) throw new Error("organization outside the session company");

  // Неделя фирмы и праздники земли — те же, что у отпуска: конец практики
  // считается последним рабочим днём перед договором.
  const week = (root.vacation_week ?? org.vacation_week) as VacationWeek;
  const federalState = resolveFederalState(org, root);
  const contractYear = e.employed_since ? Number(e.employed_since.slice(0, 4)) : null;
  const calendar: PfbCollected["calendar"] = {
    week,
    holidays: contractYear ? holidaysBetween(contractYear - 1, contractYear, federalState) : new Set<string>(),
  };

  let vacation: PfbCollected["vacation"] = null;
  try {
    const ledgers = await loadVacationLedgers(
      db,
      {
        id: args.orgId,
        timezone: org.timezone,
        // Какие дни списываются — настройка компании (134), одна на все локации.
        vacation_week: week,
        federal_state: federalState,
      },
      [e],
    );
    const ledger = ledgers.get(e.id);
    // Год — тот же, что у факта карточки: текущий, у ушедшего — год ухода.
    const fy = ledger ? factYearOf(ledger, todayIn(org.timezone, args.now)) : null;
    const bal = ledger && fy ? vacationYearBalance(ledger, fy.year) : null;
    if (ledger && fy && bal) {
      vacation = {
        year: fy.year,
        carry: bal.carry,
        carryUnknown: bal.carryUnknown,
        entitlementDays: ledger.rows.find((r) => r.year === fy.year)?.entitlement_days ?? null,
        exit: fy.exit ? { date: fy.exit, remaining: bal.remaining } : null,
      };
    }
  } catch (err) {
    console.error("[reports/personalfragebogen] vacation:", err instanceof Error ? err.message : err);
  }

  return {
    employee: { ...e, private_insured: Boolean(e.private_insured) },
    erased: e.archive_reason === DSGVO_DELETED_REASON,
    severeDisability: args.withHealth
      ? ((healthRes.data as { severe_disability: boolean | null } | null)?.severe_disability ?? null)
      : "hidden",
    legalName,
    vacation,
    calendar,
    timezone: org.timezone,
  };
}
