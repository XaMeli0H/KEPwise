// Файл-отчёт по сессии осмотра или ремонта: печатный HTML со схемой, метками
// и подписями. По умолчанию открывается в браузере (печать → PDF);
// ?download=1 отдаёт как файл. Доступ — просмотр автопарка или осмотров (28.09).

import { authorNames } from "@/lib/auth/authors";
import { NextResponse } from "next/server";
import { damageDateStr } from "@/lib/fleet/damage-date";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSessionContext, canEditModule, hasModuleAccess } from "@/lib/auth/session";
import { t } from "@/lib/i18n/messages";
import { REPORT_LOCALE } from "@/lib/report/report-locale";
import { pickNoteTranslation, type NoteTranslations } from "@/lib/i18n/note-translations";
import {
  backfillInspectionNoteTranslations,
  backfillRepairNoteTranslation,
} from "@/lib/fleet/note-backfill";
import {
  buildInspectionReportFile,
  buildRepairReportFile,
  type ReportSignature,
} from "@/lib/report/damage-report-html";
import type {
  DamageMark,
  DamageType,
  MarkKind,
  SignatureRole,
  SketchPoint,
  VehicleView,
} from "@/types/vehicle-inspection";
import { contentDisposition } from "@/lib/export/file-name";
import { downloadCompanyFile } from "@/lib/storage/moved-files-server";

interface MarkRow {
  id: string;
  view: string;
  zone_id: string;
  label: string;
  damage_type: string | null;
  mark_kind: string;
  points: SketchPoint[] | null;
  photo_url?: string | null;
}

async function photosOf(
  supabase: Awaited<ReturnType<typeof createClient>>,
  rows: MarkRow[],
): Promise<{ num: number; dataUrl: string }[]> {
  const out: { num: number; dataUrl: string }[] = [];
  for (let i = 0; i < rows.length; i++) {
    const path = rows[i].photo_url;
    if (!path) continue;
    const { data: blob, error } = await supabase.storage
      .from("damage-photos")
      .download(path);
    if (blob) {
      out.push({
        num: i + 1,
        dataUrl: `data:image/jpeg;base64,${Buffer.from(await blob.arrayBuffer()).toString("base64")}`,
      });
    } else {
      // Диагностика «фото нет в отчёте»: путь есть, но объект не скачался
      console.error("[damage-report] photo download failed:", path, error?.message);
    }
  }
  return out;
}

