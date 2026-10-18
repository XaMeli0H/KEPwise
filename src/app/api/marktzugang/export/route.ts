// POST /api/marktzugang/export — выгрузки Marktzugang (этап 5, спек § 12, § 12.6).
//
// kind:
//   bnetza_checklist — чек-лист онлайн-формы BNetzA (немецкий PDF);
//   pq_ausfuellhilfe — Ausfüllhilfe к Eigenerklärung PQ-KEP (без подписи);
//   pq_package / client_package — сборный PDF: обложка + оригиналы в порядке списка;
//   file — оригинал одного документа пункта списка (`list`, `docId`), как есть.
//
// Порядок fail-closed, как у досье и Nachweis: сессия → право → данные на
// сегодня → журнал выгрузки (503) → сборка → хранилище → снимок (500: ссылки
// нет) → подписанная ссылка. Сгенерированные листы хранятся постоянно
// (`ma-exports/<company>/`), сборные PDF — сутки (`report-exports`).
import { NextResponse } from "next/server";
import { companyIdOf } from "@/lib/auth/active-org";
import { getSessionContext, hasModuleAccess, hasOrgContext } from "@/lib/auth/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { recordReportExport } from "@/lib/reports/audit-server";
import { REPORT_EXPORTS_BUCKET, removeStaleExports } from "@/lib/reports/export-storage-server";
import { renderPdf } from "@/lib/reports/render/pdf";
import { todayIn } from "@/lib/i18n/datetime";
import { legacyClientValue, legacyListCode } from "@/lib/org/client-legacy";
import { listShortName } from "@/lib/marktzugang/trackers";
import { t, tFormat } from "@/lib/i18n/messages";
import { exportFileName, fileCompanyLabel, storageDownloadName } from "@/lib/export/file-name";
import { fileSlug, packageComplete, packageFiles, type PackageEntry } from "@/lib/marktzugang/export-model";
import {
  PACKAGE_MAX_BYTES,
  buildAusfuellhilfe,
  buildBnetzaChecklist,
  buildPackageCover,
  concatPdfs,
  listEntries,
  loadExportContext,
  mergeOriginals,
  readOriginals,
  sha256,
  snapshotFigures,
  type ExportContext,
} from "@/lib/marktzugang/export-server";

export const runtime = "nodejs";
export const maxDuration = 300;

const SIGNED_URL_SECONDS = 600;
const KINDS = ["bnetza_checklist", "pq_ausfuellhilfe", "pq_package", "client_package", "file"] as const;
type Kind = (typeof KINDS)[number];
const FILE_KIND: Record<string, "bnetza_file" | "pq_file" | "client_file"> = {
  BNETZA: "bnetza_file",
  PQKEP: "pq_file",
  AUFTRAGGEBER: "client_file",
};

function fail(status: number, error: string, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ error, ...extra }, { status, headers: { "cache-control": "private, no-store" } });
}

