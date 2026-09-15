// Выгрузка досье машины (спек § 8, § 9, § 11) — вся логика маршрута
// GET /api/reports/vehicle-dossier; сам маршрут только подставляет зависимости.
//
// Порядок неизменен (fail-closed):
//   сессия (401) → право «Отчёты» (403) → параметры (400) → сборщик (404 / 500)
//   → построитель → вложения → журнал (503: ни файла, ни загрузки) → статистика
//   → рендер → хранилище и ссылка (500).
// Журнал идёт ДО рендера и загрузки: незаписанная выгрузка не оставляет файла нигде.
//
// Сервисный ключ создаётся только после гарда и параметров. Граница — только из
// сессии: локации человека, где у его членства есть право «Отчёты»
// (reportOrgIdsForUser, SG3), и компания session.company.id.
// Из адреса берётся лишь id машины — сборщик ищет её внутри границы.
import { canExportReports } from "@/lib/auth/report-access";
import type { reportOrgIdsForUser } from "@/lib/auth/report-access-server";
import { REPORT_EXPORTED_ACTION } from "@/lib/activity/event-labels";
import { todayIn } from "@/lib/i18n/datetime";
import { resolveLocale, t, tFormat, type Locale } from "@/lib/i18n/messages";
import type { ImageMap, ReportDocument } from "@/lib/reports/document";
import { createPeople } from "@/lib/reports/people";
import type { trackAction } from "@/lib/activity/track-server";
import type { recordReportExport } from "@/lib/reports/audit-server";
import type { SessionContext } from "@/types/database";
import type { loadDossierImages } from "./attachments-server";
import { buildVehicleDossier } from "./build";
import { DossierScopeError, type AdminDb, type collectVehicleDossier } from "./collect-server";
import { makeContext } from "./context";
import { dossierFileName } from "./file-name";
import { parseDossierParams } from "./params";

/** Приватный bucket (миграция 150): политик для пользователей нет, всё — сервисным ключом. */
export const REPORT_EXPORTS_BUCKET = "report-exports";
/** Срок подписанной ссылки: хватает скачать, но ссылка из истории браузера быстро гаснет. */
export const SIGNED_URL_SECONDS = 600;
/** Файлы старше суток под префиксом организации удаляются при следующей выгрузке. */
export const EXPORT_TTL_MS = 24 * 60 * 60 * 1000;

const LIST_PAGE = 100;
const LIST_MAX_PAGES = 50;

const CONTENT_TYPE = {
  pdf: "application/pdf",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
} as const;

export type DossierExportDeps = {
  /** Фабрика, а не клиент: до гарда сервисный ключ не создаётся вовсе. */
  adminDb: () => AdminDb;
  /** Локации с правом «Отчёты» в каждом членстве — читается сервисным ключом после гарда. */
  reportOrgIds: typeof reportOrgIdsForUser;
  collect: typeof collectVehicleDossier;
  loadImages: typeof loadDossierImages;
  audit: typeof recordReportExport;
  track: typeof trackAction;
  renderPdf: (doc: ReportDocument, images: ImageMap) => Promise<Buffer>;
  renderXlsx: (doc: ReportDocument) => Promise<Buffer>;
  now: () => Date;
  uuid: () => string;
};

type Bucket = ReturnType<AdminDb["storage"]["from"]>;

/** Ошибка — JSON с кодом словаря (KNOWN_ACTION_ERRORS), никогда не кэшируется. */
function fail(status: number, code: string): Response {
  return Response.json({ error: code }, { status, headers: { "cache-control": "private, no-store" } });
}

