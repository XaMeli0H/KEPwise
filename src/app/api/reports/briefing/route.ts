// GET /api/reports/briefing?briefing=<id>&locale=<de|ru|ro|en|tr|pl>
//
// Nachweis der Unterweisung — документ для проверки (BG Verkehr,
// Gewerbeaufsicht). Ответ — { url, fileName }: подписанная ссылка на файл в
// приватном бакете report-exports; ошибки — { error: код }.
//
// Порядок неизменен и fail-closed, как у досье машины:
//   сессия (401) → право раздела (403) → параметры (400) → запись (404)
//   → журнал выгрузки (503: ни файла, ни ссылки) → картинки → рендер (500)
//   → хранилище и ссылка (500).
// Журнал ДО рендера: незаписанная выгрузка не оставляет файла нигде. Это не
// формальность — именно журнал отвечает на вопрос «кто выносил ведомость с
// подписями всего штата».
//
// Право здесь — `compliance` (раздел инструктажей), а НЕ «Отчёты»: право
// «Отчёты» открывает выгрузки целиком, а в этом файле ФИО и картинки подписей
// всей компании.
import { NextResponse } from "next/server";
import { canEditModule, getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { recordReportExport } from "@/lib/reports/audit-server";
import { REPORT_EXPORTS_BUCKET, removeStaleExports } from "@/lib/reports/export-storage-server";
import { renderPdf } from "@/lib/reports/render/pdf";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { todayIn } from "@/lib/i18n/datetime";
import { LOCALES, resolveLocale, type Locale } from "@/lib/i18n/messages";
import { getBriefing, getRoundList } from "@/lib/briefings/query";
import { isSheetScanPath } from "@/lib/briefings/paper-scan";
import { listTemplates } from "@/lib/briefings/template-copy-server";
import { briefingFileFolder, computeSeal, recordExportHash, sealedHash } from "@/lib/briefings/seal-server";
import { localizeNachweis } from "@/lib/briefings/nachweis-localize-server";
import {
  buildBriefingDocument,
  signatureImageKey,
  type NachweisParticipant,
} from "@/lib/briefings/export-server";
import type { ImageMap } from "@/lib/reports/document";

// react-pdf и шрифты с диска — только Node.
export const runtime = "nodejs";
export const maxDuration = 300;

/** Срок подписанной ссылки — как у досье: скачать хватает, из истории гаснет. */
const SIGNED_URL_SECONDS = 600;

/**
 * Тип файла подписи по расширению пути — его ставит сервер при загрузке
 * (`<participant>.png` у пальца, `paper-<participant>.<ext>` у скана), поэтому
 * расширению здесь можно верить. Чего нет в таблице, то не картинка: бумажный
 * скан в PDF в документ не встраивается, о нём говорит отдельная пометка.
 */
const SIGNATURE_MIME: Record<string, "image/png" | "image/jpeg"> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
};

function fail(status: number, code: string) {
  return NextResponse.json({ error: code }, { status, headers: { "cache-control": "private, no-store" } });
}

/** Имя файла — на немецком: Nachweis это термин, который ищут глазами в папке. */
function fileName(date: string, category: string): string {
  const safe = category.replace(/[^a-z_]/gi, "") || "unterweisung";
  return `Unterweisung_${safe}_${date}.pdf`;
}

