// GET /api/inventory/counts/<id>/protocol?locale=<de|ru|ro|en|tr|pl>
//
// Inventurprotokoll — PDF пересчёта «Инвентаря» (спек § 9, п. 1). Ответ —
// { url, fileName, today }: подписанная ссылка на файл в приватном бакете
// report-exports; ошибки — { error: код }.
//
// Порядок неизменен и fail-closed, как у Nachweis инструктажа
// (`/api/reports/briefing`):
//   сессия (401) → право раздела (403) → наблюдатель без сеанса поддержки (403,
//   R14: то же правило, что у выгрузки реестра и наклеек) → параметры (400) → запись (404)
//   → журнал выгрузки (503: ни файла, ни ссылки) → картинки подписей
//   → печать → рендер (500) → хэш выданного PDF (503) → хранилище и ссылка (500).
// Журнал и хэш — ДО выдачи: незаписанная выгрузка не оставляет ни файла, ни ссылки.
//
// Протокол — тому, кто видит ВСЕ места пересчёта (`inventory_count_full_view`, 242):
// иначе строки, подписи и печать пришли бы урезанными RLS, и документ соврал бы.
// Организация пересчёта — его собственная: у пересчёта фирмы голова, у старого (до 240)
// — его локация; папка подписей, печать и хэш-журнал — по ней (печать старого не
// меняется). «Standort» у пересчёта фирмы — места из снимков строк.
//
// Открытый пересчёт отдаётся как «Vorläufig» (без печати), аннулированный — с
// плашкой. Слепой счёт: «должно быть» вещей по количеству у открытого пересчёта
// в документ не попадает вообще (`redactBlindLines` + построитель).
import { NextResponse } from "next/server";
import { getSessionContext, hasModuleAccess, hasOrgContext } from "@/lib/auth/session";
import { isObserverWithoutSupport } from "@/lib/auth/report-access";
import { createAdminClient } from "@/lib/supabase/admin";
import { recordReportExport } from "@/lib/reports/audit-server";
import { REPORT_EXPORTS_BUCKET, removeStaleExports } from "@/lib/reports/export-storage-server";
import { renderPdf } from "@/lib/reports/render/pdf";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { todayIn } from "@/lib/i18n/datetime";
import { LOCALES, resolveLocale, t, type Locale } from "@/lib/i18n/messages";
import { exportFileName, fileCompanyLabel, storageDownloadName } from "@/lib/export/file-name";
import type { ImageMap } from "@/lib/reports/document";
import { itemsCreatedByCount, loadCount } from "@/lib/inventory/count-query";
import { locationLabelsForCompany } from "@/lib/inventory/locations-server";
import {
  protocolDocument,
  redactBlindLines,
  signatureImageKey,
  type ProtocolData,
} from "@/lib/inventory/protocol-doc";
import {
  computeInventorySeal,
  inventurSignatureFolder,
  recordInventoryExportHash,
  sealedInventoryHash,
} from "@/lib/inventory/seal-server";

// react-pdf и шрифты с диска — только Node.
export const runtime = "nodejs";
export const maxDuration = 120;

/** Срок подписанной ссылки — как у остальных выгрузок: скачать хватает, из истории гаснет. */
const SIGNED_URL_SECONDS = 600;