export async function exportVehicleDossier(
  session: SessionContext | null,
  query: URLSearchParams,
  deps: DossierExportDeps,
): Promise<Response> {
  if (!session) return fail(401, "errSessionExpired");
  if (!session.company || !canExportReports(session)) return fail(403, "rptErrNoRight");

  const params = parseDossierParams(query, resolveLocale(session.profile?.locale));
  if ("error" in params) return fail(400, "rptErrParams");

  let db: AdminDb;
  try {
    db = deps.adminDb();
  } catch (e) {
    // Нет сервисного ключа или адреса — JSON с кодом, а не голый 500. В лог — только
    // имя ошибки: текст конструктора клиента может нести конфигурацию.
    console.error("[reports/vehicle-dossier] admin client:", e instanceof Error ? e.name : "unknown");
    return fail(500, "rptErrBuild");
  }
  let data: Awaited<ReturnType<typeof collectVehicleDossier>>;
  try {
    // Граница — локации, где у членства человека есть право, а не все его депо (SG3).
    const orgIds = await deps.reportOrgIds(db, session);
    data = await deps.collect(db, { orgIds, companyId: session.company.id }, params);
  } catch (e) {
    // Машина вне компании сессии — такой же «не найдено», как машина вне локаций:
    // подробности границы наружу не отдаём.
    if (e instanceof DossierScopeError) return fail(404, "notFound");
    console.error("[reports/vehicle-dossier] collect:", e instanceof Error ? e.message : String(e));
    return fail(500, "rptErrBuild");
  }
  if (!data) return fail(404, "notFound");

  const org = data.vehicle.organization_id;
  const today = todayIn(data.company.timezone, deps.now());
  let document: ReportDocument;
  let loaded: Awaited<ReturnType<typeof loadDossierImages>>;
  try {
    const people = createPeople(data.people, {
      showNames: params.showNames,
      driverWord: t(params.locale, "rptWordDriver"),
      deletedWord: t(params.locale, "rptWordDeleted"),
      unknownWord: "—",
    });
    const ctx = makeContext(params.locale, data.company.timezone, today, people);
    const built = buildVehicleDossier(data, params, ctx);
    // Граница картинок — все локации компании (фото машины до переезда лежат под старой).
    // Список — ровно организации, прочитанные сборщиком по session.company.id.
    const companyOrgIds = [...data.locationNames.keys()];
    loaded = params.format === "pdf" && params.attachments !== "none"
      ? await deps.loadImages(db, companyOrgIds, built.images, data.marks)
      : { images: {}, shownPhotos: 0, totalPhotos: 0, failed: [], failedPhotos: [] };
    document = withPhotoNotes(built.document, loaded, params.locale);
  } catch (e) {
    console.error("[reports/vehicle-dossier] build:", e instanceof Error ? e.message : e);
    return fail(500, "rptErrBuild");
  }

  // Журнал — без персональных данных: только выбор человека и счётчики фото.
  const logged = await deps.audit(session, {
    organizationId: org,
    entityType: "vehicle",
    entityId: data.vehicle.id,
    report: "vehicle_dossier",
    details: {
      sections: params.sections,
      attachments: params.attachments,
      names: params.showNames,
      period: params.period,
      locale: params.locale,
      format: params.format,
      photosShown: loaded.shownPhotos,
      photosTotal: loaded.totalPhotos,
      photosFailed: loaded.failedPhotos.length,
    },
  });
  if (!logged) return fail(503, "errReportAuditFailed");
  await deps.track(session, REPORT_EXPORTED_ACTION, "ok");

  let file: Buffer;
  try {
    file = params.format === "pdf" ? await deps.renderPdf(document, loaded.images) : await deps.renderXlsx(document);
  } catch (e) {
    console.error("[reports/vehicle-dossier] render:", e instanceof Error ? e.message : e);
    return fail(500, "rptErrBuild");
  }

  const fileName = dossierFileName(document, params.format, today);
  const prefix = `${org}/dossier`;
  const path = `${prefix}/${deps.uuid()}.${params.format}`;
  const bucket = db.storage.from(REPORT_EXPORTS_BUCKET);
  try {
    const up = await bucket.upload(path, file, { contentType: CONTENT_TYPE[params.format], upsert: false });
    if (up.error) throw new Error(`upload: ${up.error.message}`);
    const signed = await bucket.createSignedUrl(path, SIGNED_URL_SECONDS, { download: fileName });
    if (signed.error || !signed.data?.signedUrl) throw new Error(`sign: ${signed.error?.message ?? "no url"}`);
    await removeStaleExports(bucket, prefix, deps.now());
    return Response.json({ url: signed.data.signedUrl, fileName }, { headers: { "cache-control": "private, no-store" } });
  } catch (e) {
    console.error("[reports/vehicle-dossier] storage:", e instanceof Error ? e.message : e);
    return fail(500, "rptErrStorage");
  }
}