export async function GET(request: Request) {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) return fail(401, "errSessionExpired");
  if (!canEditModule(session, "compliance")) return fail(403, "errNoRightsHere");

  const params = new URL(request.url).searchParams;
  const briefingId = params.get("briefing") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(briefingId)) return fail(400, "rptErrParams");
  const asked = params.get("locale");
  const locale: Locale = LOCALES.includes(asked as Locale)
    ? (asked as Locale)
    : resolveLocale(session.profile?.locale);

  const supabase = await createClient();
  const orgId = session.organization.id;

  const [briefing, roster] = await Promise.all([
    getBriefing(supabase, orgId, briefingId),
    getRoundList(supabase, orgId, briefingId),
  ]);
  if (!briefing) return fail(404, "errRecordGone");
  // Черновик — не доказательство: состав ещё меняется, подписи собираются.
  // Отдать его как Nachweis значит дать в руки проверяющему документ, который
  // завтра будет другим.
  if (briefing.status === "draft") return fail(400, "briefingProofIncomplete");

  // id этой выгрузки: печатается на документе и идёт в хэш-журнал вместе с
  // SHA-256 готового PDF — копию, изменённую после выдачи, опознаёт
  // несовпадение хэша по этому id (спек § 16).
  const exportId = crypto.randomUUID();

  const logged = await recordReportExport(session, {
    organizationId: orgId,
    entityType: "staff_briefing",
    entityId: briefingId,
    report: "briefing_nachweis",
    details: {
      category: briefing.category,
      briefing_date: briefing.briefing_date,
      status: briefing.status,
      participants: roster.filter((r) => r.status !== "voided").length,
      locale,
      export_id: exportId,
    },
  });
  if (!logged) return fail(503, "errReportAuditFailed");

  // Подписи лежат в приватном бакете без политик на чтение под пользователем —
  // забираем сервисным ключом, уже ПОСЛЕ гарда и записи в журнал.
  const admin = createAdminClient();
  const images: ImageMap = {};
  let missingSignatures = 0;
  // Бумажные подписи, приложенные PDF: картинкой не являются и в документ не
  // встраиваются. Раньше роут объявлял КАЖДЫЙ файл подписи как image/png —
  // на PDF-скане рендерер падал с «Unknown image format», и ведомость с такой
  // строкой не выгружалась ВООБЩЕ, то есть инструктаж лишался доказательства.
  const paperPdf = new Set<string>();
  // Подписи на одном бумажном листе, приложенном сканом на всю ведомость (200):
  // лист не встраивается в клетку каждого из сорока человек (сорок копий
  // страницы в документе), в клетке стоит «на бумаге», а пометка говорит, что
  // лист хранится в системе.
  const onSheet = new Set<string>();
  // Файлы читаем служебным ключом — значит, только из папки ЭТОЙ ведомости
  // своей организации (BS2): путь в строке мог быть записан в обход действий,
  // и без сверки выгрузка вшила бы в документ чужой файл.
  const folder = briefingFileFolder(orgId, briefingId);
  const ownPath = (path: string) => path.startsWith(folder) && !path.includes("..");
  for (const row of roster) {
    if (!row.signature_path || row.status === "voided") continue;
    if (!ownPath(row.signature_path)) {
      missingSignatures++;
      console.error("[reports/briefing] путь подписи вне папки ведомости", row.id);
      continue;
    }
    if (isSheetScanPath(row.signature_path)) {
      onSheet.add(row.id);
      continue;
    }
    const mime = SIGNATURE_MIME[row.signature_path.split(".").pop()?.toLowerCase() ?? ""];
    if (!mime) {
      paperPdf.add(row.id);
      continue;
    }
    const file = await admin.storage.from(STORAGE_BUCKETS.signatures).download(row.signature_path);
    if (file.error || !file.data) {
      // Файл не скачался — человек ОСТАЁТСЯ в разделе подписей: на его месте
      // печатается плашка «нет файла», а раздел получает пометку с числом.
      // Молча пропустить значило бы отдать документ, где в составе стоит
      // «Подписал» со временем, а подписи нет и ничто на это не указывает.
      missingSignatures++;
      console.error("[reports/briefing] подпись не скачалась", row.signature_path, file.error?.message);
      continue;
    }
    images[signatureImageKey(row.id)] = {
      mime,
      data: Buffer.from(await file.data.arrayBuffer()),
    };
  }

  const participants: NachweisParticipant[] = roster.map((row) => ({
    id: row.id,
    employee_name: row.employee_name,
    employee_code: row.employee_code,
    job_role: row.job_role,
    status: row.status,
    signed_at: row.signed_at,
    confirm_locale: row.confirm_locale,
    cycle_months: row.cycle_months,
    absent_reason: row.absent_reason,
    void_reason: row.void_reason,
    // Ключ у каждого, чья подпись должна быть в документе, — даже если файл не
    // скачался: тогда рендерер печатает плашку «нет файла» под его именем.
    signatureKey:
      row.signature_path && row.status !== "voided" && !paperPdf.has(row.id) && !onSheet.has(row.id)
        ? signatureImageKey(row.id)
        : null,
    onSheet: onSheet.has(row.id),
  }));

  // Подпись проводившего (DT2) — тем же приёмом и с той же сверкой папки.
  let instructorSignatureKey: string | null = null;
  if (briefing.instructor_signature_path) {
    instructorSignatureKey = signatureImageKey("instructor");
    const path = briefing.instructor_signature_path;
    const file = ownPath(path) ? await admin.storage.from(STORAGE_BUCKETS.signatures).download(path) : null;
    if (file && !file.error && file.data) {
      images[instructorSignatureKey] = { mime: "image/png", data: Buffer.from(await file.data.arrayBuffer()) };
    } else {
      missingSignatures++;
      console.error("[reports/briefing] подпись проводившего не скачалась", briefingId);
    }
  }

  // Отпечаток содержания по текущим данным и записанный при закрытии.
  const [currentSeal, closedSeal] = await Promise.all([computeSeal(orgId, briefingId), sealedHash(orgId, briefingId)]);

  // Редакция образца — только когда след есть: у своего материала спрашивать
  // нечего, а лишний поход в базу платит каждая выгрузка.
  const templateVersion = briefing.material_template_id
    ? ((await listTemplates(supabase)).find((x) => x.id === briefing.material_template_id)
        ?.version_label ?? null)
    : null;

  const today = todayIn(session.organization.timezone);
  const document = buildBriefingDocument(
    await localizeNachweis({
      // «Unternehmen» — фирма (головная организация), «Depot / Standort» —
      // локация, где инструктаж провели. У депо это его имя, у самой компании —
      // имя её основной локации (133): тот же расчёт, что в досье машины.
      company: session.company?.name ?? session.organization.name ?? "",
      location:
        session.organization.parent_id === null
          ? session.organization.location_name || null
          : session.organization.name,
      briefing: {
        id: briefing.id,
        category: briefing.category,
        title: briefing.title,
        content_summary: briefing.content_summary,
        briefing_date: briefing.briefing_date,
        duration_minutes: briefing.duration_minutes,
        instructor_name: briefing.instructor_name,
        instructor_role: briefing.instructor_role,
        job_roles: briefing.job_roles,
        hire_employee_id: briefing.hire_employee_id,
        participant_mode: briefing.participant_mode,
        material_name: briefing.material_name,
        material_template_version: templateVersion,
        delivery_mode: briefing.delivery_mode,
        comprehension_checked: briefing.comprehension_checked,
        comprehension_note: briefing.comprehension_note,
        questions_logged: briefing.questions_logged,
        status: briefing.status,
        closed_at: briefing.closed_at,
        annulled_at: briefing.annulled_at,
        annul_reason: briefing.annul_reason,
        held_at: briefing.held_at ?? null,
        instructor_signed_at: briefing.instructor_signed_at ?? null,
        instructorSignatureKey,
      },
      participants,
      seal: { exportId, current: currentSeal, sealed: closedSeal },
      generatedAt: new Date().toISOString(),
      timeZone: session.organization.timezone,
      missingSignatures,
      paperPdfScans: paperPdf.size,
      paperSheetSigned: onSheet.size,
    }, locale),
    locale,
  );

  let file: Buffer;
  try {
    file = await renderPdf(document, images);
  } catch (e) {
    console.error("[reports/briefing] render:", e instanceof Error ? e.message : e);
    return fail(500, "rptErrBuild");
  }

  // SHA-256 выданного файла — в журнал ДО того, как файл уйдёт человеку:
  // незаписанная выгрузка не выдаётся (fail-closed, как журнал выгрузки).
  if (!(await recordExportHash(orgId, briefingId, exportId, file, session.userId))) {
    return fail(503, "errReportAuditFailed");
  }

  const name = fileName(briefing.briefing_date, briefing.category);
  const prefix = `${orgId}/briefing`;
  const path = `${prefix}/${crypto.randomUUID()}.pdf`;
  const bucket = admin.storage.from(REPORT_EXPORTS_BUCKET);
  try {
    const up = await bucket.upload(path, file, { contentType: "application/pdf", upsert: false });
    if (up.error) throw new Error(`upload: ${up.error.message}`);
    const signed = await bucket.createSignedUrl(path, SIGNED_URL_SECONDS, { download: name });
    if (signed.error || !signed.data?.signedUrl) throw new Error(`sign: ${signed.error?.message ?? "no url"}`);
    // Уборка прошлых выгрузок этой организации; ночной проход убирает за теми,
    // кто перестал выгружать.
    await removeStaleExports(bucket, prefix, new Date());
    return NextResponse.json(
      { url: signed.data.signedUrl, fileName: name, today },
      { headers: { "cache-control": "private, no-store" } },
    );
  } catch (e) {
    console.error("[reports/briefing] storage:", e instanceof Error ? e.message : e);
    return fail(500, "rptErrStorage");
  }
}