function fail(status: number, code: string) {
  return NextResponse.json({ error: code }, { status, headers: { "cache-control": "private, no-store" } });
}

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id: countId } = await ctx.params;

  const session = await getSessionContext();
  if (!hasOrgContext(session)) return fail(401, "errSessionExpired");
  if (!hasModuleAccess(session, "inventory")) return fail(403, "errNoRightsHere");
  // Наблюдатель провайдера без сеанса поддержки смотрит экраны, но файлом данные
  // не выносит — и не пишет выгрузку в хэш-журнал клиента (R14).
  if (isObserverWithoutSupport(session)) return fail(403, "rptSupportOnly");

  if (!/^[0-9a-f-]{36}$/i.test(countId)) return fail(400, "rptErrParams");
  const asked = new URL(request.url).searchParams.get("locale");
  const locale: Locale = LOCALES.includes(asked as Locale) ? (asked as Locale) : resolveLocale(session.profile?.locale);

  // Полные данные (без `forCounter`): что скрыть при слепом счёте, решает документ,
  // а не чтение — у руководителя тот же PDF «Vorläufig» не должен выдавать остаток.
  let view: Awaited<ReturnType<typeof loadCount>>;
  // Вещи, заведённые этим пересчётом: у открытого строка обхода печатается
  // «erfasst» только по ним, вещь из реестра — «gefunden» (как экран проверки).
  let createdItemIds: Set<string>;
  try {
    [view, createdItemIds] = await Promise.all([
      loadCount(session, countId, { forCounter: false }),
      itemsCreatedByCount(session, countId),
    ]);
  } catch (e) {
    console.error("[inventory/protocol] read:", e instanceof Error ? e.message : e);
    return fail(500, "rptErrBuild");
  }
  if (!view) return fail(404, "errRecordGone");
  if (!view.fullView) return fail(403, "errNoRightsHere");
  const { count } = view;
  const closed = count.status === "closed";
  // Подписи, печать и хэш-журнал — по организации самого пересчёта.
  const orgId = count.organization_id;

  // id этой выгрузки: печатается на документе и идёт в хэш-журнал вместе с
  // SHA-256 готового PDF — копию, изменённую после выдачи, опознаёт несовпадение.
  const exportId = crypto.randomUUID();
  const logged = await recordReportExport(session, {
    organizationId: session.organization.id,
    entityType: "inventory_count",
    entityId: countId,
    report: "inventory_protocol",
    details: {
      count_no: count.count_no,
      status: count.status,
      blind_stock: count.blind_stock,
      lines: view.lines.length,
      locale,
      export_id: exportId,
    },
  });
  if (!logged) return fail(503, "errReportAuditFailed");

  // Подписи лежат в приватном бакете без политик на чтение под пользователем —
  // забираем сервисным ключом, уже ПОСЛЕ гарда и записи в журнал. Только из
  // папки ЭТОГО пересчёта своей организации: путь в строке мог быть записан в
  // обход действий, и без сверки выгрузка вшила бы в документ чужой файл.
  const admin = createAdminClient();
  const images: ImageMap = {};
  const missingSignatureIds: string[] = [];
  const folder = inventurSignatureFolder(orgId, countId);
  for (const s of view.signatures) {
    if (s.status !== "signed" || !s.signature_path) continue;
    const path = s.signature_path;
    const file =
      path.startsWith(folder) && !path.includes("..")
        ? await admin.storage.from(STORAGE_BUCKETS.signatures).download(path)
        : null;
    if (!file || file.error || !file.data) {
      // Строка подписи остаётся в документе: на её месте плашка «файла нет» и
      // пометка с числом. Молча пропустить значило бы отдать документ, где
      // подпись «есть», а картинки нет и ничто на это не указывает.
      missingSignatureIds.push(s.id);
      console.error("[inventory/protocol] подпись не скачалась", s.id, file?.error?.message);
      continue;
    }
    images[signatureImageKey(s.id)] = { mime: "image/png", data: Buffer.from(await file.data.arrayBuffer()) };
  }

  // Печать — только у закрытого: по текущим данным и записанная при закрытии.
  // Сбой чтения журнала — не «печати нет»: кидаем, а не печатаем «verändert».
  let seal: { stored: string | null; actual: string | null } = { stored: null, actual: null };
  if (closed) {
    try {
      const [actual, stored] = await Promise.all([computeInventorySeal(orgId, countId), sealedInventoryHash(orgId, countId)]);
      seal = { stored, actual };
    } catch (e) {
      console.error("[inventory/protocol] seal:", e instanceof Error ? e.message : e);
      return fail(500, "rptErrBuild");
    }
  }

  const org = session.organization;
  // Локация старого пересчёта — подпись его организации (как у места-локации, без
  // «Основная»); у пересчёта фирмы «Standort» строится из снимков строк в документе.
  let location = "";
  if (!count.company_wide) {
    try {
      location = (await locationLabelsForCompany(session)).find((l) => l.orgId === orgId)?.label ?? "";
    } catch (e) {
      console.error("[inventory/protocol] location label:", e instanceof Error ? e.message : e);
      return fail(500, "rptErrBuild");
    }
  }
  const data: ProtocolData = {
    company: session.company?.name ?? org.name ?? "",
    location,
    timeZone: org.timezone,
    generatedAt: new Date().toISOString(),
    exportId,
    count,
    lines: redactBlindLines(count, view.lines),
    entries: view.entries,
    signatures: view.signatures,
    places: view.places,
    counters: view.counters,
    missingSignatureIds,
    createdItemIds,
  };

  let file: Buffer;
  try {
    file = await renderPdf(protocolDocument(data, locale, seal), images);
  } catch (e) {
    console.error("[inventory/protocol] render:", e instanceof Error ? e.message : e);
    return fail(500, "rptErrBuild");
  }

  // SHA-256 выданного файла — в журнал ДО того, как файл уйдёт человеку:
  // незаписанная выгрузка не выдаётся (fail-closed, как журнал выгрузки).
  if (!(await recordInventoryExportHash(orgId, countId, exportId, file, session.userId))) {
    return fail(503, "errReportAuditFailed");
  }

  const today = todayIn(org.timezone);
  const provisional = count.status === "counting" || count.status === "review";
  // «Inventurprotokoll – <название> – Фирма – Дата»; открытый — с пометкой «Vorläufig».
  const name = exportFileName({
    what: t(locale, "invProtoFileName"),
    subject: provisional ? `${count.title} (${t(locale, "invProtoProvisional")})` : count.title,
    company: fileCompanyLabel(session),
    date: today,
    ext: "pdf",
  });
  // Выгрузки лежат под организацией сессии (её уборка), не пересчёта.
  const prefix = `${org.id}/inventory-protocol`;
  const path = `${prefix}/${crypto.randomUUID()}.pdf`;
  const bucket = admin.storage.from(REPORT_EXPORTS_BUCKET);
  try {
    const up = await bucket.upload(path, file, { contentType: "application/pdf", upsert: false });
    if (up.error) throw new Error(`upload: ${up.error.message}`);
    // В подписанную ссылку — ASCII-вариант; настоящее имя — в `fileName` ответа.
    const signed = await bucket.createSignedUrl(path, SIGNED_URL_SECONDS, { download: storageDownloadName(name) });
    if (signed.error || !signed.data?.signedUrl) throw new Error(`sign: ${signed.error?.message ?? "no url"}`);
    // Уборка прошлых выгрузок этой организации; ночной проход убирает за теми,
    // кто перестал выгружать.
    await removeStaleExports(bucket, prefix, new Date());
    return NextResponse.json(
      { url: signed.data.signedUrl, fileName: name, today },
      { headers: { "cache-control": "private, no-store" } },
    );
  } catch (e) {
    console.error("[inventory/protocol] storage:", e instanceof Error ? e.message : e);
    return fail(500, "rptErrStorage");
  }
}