function toMark(m: MarkRow): DamageMark {
  return {
    view: m.view as VehicleView,
    zoneId: m.zone_id,
    label: m.label,
    damageType: (m.damage_type as DamageType | null) ?? null,
    markKind: m.mark_kind as MarkKind,
    points: m.points,
  };
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string; reportId: string }> },
) {
  const { id: vehicleId, reportId } = await params;
  // reportId идёт в PostgREST-фильтр `.or()` и в storage-ключ — строго UUID,
  // иначе спецсимволы (`,` `.` `)`) могли бы менять выражение фильтра (инъекция).
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!UUID_RE.test(vehicleId) || !UUID_RE.test(reportId)) {
    return new NextResponse("not found", { status: 404 });
  }
  const session = await getSessionContext();
  if (!session?.organization) return new NextResponse("unauthorized", { status: 401 });
  // Акт видят и скачивают все с ПРОСМОТРОМ автопарка или осмотров (решение
  // владельца 28.09); заводят и подписывают — с правом изменять (экран и
  // действия). Просмотр, а не canEditModule: в режиме «только чтение» подписки
  // акт тоже нужен — его отдают страховой.
  if (!hasModuleAccess(session, "inspection") && !hasModuleAccess(session, "fleet")) {
    return new NextResponse("forbidden", { status: 403 });
  }
  // Кэш перевода заметок дописывает функция с правом `inspection: edit` (048);
  // у зрителя она откажет, а перевод DeepL на каждом открытии — трата ключа.
  const canBackfill = canEditModule(session, "inspection") || canEditModule(session, "fleet");
  const orgId = session.organization.id;
  // Акт собирается по-немецки независимо от языка зрителя (REPORT_LOCALE, 23.10):
  // то же, что лежит снимком, — иначе пересобранный и подписанный отличались бы языком.
  const locale = REPORT_LOCALE;
  const supabase = await createClient();

  const { data: vehicle } = await supabase
    .from("vehicles")
    .select("plate_number")
    .eq("id", vehicleId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!vehicle) return new NextResponse("not found", { status: 404 });

  // Пояс фирмы, не сервера (M7, 27.09): на Vercel сервер живёт в UTC.
  const dateStr = (iso: string) => damageDateStr(iso, locale, session.organization!.timezone);
  // Только госномер: внутренний номер парка в документах не нужен (23.10).
  const vehicleLabel = vehicle.plate_number;
  const orgName = session.organization.name;

  const url = new URL(request.url);
  if (url.searchParams.get("snapshot") === "1") {
    // SEC3 (28.09): снимок отдаём, только если reportId — осмотр или ремонт
    // ИМЕННО этой машины в этой локации. До этого путь собирался из одного
    // reportId, и по ссылке любой машины скачивался любой снимок бакета
    // `reports/<локация>/…` — в том числе акт передачи с подписями.
    const [{ data: ownInspection }, { data: ownRepair }] = await Promise.all([
      supabase
        .from("vehicle_damage_inspections")
        .select("id")
        .eq("id", reportId)
        .eq("vehicle_id", vehicleId)
        .eq("organization_id", orgId)
        .maybeSingle(),
      supabase
        .from("vehicle_damage_repairs")
        .select("id")
        .eq("id", reportId)
        .eq("vehicle_id", vehicleId)
        .eq("organization_id", orgId)
        .maybeSingle(),
    ]);
    if (!ownInspection && !ownRepair) return new NextResponse("not found", { status: 404 });
    // Путь — из журнала хэшей: после переезда машины снимок остаётся под
    // префиксом старой локации, а строка журнала переезжает вместе с актом.
    const { data: hashPath } = await supabase
      .from("vehicle_damage_report_hashes")
      .select("snapshot_path")
      .eq("organization_id", orgId)
      .eq(ownInspection ? "inspection_id" : "repair_id", reportId)
      .maybeSingle();
    const path = (hashPath?.snapshot_path as string | null) ?? `${orgId}/${reportId}.html`;
    const prefix = path.split("/")[0];
    let { data: blob } = await supabase.storage.from("reports").download(path);
    // Старая локация той же компании, где у человека нет права: служебным
    // ключом — ПОСЛЕ проверки выше и только внутри своей компании.
    if (!blob && prefix !== orgId && session.depots.some((d) => d.id === prefix)) {
      try {
        ({ data: blob } = await createAdminClient().storage.from("reports").download(path));
      } catch (e) {
        console.error("[damage-report] snapshot via service key failed:", e instanceof Error ? e.message : e);
      }
    }
    if (!blob) return new NextResponse("not found", { status: 404 });
    return new NextResponse(await blob.text(), {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Disposition": contentDisposition(`kepwise-report-snapshot-${reportId.slice(0, 8)}.html`),
      },
    });
  }

  const { data: hashRow } = await supabase
    .from("vehicle_damage_report_hashes")
    .select("sha256")
    .eq("organization_id", orgId)
    .or(`inspection_id.eq.${reportId},repair_id.eq.${reportId}`)
    .maybeSingle();
  const sha256 = hashRow?.sha256 ?? null;

  // Скачиваемый файл — чистый (без кнопок), онлайн-просмотр — с «Поделиться»/«←».
  const download = url.searchParams.get("download") === "1";
  const buildOpts = { interactive: !download };

  let file: { filename: string; html: string } | null = null;

  const { data: inspection } = await supabase
    .from("vehicle_damage_inspections")
    .select(
      "id, submitted_at, created_at, created_by, culprit_note, culprit_note_i18n, repair_cost_estimate, estimate_note, estimate_note_i18n, " +
        "culprit:employees(full_name), " +
        "marks:vehicle_damage_marks(id, view, zone_id, label, damage_type, mark_kind, points, photo_url), " +
        "signatures:vehicle_damage_signatures(role, signer_name, signature_path, signed_at), " +
        "completion:vehicle_damage_inspection_completions(culprit_note, culprit_note_i18n, repair_cost_estimate, estimate_note, estimate_note_i18n, culprit:employees(full_name))",
    )
    .eq("id", reportId)
    .eq("vehicle_id", vehicleId)
    .eq("organization_id", orgId)
    .eq("status", "submitted")
    .maybeSingle();

  if (inspection) {
    const insp = inspection as unknown as {
      created_by: string | null;
      id: string;
      submitted_at: string | null;
      created_at: string;
      culprit_note: string | null;
      culprit_note_i18n: NoteTranslations | null;
      repair_cost_estimate: number | string | null;
      estimate_note: string | null;
      estimate_note_i18n: NoteTranslations | null;
      culprit: { full_name: string } | null;
      marks: MarkRow[];
      signatures: { role: string; signer_name: string; signature_path: string; signed_at: string }[];
      completion: {
        culprit_note: string | null;
        culprit_note_i18n: NoteTranslations | null;
        repair_cost_estimate: number | string | null;
        estimate_note: string | null;
        estimate_note_i18n: NoteTranslations | null;
        culprit: { full_name: string } | null;
      } | null;
    };
    // Старые сессии без кэша перевода — дозаполняем лениво (только пустой кэш).
    const noteI18n = canBackfill
      ? await backfillInspectionNoteTranslations(supabase, insp)
      : { culprit: insp.culprit_note_i18n, estimate: insp.estimate_note_i18n };
    const completion = insp.completion ?? null;
    const signatures: ReportSignature[] = await Promise.all(
      insp.signatures.map(async (s) => {
        // Подпись лежит в `<локация>/<id осмотра>/…`; после переезда машины — под старой
        // локацией. Без запасного пути отчёт пересобрался бы без подписи, молча.
        const blob = await downloadCompanyFile(session, "signatures", s.signature_path, (rest) => rest.length === 2 && rest[0] === insp.id);
        const dataUrl = blob
          ? `data:image/png;base64,${Buffer.from(await blob.arrayBuffer()).toString("base64")}`
          : null;
        return {
          role: s.role as SignatureRole,
          name: s.signer_name,
          dataUrl,
          signedAtStr: dateStr(s.signed_at),
        };
      }),
    );
    file = buildInspectionReportFile(locale, {
      sha256,
      photos: await photosOf(supabase, insp.marks),
      orgName,
      vehicleLabel,
      dateStr: dateStr(insp.submitted_at ?? insp.created_at),
      inspectorName:
        insp.signatures.find((s) => s.role === "inspector")?.signer_name ?? "—",
      // Ответственный — тот, кто провёл осмотр в программе (05.10).
      responsibleName: insp.created_by ? ((await authorNames(supabase, [insp.created_by])).get(insp.created_by) ?? null) : null,
      culpritName: insp.culprit?.full_name ?? completion?.culprit?.full_name ?? null,
      culpritNote: insp.culprit_note ?? completion?.culprit_note ?? null,
      culpritNoteTr: insp.culprit_note
        ? pickNoteTranslation(noteI18n.culprit, locale, insp.culprit_note)
        : completion?.culprit_note
          ? pickNoteTranslation(completion.culprit_note_i18n, locale, completion.culprit_note)
          : null,
      estimate:
        insp.repair_cost_estimate != null
          ? Number(insp.repair_cost_estimate)
          : completion?.repair_cost_estimate != null
            ? Number(completion.repair_cost_estimate)
            : null,
      estimateNote: insp.estimate_note ?? completion?.estimate_note ?? null,
      estimateNoteTr: insp.estimate_note
        ? pickNoteTranslation(noteI18n.estimate, locale, insp.estimate_note)
        : completion?.estimate_note
          ? pickNoteTranslation(completion.estimate_note_i18n, locale, completion.estimate_note)
          : null,
      marks: insp.marks.map(toMark),
      signatures,
      sessionId: insp.id,
    }, buildOpts);
  } else {
    const { data: repair } = await supabase
      .from("vehicle_damage_repairs")
      .select(
        "id, created_at, note, note_i18n, actual_cost, created_by, " +
          "items:vehicle_damage_repair_items(resolution, mark:vehicle_damage_marks(id, view, zone_id, label, damage_type, mark_kind, points, photo_url))",
      )
      .eq("id", reportId)
      .eq("vehicle_id", vehicleId)
      .eq("organization_id", orgId)
      .maybeSingle();
    if (repair) {
      const rep = repair as unknown as {
        id: string;
        created_at: string;
        note: string | null;
        note_i18n: NoteTranslations | null;
        actual_cost: number | string | null;
        created_by: string | null;
        items: { resolution: string; mark: MarkRow }[];
      };
      let performedBy = "—";
      if (rep.created_by) {
        const { data: prof } = await supabase
          .from("profiles")
          .select("full_name")
          .eq("id", rep.created_by)
          .maybeSingle();
        performedBy = prof?.full_name ?? "—";
      }
      file = buildRepairReportFile(locale, {
        sha256,
        photos: await photosOf(supabase, rep.items.map((it) => it.mark)),
        orgName,
        vehicleLabel,
        dateStr: dateStr(rep.created_at),
        performedBy,
        actualCost: rep.actual_cost != null ? Number(rep.actual_cost) : null,
        items: rep.items.map((it) => ({
          mark: toMark(it.mark),
          resolutionLabel: t(locale, it.resolution === "repaired" ? "resolutionRepaired" : "resolutionReplaced"),
        })),
        note: rep.note,
        noteTr: pickNoteTranslation(canBackfill ? await backfillRepairNoteTranslation(supabase, rep) : rep.note_i18n, locale, rep.note),
        sessionId: rep.id,
      }, buildOpts);
    }
  }

  if (!file) return new NextResponse("not found", { status: 404 });

  return new NextResponse(file.html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      ...(download ? { "Content-Disposition": contentDisposition(file.filename) } : {}),
    },
  });
}
