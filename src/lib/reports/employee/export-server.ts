// Выгрузка досье сотрудника — вся логика маршрута GET /api/reports/employee-dossier;
// сам маршрут только подставляет зависимости. Зеркало export-server.ts досье машины.
//
// Порядок неизменен (fail-closed):
//   сессия (401) → право «Отчёты» (403) → параметры (400) → сборщик (404 / 500)
//   → построитель → журнал (503: ни файла, ни загрузки) → статистика → рендер
//   → хранилище и ссылка (500).
// Журнал идёт ДО рендера и загрузки: незаписанная выгрузка не оставляет файла нигде.
//
// ПЕРСОНАЛЬНЫЕ ДАННЫЕ. Документ — личное дело человека: его собственные данные там и
// должны быть, это и есть смысл отчёта (ст. 15 и ст. 20 DSGVO — «копия данных» и
// «переносимость»; тем же файлом отвечают на запрос сотрудника). Поэтому:
// - чужих персональных данных в нём нет: вторая сторона ДТП не печатается вовсе,
//   имена коллег — только с галочкой имён;
// - больничные (ст. 9) и штрафы с ДТП идут в файл только при праве (rights.ts);
// - каждая выгрузка пишется в audit_log тем же путём, что досье машины, — кто, когда,
//   на кого и в каком составе. Не записалась — файла нет.
//
// Сервисный ключ создаётся только после гарда и параметров. Граница — только из
// сессии: локации человека, где у его членства есть право «Отчёты»
// (reportOrgIdsForUser), и компания session.company.id. Из адреса берётся лишь id
// сотрудника — сборщик ищет его внутри границы.
import { canExportReports } from "@/lib/auth/report-access";
import type { reportOrgIdsForUser } from "@/lib/auth/report-access-server";
import { REPORT_EXPORTED_ACTION } from "@/lib/activity/event-labels";
import { todayIn } from "@/lib/i18n/datetime";
import { fileCompanyLabel, storageDownloadName } from "@/lib/export/file-name";
import { resolveLocale, t } from "@/lib/i18n/messages";
import type { ImageMap, ReportDocument } from "@/lib/reports/document";
import { createPeople } from "@/lib/reports/people";
import { removeStaleExports, REPORT_EXPORTS_BUCKET } from "@/lib/reports/export-storage-server";
import type { trackAction } from "@/lib/activity/track-server";
import type { recordReportExport } from "@/lib/reports/audit-server";
import type { SessionContext } from "@/types/database";
import { buildEmployeeDossier } from "./build";
import {
  EmployeeDossierScopeError,
  findDossierEmployeeOrg,
  findDossierMembership,
  type AdminDb,
  type collectEmployeeDossier,
} from "./collect-server";
import { makeContext } from "./context";
import { employeeDossierFileName } from "./file-name";
import { allowedEmployeeSections, parseEmployeeDossierParams } from "./params";
import { dossierRightsOfMembership, employeeDossierRights } from "./rights";

/** Срок подписанной ссылки: тот же, что у досье машины. */
export const SIGNED_URL_SECONDS = 600;

const CONTENT_TYPE = {
  pdf: "application/pdf",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
} as const;

export type EmployeeDossierExportDeps = {
  /** Фабрика, а не клиент: до гарда сервисный ключ не создаётся вовсе. */
  adminDb: () => AdminDb;
  /** Локации с правом «Отчёты» в каждом членстве — читается сервисным ключом после гарда. */
  reportOrgIds: typeof reportOrgIdsForUser;
  collect: typeof collectEmployeeDossier;
  audit: typeof recordReportExport;
  track: typeof trackAction;
  renderPdf: (doc: ReportDocument, images: ImageMap) => Promise<Buffer>;
  renderXlsx: (doc: ReportDocument) => Promise<Buffer>;
  now: () => Date;
  uuid: () => string;
};

/** Ошибка — JSON с кодом словаря (KNOWN_ACTION_ERRORS), никогда не кэшируется. */
function fail(status: number, code: string): Response {
  return Response.json({ error: code }, { status, headers: { "cache-control": "private, no-store" } });
}

