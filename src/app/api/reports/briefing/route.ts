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
import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { canEditModule, editRefusalCode, getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { recordReportExport } from "@/lib/reports/audit-server";
import { REPORT_EXPORTS_BUCKET, removeStaleExports } from "@/lib/reports/export-storage-server";
import { renderPdf } from "@/lib/reports/render/pdf";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { todayIn } from "@/lib/i18n/datetime";
import { LOCALES, resolveLocale, t, tFormat, type Locale } from "@/lib/i18n/messages";
import { exportFileName, fileCompanyLabel, storageDownloadName } from "@/lib/export/file-name";
import { getBriefing, getRoundList } from "@/lib/briefings/query";
import { isPaperSignaturePath, isSheetScanPath, sniffPaperScan } from "@/lib/briefings/paper-scan";
import { preparePaperSignature } from "@/lib/briefings/paper-signature-server";
import {
  MAX_ANNEX_BYTES,
  appendAnnexes,
  isReadablePdf,
  planAnnexes,
  prepareScanImage,
  type AnnexContent,
  type AnnexPage,
} from "@/lib/briefings/annex-server";
import { listTemplates } from "@/lib/briefings/template-copy-server";
import { briefingFileFolder, computeSeal, recordExportHash, sealedHash } from "@/lib/briefings/seal-server";
import { localizeNachweis } from "@/lib/briefings/nachweis-localize-server";
import {
  buildAnnexText,
  buildBriefingDocument,
  rosterOrder,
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
 * Тип файла подписи пальцем по расширению пути — его ставит сервер при
 * загрузке (`<participant>.png`), поэтому расширению здесь можно верить.
 * Бумажные сканы идут другим путём — приложениями в конце документа, и их тип
 * определяется по первым байтам (`sniffPaperScan`).
 */
const SIGNATURE_MIME: Record<string, "image/png" | "image/jpeg"> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
};

type PaperFileBytes = { bytes: Buffer | null; hash: string | null; type: "image" | "pdf" | null };

/**
 * Страницы приложений: содержимое каждого файла и его шапка. Фото — пережатая
 * копия для показа; PDF — как есть, если pdf-lib его разбирает. Чего вклеить
 * нельзя (битый или зашифрованный PDF, чужой формат, вышли за бюджет байтов),
 * то получает страницу «liegt im System und wird gesondert vorgelegt» — и это
 * НЕ «неполный документ»: файл на месте, его показывают отдельно, как и до
 * 05.10. «Не скачался» — другое: тогда «bitte erneut exportieren».
 */
async function annexPages(
  items: ReturnType<typeof planAnnexes<Awaited<ReturnType<typeof getRoundList>>[number]>>["items"],
  files: Map<string, PaperFileBytes>,
  ctx: {
    exportId: string;
    briefing: Parameters<typeof buildAnnexText>[0]["briefing"];
    timeZone: string | null;
    footerLeft: string;
    locale: Locale;
  },
): Promise<AnnexPage[]> {
  const { locale } = ctx;
  const separate: AnnexContent = { kind: "text", text: t(locale, "briefingAnnexSeparate") };
  let budget = 0;
  const pages: AnnexPage[] = [];
  for (const item of items) {
    const file = files.get(item.path);
    let content: AnnexContent = separate;
    let kind: "image" | "pdf" | "none" = "none";
    if (!file?.bytes) {
      content = { kind: "text", text: t(locale, "briefingAnnexMissing") };
    } else if (file.type === "pdf") {
      if (budget + file.bytes.length <= MAX_ANNEX_BYTES && (await isReadablePdf(file.bytes))) {
        content = { kind: "pdf", data: file.bytes };
        kind = "pdf";
        budget += file.bytes.length;
      }
    } else if (file.type === "image") {
      try {
        const img = await prepareScanImage(file.bytes);
        if (budget + img.data.length <= MAX_ANNEX_BYTES) {
          content = { kind: "image", ...img };
          kind = "image";
          budget += img.data.length;
        }
      } catch (e) {
        console.error("[reports/briefing] скан не читается как картинка", item.path, e instanceof Error ? e.message : e);
      }
    }
    const text = buildAnnexText(
      {
        no: item.no,
        people: item.people,
        revoked: item.revoked,
        hash: file?.hash ?? null,
        kind,
        exportId: ctx.exportId,
        briefing: ctx.briefing,
        timeZone: ctx.timeZone,
      },
      locale,
    );
    pages.push({
      no: item.no,
      ...text,
      content,
      footerLeft: ctx.footerLeft,
      footerRight: (k, m) => tFormat(locale, "briefingAnnexFooter", { n: item.no, k, m }),
    });
  }
  return pages;
}

function fail(status: number, code: string) {
  return NextResponse.json({ error: code }, { status, headers: { "cache-control": "private, no-store" } });
}

export async function GET(request: Request) {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) return fail(401, "errSessionExpired");
  if (!canEditModule(session, "compliance")) return fail(403, editRefusalCode(session, "errNoRightsHere"));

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
  // Подписи на одном бумажном листе, приложенном сканом на всю ведомость (200)
  // — для служебной пометки о дне загрузки листа.
  const onSheet = new Set<string>();
  // Бумажные сканы (05.10) — приложениями «Anlage N» в конце документа, а не
  // картинкой в клетке: лист A4, ужатый до клетки подписи, был серым пятном,
  // а PDF-скан и общий лист раньше не печатались вовсе. Каждый файл качается
  // один раз, даже если на нём сорок человек.
  const paperFiles = new Map<string, PaperFileBytes>();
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
    // Фото ТОЛЬКО подписи с бумаги (13.10) — картинкой в клетке ведомости, как
    // подпись пальцем: бумага приводится к белому, файл в хранилище не меняется.
    if (row.status === "paper" && isPaperSignaturePath(row.signature_path)) {
      const file = await admin.storage.from(STORAGE_BUCKETS.signatures).download(row.signature_path);
      try {
        if (file.error || !file.data) throw new Error(file.error?.message ?? "no data");
        images[signatureImageKey(row.id)] = {
          mime: "image/png",
          data: await preparePaperSignature(Buffer.from(await file.data.arrayBuffer())),
        };
      } catch (e) {
        // Как у подписи пальцем: человек остаётся в ведомости с плашкой «нет файла».
        missingSignatures++;
        console.error("[reports/briefing] фото подписи не приложилось", row.signature_path, e instanceof Error ? e.message : e);
      }
      continue;
    }
    if (row.status === "paper") {
      if (isSheetScanPath(row.signature_path)) onSheet.add(row.id);
      paperFiles.set(row.signature_path, { bytes: null, hash: null, type: null });
      continue;
    }
    const mime = SIGNATURE_MIME[row.signature_path.split(".").pop()?.toLowerCase() ?? ""];
    const file = mime ? await admin.storage.from(STORAGE_BUCKETS.signatures).download(row.signature_path) : null;
    if (!mime || !file || file.error || !file.data) {
      // Файл не скачался — человек ОСТАЁТСЯ в разделе подписей: на его месте
      // печатается плашка «нет файла», а раздел получает пометку с числом.
      // Молча пропустить значило бы отдать документ, где в составе стоит
      // «Подписал» со временем, а подписи нет и ничто на это не указывает.
      missingSignatures++;
      console.error("[reports/briefing] подпись не скачалась", row.signature_path, file?.error?.message);
      continue;
    }
    images[signatureImageKey(row.id)] = {
      mime,
      data: Buffer.from(await file.data.arrayBuffer()),
    };
  }

  // Бумажные файлы — по четыре параллельно: лист до 15 МБ, фото до 2 МБ.
  const paperPaths = [...paperFiles.keys()];
  for (let i = 0; i < paperPaths.length; i += 4) {
    await Promise.all(
      paperPaths.slice(i, i + 4).map(async (path) => {
        const file = await admin.storage.from(STORAGE_BUCKETS.signatures).download(path);
        if (file.error || !file.data) {
          console.error("[reports/briefing] скан не скачался", path, file.error?.message);
          return;
        }
        const bytes = Buffer.from(await file.data.arrayBuffer());
        const sniffed = sniffPaperScan(bytes.subarray(0, 16));
        paperFiles.set(path, {
          bytes,
          // Хеш исходных байтов — как лежат в хранилище: по нему проверяющий
          // сверяет копию в документе с оригиналом, и по нему же склеиваются
          // одинаковые файлы.
          hash: createHash("sha256").update(bytes).digest("hex"),
          type: !sniffed ? null : sniffed.contentType === "application/pdf" ? "pdf" : "image",
        });
      }),
    );
  }
  // Скан не скачался — у каждого человека с него нет доказательства в
  // документе: так и считаем, на человека (пометка «не приложилось N»).
  for (const row of roster) {
    if (row.status === "paper" && row.signature_path && paperFiles.get(row.signature_path)?.bytes === null) {
      missingSignatures++;
    }
  }
  // Нумерация приложений — порядком ведомости на языке документа: «Anlage 1»
  // у первой бумажной строки сверху.
  const annexPlan = planAnnexes(
    rosterOrder(roster, locale),
    roster.filter((r) => r.status === "voided"),
    (path) => paperFiles.get(path)?.hash ?? `path:${path}`,
  );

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
    // Ключ у каждого, чья подпись пальцем должна быть в документе, — даже если
    // файл не скачался: тогда рендерер печатает плашку «нет файла» под его
    // именем. У бумажной строки картинки в клетке нет — там ссылка на приложение.
    signatureKey:
      row.signature_path &&
      row.status !== "voided" &&
      (row.status !== "paper" || isPaperSignaturePath(row.signature_path))
        ? signatureImageKey(row.id)
        : null,
    paperSignature: row.status === "paper" && isPaperSignaturePath(row.signature_path),
    onSheet: onSheet.has(row.id),
    annex: annexPlan.byParticipant.get(row.id) ?? null,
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
  const nachweis = await localizeNachweis({
      // «Unternehmen» — фирма (головная организация); депо в шапке нет (владелец 28.09).
      company: session.company?.name ?? session.organization.name ?? "",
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
      annexCount: annexPlan.items.length,
    }, locale);
  const document = buildBriefingDocument(nachweis, locale);

  let file: Buffer;
  try {
    file = await renderPdf(document, images);
    if (annexPlan.items.length > 0) {
      file = await appendAnnexes(
        file,
        await annexPages(annexPlan.items, paperFiles, {
          exportId,
          briefing: nachweis.briefing,
          timeZone: session.organization.timezone,
          footerLeft: document.footerNote ?? `KEPwise · ${document.title}`,
          locale,
        }),
        t(locale, "briefingAnnexSeparate"),
      );
    }
  } catch (e) {
    console.error("[reports/briefing] render:", e instanceof Error ? e.message : e);
    return fail(500, "rptErrBuild");
  }

  // SHA-256 выданного файла — в журнал ДО того, как файл уйдёт человеку:
  // незаписанная выгрузка не выдаётся (fail-closed, как журнал выгрузки).
  if (!(await recordExportHash(orgId, briefingId, exportId, file, session.userId))) {
    return fail(503, "errReportAuditFailed");
  }

  // «Unterweisung – <тема> – Фирма – Дата» на языке документа (спек 02.10 § 2).
  // В подписанную ссылку — ASCII-вариант (П1); настоящее имя — в `fileName` ответа.
  const name = exportFileName({
    what: t(locale, "fileNameBriefing"),
    subject: briefing.title,
    company: fileCompanyLabel(session),
    date: today,
    ext: "pdf",
  });
  const prefix = `${orgId}/briefing`;
  const path = `${prefix}/${crypto.randomUUID()}.pdf`;
  const bucket = admin.storage.from(REPORT_EXPORTS_BUCKET);
  try {
    const up = await bucket.upload(path, file, { contentType: "application/pdf", upsert: false });
    if (up.error) throw new Error(`upload: ${up.error.message}`);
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
    console.error("[reports/briefing] storage:", e instanceof Error ? e.message : e);
    return fail(500, "rptErrStorage");
  }
}