export async function POST(req: Request) {
  const session = await getSessionContext();
  if (!session || !hasOrgContext(session)) return fail(401, "Unauthorized");
  if (!hasModuleAccess(session, "marktzugang")) return fail(403, "Forbidden");
  const body = (await req.json().catch(() => ({}))) as { kind?: string; list?: string; docId?: string };
  // Открытая до выпуска вкладка ещё шлёт старый вид пакета — тот же пакет (карта legacy).
  const asked = legacyClientValue(String(body.kind ?? ""));
  const kind = KINDS.find((k) => k === asked) as Kind | undefined;
  if (!kind) return fail(400, "errValueUnsupported");
  const orgId = session.organization!.id;
  const companyId = session.company?.id ?? companyIdOf(session.organization!);
  const today = todayIn(session.organization!.timezone);
  const support = Boolean(session.isPlatformAdmin && session.observerMode);

  let ctx: ExportContext;
  try {
    ctx = await loadExportContext(companyId, today, session.company?.name ?? session.organization!.name);
  } catch (e) {
    console.error("[marktzugang/export] load:", e instanceof Error ? e.message : e);
    return fail(500, "error");
  }
  if (!ctx.state.rights.canRead) return fail(403, "Forbidden");

  // Что выгружаем — до журнала: неверный запрос журнал не засоряет.
  const list = kind === "pq_package" || kind === "pq_ausfuellhilfe" ? "PQKEP" : kind === "client_package" ? "AUFTRAGGEBER" : kind === "bnetza_checklist" ? "BNETZA" : legacyListCode(String(body.list ?? ""));
  if (!FILE_KIND[list]) return fail(400, "errValueUnsupported");
  const entries = listEntries(ctx, list);
  let fileEntry: PackageEntry | null = null;
  if (kind === "file") {
    fileEntry = entries.find((e) => e.docId === body.docId && (e.status === "included" || e.status === "expired")) ?? null;
    if (!fileEntry) return fail(404, "errRecordGone");
  }

  // Журнал — у компании: выгружают её реестр, и из депо тоже (security-guard этапа 5).
  const logged = await recordReportExport(session, {
    organizationId: companyId,
    entityType: "organization",
    entityId: companyId,
    report: `marktzugang_${kind === "file" ? FILE_KIND[list] : kind}`,
    details: { company_id: companyId, list, doc_id: body.docId ?? null, support_session: support },
  });
  if (!logged) return fail(503, "errReportAuditFailed");

  const admin = createAdminClient();
  const stamp = today.replace(/-/g, "");
  const restrictedOut = !ctx.state.rights.canSeeRestricted && entries.some((e) => e.status === "later");
  // Сгенерированные листы и пакеты — немецкие документы, и «что» в имени немецкое:
  // «PQ-KEP Unterlagen – Фирма – 02.10.2026.pdf» (спек 02.10 § 2). Ключ объекта
  // Storage остаётся uuid; в подписанную ссылку идёт ASCII-вариант (П1).
  const listLabel = listShortName(list);
  const docName = (what: string) =>
    exportFileName({
      what,
      subject: restrictedOut ? t("de", "fileNameMaWithoutRestricted") : null,
      company: fileCompanyLabel(session),
      date: today,
      ext: "pdf",
    });

  let bytes: Uint8Array;
  let fileName: string;
  let bucket: "documents" | "ma-exports" | typeof REPORT_EXPORTS_BUCKET;
  let path: string | null;
  let documents: { doc_id: string; position: number; status: string; sha256?: string; skipped?: boolean; no_file?: boolean }[] = [];
  let snapshotKind: string = kind;

  try {
    if (kind === "file") {
      const doc = ctx.state.documents.find((d) => d.id === fileEntry!.docId)!;
      const [orig] = await readOriginals(companyId, [doc.id], ctx.state.documents);
      if (!orig) return fail(404, "errRecordGone");
      bytes = orig.bytes;
      const ext = (doc.file_path ?? "").split(".").pop()?.toLowerCase() || "pdf";
      const typeName = ctx.state.catalog.docTypes.get(doc.doc_type)?.name_de ?? doc.doc_type;
      fileName = `${listLabel}_${String(fileEntry!.position).padStart(2, "0")}_${fileSlug(typeName)}${fileEntry!.instanceKey ? `_${fileSlug(fileEntry!.instanceKey)}` : ""}_${doc.issued_on ?? stamp}.${ext}`;
      bucket = "documents";
      path = orig.path; // оригинал отдаём как есть, подписанной ссылкой
      documents = [{ doc_id: doc.id, position: fileEntry!.position, status: fileEntry!.status, sha256: orig.sha256 }];
      snapshotKind = FILE_KIND[list];
    } else if (kind === "bnetza_checklist" || kind === "pq_ausfuellhilfe") {
      const doc = kind === "bnetza_checklist" ? buildBnetzaChecklist(ctx, entries) : buildAusfuellhilfe(ctx);
      bytes = new Uint8Array(await renderPdf(doc, {}));
      fileName =
        kind === "bnetza_checklist"
          ? docName(t("de", "fileNameMaChecklist"))
          : exportFileName({
              what: t("de", "fileNameMaAusfuellhilfe"),
              company: fileCompanyLabel(session),
              date: today,
              ext: "pdf",
            });
      // Постоянно — в приватный бакет без политик (не `documents`: там его
      // прочёл бы любой член организации, а в Ausfüllhilfe бывает оборот).
      bucket = "ma-exports";
      path = `${companyId}/${crypto.randomUUID()}.pdf`;
      documents = entries.map((e) => ({ doc_id: e.docId ?? "", position: e.position, status: e.status }));
    } else {
      const files = packageFiles(entries);
      const originals = await readOriginals(companyId, files.map((e) => e.docId!), ctx.state.documents);
      const total = originals.reduce((n, o) => n + o.bytes.byteLength, 0);
      if (total > PACKAGE_MAX_BYTES) return fail(413, "maExportTooLarge");
      const { parts, skipped } = await mergeOriginals(originals);
      const noFile = new Set(files.filter((e) => !originals.some((o) => o.docId === e.docId)).map((e) => e.docId!));
      const cover = await renderPdf(buildPackageCover(ctx, list, entries, skipped, packageComplete(entries), noFile), {});
      bytes = await concatPdfs([new Uint8Array(cover), ...parts]);
      // Предел бакета выгрузок — 50 МБ: пересборка может перерасти оценку по оригиналам.
      if (bytes.byteLength > 50 * 1024 * 1024 - 1024) return fail(413, "maExportTooLarge");
      fileName = docName(tFormat("de", "fileNameMaPackage", { list: listLabel }));
      bucket = REPORT_EXPORTS_BUCKET;
      path = `${orgId}/marktzugang/${crypto.randomUUID()}.pdf`;
      documents = entries.map((e) => {
        const o = originals.find((x) => x.docId === e.docId);
        return {
          doc_id: e.docId ?? "",
          position: e.position,
          status: e.status,
          ...(o ? { sha256: o.sha256 } : {}),
          ...(e.docId && skipped.has(e.docId) ? { skipped: true } : {}),
          ...(e.docId && noFile.has(e.docId) ? { no_file: true } : {}),
        };
      });
    }
  } catch (e) {
    console.error("[marktzugang/export] build:", e instanceof Error ? e.message : e);
    return fail(500, "error");
  }

  const storage = admin.storage.from(bucket);
  try {
    if (kind !== "file") {
      const up = await storage.upload(path!, bytes, { contentType: "application/pdf", upsert: false });
      if (up.error) throw new Error(`upload: ${up.error.message}`);
    }
    // Снимок — до ссылки: что не записано, то не выдано (ТЗ § 3.9.5).
    const withTurnover = kind === "pq_ausfuellhilfe" && ctx.turnover !== null;
    const { data: snap, error: snapError } = await admin
      .from("ma_export_snapshots")
      .insert({
        organization_id: companyId,
        kind: snapshotKind,
        created_by: session.userId,
        support_session: support,
        includes_restricted: ctx.state.rights.canSeeRestricted,
        includes_turnover: withTurnover,
        figures: kind === "file" ? {} : snapshotFigures(ctx),
        documents,
        file_name: fileName,
        file_sha256: sha256(bytes),
        stored_path: bucket === "ma-exports" ? path : null,
        turnover: withTurnover ? ctx.turnover : null,
      })
      .select("id")
      .single();
    if (snapError || !snap) {
      if (kind !== "file") await storage.remove([path!]);
      throw new Error(`snapshot: ${snapError?.message ?? "no row"}`);
    }
    const signed = await storage.createSignedUrl(path!, SIGNED_URL_SECONDS, { download: storageDownloadName(fileName) });
    if (signed.error || !signed.data?.signedUrl) throw new Error(`sign: ${signed.error?.message ?? "no url"}`);
    if (bucket === REPORT_EXPORTS_BUCKET) await removeStaleExports(storage, `${orgId}/marktzugang`, new Date());
    return NextResponse.json(
      { url: signed.data.signedUrl, fileName, snapshotId: snap.id },
      { headers: { "cache-control": "private, no-store" } },
    );
  } catch (e) {
    console.error("[marktzugang/export] storage:", e instanceof Error ? e.message : e);
    return fail(500, "rptErrStorage");
  }
}