export async function exportEmployeeDossier(
  session: SessionContext | null,
  query: URLSearchParams,
  deps: EmployeeDossierExportDeps,
): Promise<Response> {
  if (!session) return fail(401, "errSessionExpired");
  if (!session.company || !canExportReports(session)) return fail(403, "rptErrNoRight");

  // Права активной локации — только чтобы разобрать адрес: тот же набор, что видел
  // экран подготовки. Решать состав документа будут права в локации СОТРУДНИКА.
  const params = parseEmployeeDossierParams(
    query,
    resolveLocale(session.profile?.locale),
    employeeDossierRights(session),
  );
  if ("error" in params) return fail(400, "rptErrParams");

  let db: AdminDb;
  try {
    db = deps.adminDb();
  } catch (e) {
    // Нет сервисного ключа или адреса — JSON с кодом, а не голый 500. В лог — только
    // имя ошибки: текст конструктора клиента может нести конфигурацию.
    console.error("[reports/employee-dossier] admin client:", e instanceof Error ? e.name : "unknown");
    return fail(500, "rptErrBuild");
  }
  // Состав документа — по правам в локации САМОГО СОТРУДНИКА (находка 20.09).
  // Человек работает в Гамбурге, запрашивающий сидит в Берлине: `session.membership`
  // — берлинское, и раньше берлинский `hr` открывал гамбургские больничные. Данные
  // читаются сервисным ключом, RLS этого не поправит.
  let data: Awaited<ReturnType<typeof collectEmployeeDossier>>;
  let rights: ReturnType<typeof dossierRightsOfMembership>;
  /** Параметры после сверки с правами в локации сотрудника — по ним строится файл. */
  let scoped = params;
  try {
    // Граница — локации, где у членства человека есть право, а не все его депо.
    const orgIds = await deps.reportOrgIds(db, session);
    const targetOrg = await findDossierEmployeeOrg(db, params.employeeId, orgIds);
    // Человека нет в границе — такой же «не найдено», как чужая компания.
    if (!targetOrg) return fail(404, "notFound");
    rights = dossierRightsOfMembership(
      session.isPlatformAdmin ? null : await findDossierMembership(db, session.userId, targetOrg),
      { isPlatformAdmin: Boolean(session.isPlatformAdmin) },
    );
    // Права на папку человека в его локации нет вовсе — отказ, а не пустой файл:
    // «Отчёты» открывают досье машины, но не личное дело (решение 15.09).
    if (!rights.personal) return fail(403, "rptErrNoRight");
    // Разделы, на которые права ТАМ нет, отбрасываем молча, а не отвечаем 400:
    // человек отмечал галочки по тому, что показал ему экран его локации, и
    // ошибки он не совершал. Раздела в файле просто не будет.
    const allowed = new Set(allowedEmployeeSections(rights));
    scoped = { ...params, sections: params.sections.filter((id) => allowed.has(id)) };
    data = await deps.collect(db, { orgIds, companyId: session.company.id }, scoped, rights);
  } catch (e) {
    // Сотрудник вне компании сессии — такой же «не найдено», как сотрудник вне локаций:
    // подробности границы наружу не отдаём.
    if (e instanceof EmployeeDossierScopeError) return fail(404, "notFound");
    console.error("[reports/employee-dossier] collect:", e instanceof Error ? e.message : String(e));
    return fail(500, "rptErrBuild");
  }
  if (!data) return fail(404, "notFound");

  const org = data.employee.organization_id;
  const today = todayIn(data.company.timezone, deps.now());
  let document: ReportDocument;
  try {
    const people = createPeople(data.people, {
      showNames: params.showNames,
      driverWord: t(params.locale, "rptWordDriver"),
      deletedWord: t(params.locale, "rptWordDeleted"),
      unknownWord: "—",
    });
    const ctx = makeContext(params.locale, data.company.timezone, today, people);
    document = buildEmployeeDossier(data, scoped, ctx).document;
  } catch (e) {
    console.error("[reports/employee-dossier] build:", e instanceof Error ? e.message : e);
    return fail(500, "rptErrBuild");
  }

  // Журнал — без персональных данных: только выбор человека, состав и права.
  const logged = await deps.audit(session, {
    organizationId: org,
    entityType: "employee",
    entityId: data.employee.id,
    report: "employee_dossier",
    details: {
      sections: scoped.sections,
      names: params.showNames,
      period: params.period,
      locale: params.locale,
      format: params.format,
      incidents: rights.incidents,
      sickLeave: rights.sickLeave,
    },
  });
  if (!logged) return fail(503, "errReportAuditFailed");
  await deps.track(session, REPORT_EXPORTED_ACTION, "ok");

  let file: Buffer;
  try {
    // Картинок у досье сотрудника нет — рендерер получает пустую карту.
    file = params.format === "pdf" ? await deps.renderPdf(document, {}) : await deps.renderXlsx(document);
  } catch (e) {
    console.error("[reports/employee-dossier] render:", e instanceof Error ? e.message : e);
    return fail(500, "rptErrBuild");
  }

  // Имя — на языке документа и с фирмой (спек 02.10 § 2); в подписанную ссылку идёт
  // только ASCII-вариант: storage-js кодирует `download` дважды (П1), а настоящее
  // имя клиент берёт из `fileName` ответа.
  const fileName = employeeDossierFileName(document, scoped.format, today, {
    what: t(params.locale, "rptEmployeeDossier"),
    company: fileCompanyLabel(session, "company"),
  });
  const prefix = `${org}/dossier`;
  const path = `${prefix}/${deps.uuid()}.${params.format}`;
  const bucket = db.storage.from(REPORT_EXPORTS_BUCKET);
  try {
    const up = await bucket.upload(path, file, { contentType: CONTENT_TYPE[params.format], upsert: false });
    if (up.error) throw new Error(`upload: ${up.error.message}`);
    const signed = await bucket.createSignedUrl(path, SIGNED_URL_SECONDS, { download: storageDownloadName(fileName) });
    if (signed.error || !signed.data?.signedUrl) throw new Error(`sign: ${signed.error?.message ?? "no url"}`);
    // Уборка старых выгрузок организации; ночной крон убирает и за теми, кто не выгружает.
    await removeStaleExports(bucket, prefix, deps.now());
    return Response.json({ url: signed.data.signedUrl, fileName }, { headers: { "cache-control": "private, no-store" } });
  } catch (e) {
    console.error("[reports/employee-dossier] storage:", e instanceof Error ? e.message : e);
    return fail(500, "rptErrStorage");
  }
}