/**
 * Пометки о фото перед рендером (решение контроллера 5): «показано N из M», когда
 * фото больше лимита, и «не загрузилось K», когда часть не скачалась. Пишутся в первый
 * выбранный раздел из «повреждения → водители → хронология». Исходный документ не меняется.
 */
/** Разделы с фото — в порядке, в котором пометка о фото ищет себе место. */
const PHOTO_NOTE_SECTIONS = ["damage", "drivers", "timeline"] as const;

export function withPhotoNotes(
  doc: ReportDocument,
  counts: { shownPhotos: number; totalPhotos: number; failedPhotos: string[] },
  locale: Locale,
): ReportDocument {
  const notes: { kind: "note"; text: string }[] = [];
  if (counts.totalPhotos > counts.shownPhotos) {
    notes.push({ kind: "note", text: tFormat(locale, "rptPhotosShown", { shown: counts.shownPhotos, total: counts.totalPhotos }) });
  }
  if (counts.failedPhotos.length > 0) {
    notes.push({ kind: "note", text: tFormat(locale, "rptPhotosFailed", { n: counts.failedPhotos.length }) });
  }
  if (!notes.length) return doc;
  // Фото приходят из повреждений, передач (водители) и хронологии — пометка встаёт в
  // первый из этих разделов, что есть в документе (IS2).
  const target = PHOTO_NOTE_SECTIONS.map((id) => doc.sections.find((s) => s.id === id)).find(Boolean);
  if (!target) return doc;
  return {
    ...doc,
    sections: doc.sections.map((s) => (s === target ? { ...s, blocks: [...notes, ...s.blocks] } : s)),
  };
}

/**
 * Уборка старых выгрузок организации: всё под `<org>/dossier/` старше суток. Наилучшее
 * усилие — ошибка пишется в лог и не роняет выгрузку. Сначала собираем пути страницами
 * (список по created_at, от старых), потом удаляем пачками: удаление посреди обхода
 * сдвинуло бы offset.
 */
export async function removeStaleExports(bucket: Bucket, prefix: string, now: Date): Promise<void> {
  try {
    const cutoff = now.getTime() - EXPORT_TTL_MS;
    const stale: string[] = [];
    for (let page = 0; page < LIST_MAX_PAGES; page++) {
      const { data, error } = await bucket.list(prefix, {
        limit: LIST_PAGE,
        offset: page * LIST_PAGE,
        sortBy: { column: "created_at", order: "asc" },
      });
      if (error) throw new Error(`list: ${error.message}`);
      const rows = data ?? [];
      let reachedFresh = false;
      for (const f of rows) {
        // Папки приходят без created_at — пропускаем.
        if (!f.created_at) continue;
        if (Date.parse(f.created_at) >= cutoff) {
          reachedFresh = true;
          break;
        }
        stale.push(`${prefix}/${f.name}`);
      }
      if (reachedFresh || rows.length < LIST_PAGE) break;
    }
    for (let i = 0; i < stale.length; i += LIST_PAGE) {
      const { error } = await bucket.remove(stale.slice(i, i + LIST_PAGE));
      if (error) throw new Error(`remove: ${error.message}`);
    }
  } catch (e) {
    console.error("[reports/vehicle-dossier] cleanup:", e instanceof Error ? e.message : e);
  }
}
