"use server";

import { todayIn } from "@/lib/i18n/datetime";
import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSessionContext, canEditModule, editRefusalCode } from "@/lib/auth/session";
import { isValidMark, zoneLabelKey } from "@/lib/fleet/damage-marks";
import {
  hasRequiredSignatures,
  parseSignatureDataUrl,
} from "@/lib/fleet/damage-sessions";
import { t, resolveLocale } from "@/lib/i18n/messages";
import { REPORT_LOCALE } from "@/lib/report/report-locale";
import { translateNote } from "@/lib/i18n/deepl";
import {
  buildInspectionReportFile,
  buildRepairReportFile,
} from "@/lib/report/damage-report-html";
import { orgDateStr } from "@/lib/report/report-date";
import { photoDataUrls } from "@/lib/report/photo-data-urls";
import { recordDoneWork } from "@/lib/actions/repairs";
import type {
  BodyRepairWorkshopRecord,
  SaveInspectionResult,
  InspectionSessionPayload,
  BodyRepairPayload,
} from "@/types/vehicle-inspection";

const SIGNATURE_ROLES = new Set(["driver", "inspector", "witness"]);
const RESOLUTIONS = new Set(["repaired", "replaced"]);
const MAX_NOTE = 2000;

// Снимок отчёта в бакет reports + SHA-256 в append-only журнал. Ошибка не роняет
// фиксацию (журнал — усиление доказательства, источник правды — БД).
async function storeReportSnapshot(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  ref: { inspectionId?: string; repairId?: string },
  html: string,
): Promise<void> {
  try {
    const sessionId = ref.inspectionId ?? ref.repairId!;
    const path = `${orgId}/${sessionId}.html`;
    // Сервисным ключом: с миграции 287 у людей нет права вставки в бакет `reports`
    // (см. комментарий в storeReportSnapshotForAll, vehicle-handover-actions.ts).
    const { error: upErr } = await createAdminClient()
      .storage.from("reports")
      .upload(path, Buffer.from(html, "utf8"), { contentType: "text/html; charset=utf-8", upsert: false });
    if (upErr) return;
    const sha256 = createHash("sha256").update(html, "utf8").digest("hex");
    await supabase.from("vehicle_damage_report_hashes").insert({
      organization_id: orgId,
      inspection_id: ref.inspectionId ?? null,
      repair_id: ref.repairId ?? null,
      sha256,
      snapshot_path: path,
    });
  } catch {
    // намеренно молча
  }
}

function noteOk(v: string | null | undefined): boolean {
  return v == null || (typeof v === "string" && v.length <= MAX_NOTE);
}

/** Результат фиксации осмотра + судьба связи с ДТП (см. `linkInspectionToAccident`). */
export interface SubmitInspectionResult extends SaveInspectionResult {
  /**
   * Акт сохранён, но к ДТП не привязался. Отдельный флаг, а не ошибка: акт —
   * документ с подписями, терять его из-за неудавшейся связи нельзя. Экран
   * говорит об этом словами и отправляет привязать вручную в карточке ДТП.
   */
  linkFailed?: boolean;
}

/**
 * ДТП своё, этой машины и не помеченное ошибочным? Служебным клиентом и по той
 * же причине, что и связь ниже: политика `accidents select` (164) требует права
 * `incidents`, а спросить это должен и тот, у кого его нет (обычный путь акта).
 *
 * Отдельной функцией, потому что ответ нужен ДВАЖДЫ и в разные моменты: до
 * создания акта — как пропуск в поток ДТП для человека без прав на автопарк, и
 * после — как граница самой связи. Два ответа на один вопрос однажды разошлись
 * бы, и пропуск оказался бы шире связи.
 */
async function accidentAllowsInspection(
  orgId: string,
  accidentId: string,
  vehicleId: string,
): Promise<boolean> {
  try {
    const { data } = await createAdminClient()
      .from("accidents")
      .select("id")
      .eq("id", accidentId)
      .eq("organization_id", orgId)
      .eq("vehicle_id", vehicleId)
      .is("voided_at", null)
      .maybeSingle();
    return Boolean(data);
  } catch (e) {
    // Битый uuid в параметре экрана или отсутствующий служебный ключ: «нет», а
    // не «да» — иначе отказ инфраструктуры открывал бы дверь.
    console.error("[inspection] ДТП не сверено", accidentId, e);
    return false;
  }
}

/**
 * Связать поданный акт повреждений с ДТП (решение владельца 20.09: отметка
 * повреждений — обязательный шаг ДТП и делается прямо из него).
 *
 * ПОЧЕМУ СЛУЖЕБНЫЙ КЛИЕНТ. Акт заводит тот, у кого есть `inspection`/`fleet`, а
 * права `incidents` у него может не быть вовсе — политики `accidents select` и
 * `accident damage links insert` (164) требуют именно его, и обычным клиентом
 * вставка молча вернула бы ноль строк (отказ RLS — не ошибка). Оправдание то же,
 * что у `src/lib/incidents/lookup-server.ts`: гард модуля уже пройден выше
 * (`canEditModule(inspection|fleet)`), запрос узкий, и каждая его часть несёт
 * `organization_id` сессии.
 *
 * Границы: ДТП сверяется по организации сессии И по этой же машине — привязать
 * акт к чужому ДТП или к ДТП другой машины нельзя. Второй рубеж держит база:
 * триггер `accident_link_same_org` (security definer) и unique
 * `(accident_id, inspection_id)`.
 */
async function linkInspectionToAccident(
  orgId: string,
  accidentId: string,
  vehicleId: string,
  inspectionId: string,
  userId: string,
): Promise<boolean> {
  try {
    if (!(await accidentAllowsInspection(orgId, accidentId, vehicleId))) return false;
    const admin = createAdminClient();
    const { data, error } = await admin
      .from("accident_damage_inspections")
      .insert({
        organization_id: orgId,
        accident_id: accidentId,
        inspection_id: inspectionId,
        linked_by: userId,
      })
      .select("id");
    if (error || !data?.length) {
      console.error("[inspection] связь с ДТП не записалась", accidentId, error?.message);
      return false;
    }
    return true;
  } catch (e) {
    // Битый uuid в параметре экрана — тоже сюда: падать нечем, акт уже сохранён.
    console.error("[inspection] связь с ДТП не записалась", accidentId, e);
    return false;
  }
}

/**
 * Завершённая сессия осмотра одним действием: осмотр (draft) → метки → подписи
 * (PNG в Storage) → submitted → письмо в бюро. При ошибке черновик удаляется
 * (submitted-осмотры неизменяемы на уровне RLS).
 *
 * `accidentId` — акт заводят из карточки ДТП (`?accident=` на экране
 * повреждений). Неудача связи акт не теряет: см. `SubmitInspectionResult`.
 */
export async function submitVehicleInspection(
  vehicleId: string,
  payload: InspectionSessionPayload,
  accidentId?: string,
): Promise<SubmitInspectionResult> {
  const session = await getSessionContext();
  if (!session?.organization) return { success: false, error: "unauthorized" };

  // Кто может завести акт. Обычный путь — право на осмотры или автопарк.
  //
  // Второй путь — поток ДТП (решение владельца 20.09): повреждения отмечаются
  // ВНУТРИ оформления ДТП, и шаг этот обязательный. У того, кто оформляет ДТП на
  // дороге, права на автопарк может не быть вовсе, и без этой ветки он не мог бы
  // закрыть собственный обязательный шаг честно: либо искал бы коллегу с правом,
  // либо ставил «своих повреждений нет» на разбитой машине. Пускаем ровно этот
  // случай: назван `accidentId`, есть `incidents: edit`, и ДТП — своё, этой
  // машины и не помеченное ошибочным. Без `accidentId` права прежние.
  let viaAccident = false;
  if (!canEditModule(session, "inspection") && !canEditModule(session, "fleet")) {
    if (!accidentId || !canEditModule(session, "incidents")) {
      return { success: false, error: editRefusalCode(session, "forbidden") };
    }
    // Сверяем ДО создания акта: иначе право `incidents` стало бы правом заводить
    // акты на ЛЮБУЮ машину фирмы — достаточно назвать чужой id ДТП.
    if (!(await accidentAllowsInspection(session.organization.id, accidentId, vehicleId))) {
      return { success: false, error: "forbidden" };
    }
    viaAccident = true;
  }

  const { marks, signatures, culpritEmployeeId, culpritNote, repairCostEstimate, estimateNote } =
    payload;
  if (!Array.isArray(marks) || marks.length === 0 || !marks.every(isValidMark)) {
    return { success: false, error: "invalid_mark" };
  }
  if (
    !Array.isArray(signatures) ||
    !hasRequiredSignatures(signatures) ||
    signatures.some(
      (s) => !SIGNATURE_ROLES.has(s.role) || !s.name?.trim() || s.name.length > 200,
    )
  ) {
    return { success: false, error: "invalid_signatures" };
  }
  if (
    (repairCostEstimate != null &&
      (!Number.isFinite(repairCostEstimate) || repairCostEstimate < 0 || repairCostEstimate > 10_000_000)) ||
    !noteOk(culpritNote) ||
    !noteOk(estimateNote)
  ) {
    return { success: false, error: "invalid_payload" };
  }

  const orgId = session.organization.id;
  if (
    marks.some(
      (m) =>
        m.photoUrl != null &&
        (typeof m.photoUrl !== "string" || m.photoUrl.length > 300 || !m.photoUrl.startsWith(`${orgId}/`)),
    )
  ) {
    return { success: false, error: "invalid_photo" };
  }
  // Клиент записи. Обычно — клиент пользователя, и второй рубеж (RLS) на месте.
  // В потоке ДТП прав `inspection`/`fleet` у человека нет вовсе, а политики акта,
  // отметок и подписей (116) знают только их: обычным клиентом КАЖДАЯ вставка
  // вернула бы ноль строк молча — отказ RLS не ошибка. Служебный ключ здесь
  // оправдан ровно тем же, чем в `src/lib/incidents/lookup-server.ts`: гард выше
  // уже пройден, ДТП сверено по организации И по машине, а каждый запрос ниже
  // несёт `organization_id` сессии.
  const supabase = viaAccident
    ? (createAdminClient() as unknown as Awaited<ReturnType<typeof createClient>>)
    : await createClient();

  const { data: vehicle } = await supabase
    .from("vehicles")
    .select("id, plate_number")
    .eq("id", vehicleId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!vehicle) return { success: false, error: "vehicle_not_found" };

  if (culpritEmployeeId) {
    const { data: culprit } = await supabase
      .from("employees")
      .select("id")
      .eq("id", culpritEmployeeId)
      .eq("organization_id", orgId)
      .maybeSingle();
    if (!culprit) return { success: false, error: "culprit_not_found" };
  }

  // Машинный перевод заметок (DeepL) — кэш пишется вместе с записью;
  // null (нет ключа/ошибка) не мешает фиксации.
  const [culpritNoteI18n, estimateNoteI18n] = await Promise.all([
    translateNote(culpritNote),
    translateNote(estimateNote),
  ]);

  // Черновик: пока сессия draft, её можно откатить при любой ошибке ниже.
  const { data: inspection, error: inspectionError } = await supabase
    .from("vehicle_damage_inspections")
    .insert({
      organization_id: orgId,
      vehicle_id: vehicleId,
      created_by: session.userId,
      status: "draft",
      culprit_employee_id: culpritEmployeeId ?? null,
      culprit_note: culpritNote?.trim() || null,
      culprit_note_i18n: culpritNoteI18n,
      repair_cost_estimate: repairCostEstimate ?? null,
      estimate_note: estimateNote?.trim() || null,
      estimate_note_i18n: estimateNoteI18n,
    })
    .select("id")
    .single();
  if (inspectionError || !inspection) {
    return { success: false, error: inspectionError?.message ?? "save_failed" };
  }

  const rollback = async () => {
    // Черновик → submitted происходит внутри этого же действия; если сбой
    // случился после, политика удаления (только draft) молча вернула бы ноль
    // строк. Возвращаем в draft и проверяем результат.
    await supabase
      .from("vehicle_damage_inspections")
      .update({ status: "draft" })
      .eq("id", inspection.id)
      .eq("organization_id", orgId);
    const { data: removed } = await supabase
      .from("vehicle_damage_inspections")
      .delete()
      .eq("id", inspection.id)
      .eq("organization_id", orgId)
      .select("id");
    if (!removed?.length) console.error("[inspection] откат: строка осталась", inspection.id);
  };

  const markRows = marks.map((m) => ({
    organization_id: orgId,
    inspection_id: inspection.id,
    view: m.view,
    zone_id: m.zoneId,
    label: m.label,
    damage_type: m.damageType ?? null,
    mark_kind: m.markKind,
    points: m.points ?? null,
    severity: m.severity ?? null,
    comment: m.comment ?? null,
    photo_url: m.photoUrl ?? null,
    source: m.source === "ai" ? "ai" : "manual",
  }));
  const { error: marksError } = await supabase.from("vehicle_damage_marks").insert(markRows);
  if (marksError) {
    await rollback();
    return { success: false, error: marksError.message };
  }

  for (const sig of signatures) {
    const png = parseSignatureDataUrl(sig.dataUrl);
    if (!png) {
      await rollback();
      return { success: false, error: "invalid_signature_image" };
    }
    const path = `${orgId}/${inspection.id}/${sig.role}.png`;
    const { error: uploadError } = await supabase.storage
      .from("signatures")
      .upload(path, png, { contentType: "image/png", upsert: false });
    if (uploadError) {
      await rollback();
      return { success: false, error: uploadError.message };
    }
    const { error: sigError } = await supabase.from("vehicle_damage_signatures").insert({
      organization_id: orgId,
      inspection_id: inspection.id,
      role: sig.role,
      signer_employee_id: sig.role === "driver" ? (culpritEmployeeId ?? null) : null,
      signer_user_id: sig.role === "inspector" ? session.userId : null,
      signer_name: sig.name.trim(),
      signature_path: path,
    });
    if (sigError) {
      await rollback();
      return { success: false, error: sigError.message };
    }
  }

  const { error: submitError } = await supabase
    .from("vehicle_damage_inspections")
    .update({ status: "submitted", submitted_at: new Date().toISOString() })
    .eq("id", inspection.id)
    .eq("status", "draft");
  if (submitError) {
    await rollback();
    return { success: false, error: submitError.message };
  }

  {
    // Акт осмотра — всегда по-немецки (REPORT_LOCALE, 23.10): документ, не экран.
    const locale = REPORT_LOCALE;
    const { data: org } = await supabase
      .from("organizations")
      .select("timezone")
      .eq("id", orgId)
      .maybeSingle();
    let culpritName: string | null = null;
    if (culpritEmployeeId) {
      const { data: emp } = await supabase
        .from("employees")
        .select("full_name")
        .eq("id", culpritEmployeeId)
        .maybeSingle();
      culpritName = emp?.full_name ?? null;
    }
    const stamp = orgDateStr(locale, org?.timezone ?? null);
    const photos = await photoDataUrls(
      supabase,
      marks.map((m, i) => ({ num: i + 1, path: m.photoUrl })),
    );
    const file = buildInspectionReportFile(locale, {
      photos,
      orgName: session.organization.name,
      // Только госномер: внутренний номер парка в документах не нужен (23.10).
      vehicleLabel: vehicle.plate_number,
      dateStr: stamp,
      inspectorName: session.profile?.full_name ?? "—",
      culpritName,
      culpritNote: culpritNote?.trim() || null,
      estimate: repairCostEstimate ?? null,
      estimateNote: estimateNote?.trim() || null,
      marks,
      signatures: signatures.map((sig) => ({
        role: sig.role,
        name: sig.name.trim(),
        dataUrl: sig.dataUrl,
        signedAtStr: stamp,
      })),
      sessionId: inspection.id,
    });
    await storeReportSnapshot(supabase, orgId, { inspectionId: inspection.id }, file.html);
  }

  // Связь с ДТП — последней: акт уже submitted, и что бы здесь ни случилось,
  // документ с подписями остаётся.
  // Право на связь — у раздела «ДТП и штрафы», а не у осмотра: служебный ключ
  // ниже обходит политику `accident damage links insert`, и без этой проверки
  // механик с одним `fleet` закрывал бы чужой шаг «Повреждения» прямым вызовом.
  let linkFailed = false;
  if (accidentId && !canEditModule(session, "incidents")) {
    linkFailed = true;
  } else if (accidentId) {
    const linked = await linkInspectionToAccident(
      orgId,
      accidentId,
      vehicleId,
      inspection.id,
      session.userId,
    );
    linkFailed = !linked;
    if (linked) revalidatePath(`/incidents/accidents/${accidentId}`);
  }

  revalidatePath(`/fleet/${vehicleId}`);
  revalidatePath(`/fleet/${vehicleId}/damage`);
  return { success: true, inspectionId: inspection.id, linkFailed };
}

/** Кузовной ремонт: закрывает открытые метки ссылкой (append-only) + письмо в бюро. */
export async function createBodyRepair(
  vehicleId: string,
  payload: BodyRepairPayload,
): Promise<SaveInspectionResult> {
  const session = await getSessionContext();
  if (!session?.organization) return { success: false, error: "unauthorized" };
  if (!canEditModule(session, "inspection") && !canEditModule(session, "fleet")) {
    return { success: false, error: editRefusalCode(session, "forbidden") };
  }
  const { items, note, actualCost } = payload;
  const markIds = Array.isArray(items) ? items.map((i) => i.markId) : [];
  if (
    markIds.length === 0 ||
    new Set(markIds).size !== markIds.length ||
    items.some((i) => !RESOLUTIONS.has(i.resolution) || typeof i.markId !== "string") ||
    !noteOk(note) ||
    (actualCost != null &&
      (!Number.isFinite(actualCost) || actualCost < 0 || actualCost > 10_000_000))
  ) {
    return { success: false, error: "invalid_payload" };
  }

  const orgId = session.organization.id;
  const supabase = await createClient();

  const { data: vehicle } = await supabase
    .from("vehicles")
    .select("id, plate_number, current_odometer")
    .eq("id", vehicleId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!vehicle) return { success: false, error: "vehicle_not_found" };

  // Метки должны существовать в этой организации, на этой машине, и быть открытыми.
  const { data: markRows } = await supabase
    .from("vehicle_damage_marks")
    .select("id, view, zone_id, label, damage_type, mark_kind, points, photo_url, inspection_id, vehicle_damage_inspections!inner(vehicle_id, status)")
    .eq("organization_id", orgId)
    .in("id", markIds);
  const valid =
    markRows?.length === markIds.length &&
    markRows.every(
      (m) =>
        (m.vehicle_damage_inspections as unknown as { vehicle_id: string; status: string })
          .vehicle_id === vehicleId &&
        (m.vehicle_damage_inspections as unknown as { status: string }).status === "submitted",
    );
  if (!valid) return { success: false, error: "marks_not_found" };

  // Уже закрытые метки не ошибка (экран мог устареть) — просто пропускаем их.
  const { data: closed } = await supabase
    .from("vehicle_damage_repair_items")
    .select("mark_id")
    .in("mark_id", markIds);
  const closedSet = new Set((closed ?? []).map((c) => c.mark_id));
  const effectiveItems = items.filter((i) => !closedSet.has(i.markId));
  if (effectiveItems.length === 0) return { success: false, error: "already_closed" };

  const noteI18n = await translateNote(note);

  const { data: repair, error: repairError } = await supabase
    .from("vehicle_damage_repairs")
    .insert({
      organization_id: orgId,
      vehicle_id: vehicleId,
      created_by: session.userId,
      note: note?.trim() || null,
      note_i18n: noteI18n,
      actual_cost: actualCost ?? null,
    })
    .select("id")
    .single();
  if (repairError || !repair) {
    return { success: false, error: repairError?.message ?? "save_failed" };
  }

  const { error: itemsError } = await supabase.from("vehicle_damage_repair_items").insert(
    effectiveItems.map((i) => ({
      organization_id: orgId,
      repair_id: repair.id,
      mark_id: i.markId,
      resolution: i.resolution,
    })),
  );
  if (itemsError) return { success: false, error: itemsError.message };

  const locale = resolveLocale(session.profile?.locale);
  const zoneLabelOf = (view: string, zoneId: string, fallback: string) => {
    const key = zoneLabelKey(view as never, zoneId);
    return key ? t(locale, key) : fallback;
  };

  // Расход на кузовной ремонт — записью «выполненная работа» в Веркштате (kind `recorded`,
  // этап «Завершён», машину с дороги не снимает). Источник правды — модуль повреждений, поэтому
  // отказ мастерской кузовной ремонт НЕ откатывает: результат возвращается флагом, и экран
  // говорит человеку, что расход не записан. Запись заводит `repair_record_done`, которой нужно
  // право «Мастерская» на запись: у механика с одним `fleet` / `inspection` его нет, и тогда
  // не пишется ничего (прямой вставки в `repairs` больше нет — клиентам право отозвано в 247).
  let workshopRecord: BodyRepairWorkshopRecord = "failed";
  try {
    const markRowById = new Map((markRows ?? []).map((m) => [m.id, m]));
    const panels = effectiveItems
      .map((i) => {
        const m = markRowById.get(i.markId);
        return m ? zoneLabelOf(m.view, (m as { zone_id: string }).zone_id, m.label) : null;
      })
      .filter(Boolean)
      .join(", ");
    await recordDoneWork({
      vehicleId,
      occurredOn: todayIn(session.organization!.timezone),
      // Текущий пробег машины: на неизменном показании база точку журнала не пишет (только если
      // пробег ВЫШЕ текущего), так что запись пробег не трогает.
      odometer: vehicle.current_odometer,
      description: `${t(locale, "dmgBodyRepair")}: ${panels}`,
      // Причина обязательна (264): кузовной ремонт по отметкам повреждений — «Авария».
      cause: "accident",
      laborCost: actualCost ?? 0,
      comment: note?.trim() || "",
      parts: [],
    });
    workshopRecord = "recorded";
  } catch (e) {
    const code = (e as { digest?: string } | null)?.digest;
    // `repair_no_access` — отказ самой базы (право на машину / организацию): тот же исход, что `forbidden`.
    if (code === "forbidden" || code === "repair_no_access" || code === "subscription_read_only") {
      workshopRecord = "no_right";
    } else {
      console.error("[createBodyRepair] запись в Веркштат не удалась:", e);
      workshopRecord = "failed";
    }
  }

  {
    const { data: org } = await supabase
      .from("organizations")
      .select("timezone")
      .eq("id", orgId)
      .maybeSingle();
    const markRowById = new Map((markRows ?? []).map((m) => [m.id, m]));
    const photos = await photoDataUrls(
      supabase,
      effectiveItems.map((i, idx) => ({
        num: idx + 1,
        path: (markRowById.get(i.markId) as { photo_url?: string | null } | undefined)?.photo_url,
      })),
    );
    // Акт ремонта — по-немецки (REPORT_LOCALE, 23.10); запись в Мастерской выше — на языке
    // того, кто её сделал.
    const file = buildRepairReportFile(REPORT_LOCALE, {
      photos,
      orgName: session.organization.name,
      vehicleLabel: vehicle.plate_number,
      dateStr: orgDateStr(REPORT_LOCALE, org?.timezone ?? null),
      performedBy: session.profile?.full_name ?? "—",
      actualCost: actualCost ?? null,
      items: effectiveItems.map((i) => {
        const m = markRowById.get(i.markId)! as {
          view: string; zone_id: string; label: string; damage_type: string | null;
          mark_kind: string; points: { x: number; y: number }[] | null;
        };
        return {
          mark: {
            view: m.view as never,
            zoneId: m.zone_id,
            label: m.label,
            markKind: m.mark_kind as never,
            damageType: (m.damage_type ?? null) as never,
            points: m.points,
          },
          resolutionLabel: t(REPORT_LOCALE, i.resolution === "repaired" ? "resolutionRepaired" : "resolutionReplaced"),
        };
      }),
      note: note?.trim() || null,
      sessionId: repair.id,
    });
    await storeReportSnapshot(supabase, orgId, { repairId: repair.id }, file.html);
  }

  revalidatePath(`/fleet/${vehicleId}`);
  revalidatePath(`/fleet/${vehicleId}/damage`);
  return { success: true, inspectionId: repair.id, workshopRecord };
}

/** Чья вина в повреждении (144). */
export type DamageFault = "ours" | "third_party" | "unknown";

export interface CompleteInspectionPayload {
  culpritEmployeeId: string | null;
  culpritNote: string | null;
  repairCostEstimate: number | null;
  estimateNote: string | null;
  /** По умолчанию «не установлена»: честнее, чем молча записать своего. */
  fault?: DamageFault;
  /** Второй участник — только при чужой вине. */
  otherParty?: { name?: string; plate?: string; insurer?: string };
  signature: { name: string; dataUrl: string };
}

/**
 * Дозаполнение «лёгкого» осмотра (зафиксирован мастером замены авто —
 * только одна подпись водителя, без виновника/оценки): добавляет виновника,
 * оценку ремонта и подпись проверяющего append-only записью — submitted-осмотр
 * сам не редактируется (RLS блокирует UPDATE после submit). Повторное
 * дозаполнение того же осмотра запрещено (уже есть подпись проверяющего).
 */
export async function completeVehicleDamageInspection(
  inspectionId: string,
  payload: CompleteInspectionPayload,
): Promise<SaveInspectionResult> {
  const session = await getSessionContext();
  if (!session?.organization) return { success: false, error: "unauthorized" };
  if (!canEditModule(session, "inspection") && !canEditModule(session, "fleet")) {
    return { success: false, error: editRefusalCode(session, "forbidden") };
  }

  const { culpritEmployeeId, culpritNote, repairCostEstimate, estimateNote, signature } = payload;
  // Чья вина (144). «Не установлена» — значение по умолчанию и честный ответ,
  // пока не разобрались; «не наша» больше не притворяется «неизвестным».
  const fault = payload.fault ?? "unknown";
  const other = fault === "third_party" ? (payload.otherParty ?? {}) : {};
  if (!signature?.name?.trim() || signature.name.length > 200 || typeof signature.dataUrl !== "string") {
    return { success: false, error: "invalid_signatures" };
  }
  if (
    (repairCostEstimate != null &&
      (!Number.isFinite(repairCostEstimate) || repairCostEstimate < 0 || repairCostEstimate > 10_000_000)) ||
    !noteOk(culpritNote) ||
    !noteOk(estimateNote)
  ) {
    return { success: false, error: "invalid_payload" };
  }

  const orgId = session.organization.id;
  const supabase = await createClient();

  const { data: inspection } = await supabase
    .from("vehicle_damage_inspections")
    .select("id, vehicle_id, signatures:vehicle_damage_signatures(role)")
    .eq("id", inspectionId)
    .eq("organization_id", orgId)
    .eq("status", "submitted")
    // Снимок передачи из связанной фирмы (237) — не осмотр: дозаполнять в нём нечего.
    .eq("origin", "inspection")
    .maybeSingle();
  if (!inspection) return { success: false, error: "inspection_not_found" };
  const existingSignatures = (inspection.signatures ?? []) as unknown as { role: string }[];
  if (existingSignatures.some((s) => s.role === "inspector")) {
    return { success: false, error: "already_complete" };
  }

  if (culpritEmployeeId) {
    const { data: culprit } = await supabase
      .from("employees")
      .select("id")
      .eq("id", culpritEmployeeId)
      .eq("organization_id", orgId)
      .maybeSingle();
    if (!culprit) return { success: false, error: "culprit_not_found" };
  }

  const png = parseSignatureDataUrl(signature.dataUrl);
  if (!png) return { success: false, error: "invalid_signature_image" };

  const [culpritNoteI18n, estimateNoteI18n] = await Promise.all([
    translateNote(culpritNote),
    translateNote(estimateNote),
  ]);

  // Дозаполнение ВОЗОБНОВЛЯЕМОЕ, а не откатываемое.
  //
  // Раньше при сбое загрузки подписи звался откат — `.delete()` по
  // completions. Но у этой таблицы нет политики на удаление (append-only по
  // 077): удаление молча возвращало ноль строк, строка оставалась, повтор
  // падал на уникальном ключе, а файл подписи с `upsert: false` добивал.
  // Осмотр застревал навсегда — редко, но навсегда (прогон 11.09, B-7).
  //
  // Теперь каждый шаг переживает повтор: строка completion берётся, если уже
  // есть; подпись грузится с перезаписью; строка подписи — единственный
  // необратимый маркер — идёт последней.
  const { data: existing } = await supabase
    .from("vehicle_damage_inspection_completions")
    .select("id")
    .eq("inspection_id", inspectionId)
    .eq("organization_id", orgId)
    .maybeSingle();

  let completionId = existing?.id as string | undefined;
  if (!completionId) {
    const { data: completion, error: completionError } = await supabase
      .from("vehicle_damage_inspection_completions")
      .insert({
        organization_id: orgId,
        inspection_id: inspectionId,
        fault,
        // Данные второго участника нужны только при чужой вине: по номеру и
        // страховой потом взыскивают, поэтому отдельными полями, а не заметкой.
        other_party_name: (other.name ?? "").slice(0, 120),
        other_party_plate: (other.plate ?? "").slice(0, 40),
        other_party_insurer: (other.insurer ?? "").slice(0, 120),
        // Свой водитель — только при своей вине: при чужой он участник, а не виновник.
        culprit_employee_id: fault === "ours" ? (culpritEmployeeId ?? null) : null,
        culprit_note: culpritNote?.trim() || null,
        culprit_note_i18n: culpritNoteI18n,
        repair_cost_estimate: repairCostEstimate ?? null,
        estimate_note: estimateNote?.trim() || null,
        estimate_note_i18n: estimateNoteI18n,
        created_by: session.userId,
      })
      .select("id")
      .single();
    if (completionError || !completion) {
      return { success: false, error: completionError?.message ?? "save_failed" };
    }
    completionId = completion.id;
  }

  const path = `${orgId}/${inspectionId}/inspector.png`;
  const { error: uploadError } = await supabase.storage
    .from("signatures")
    .upload(path, png, { contentType: "image/png", upsert: true });
  if (uploadError) return { success: false, error: uploadError.message };

  const { error: sigError } = await supabase.from("vehicle_damage_signatures").insert({
    organization_id: orgId,
    inspection_id: inspectionId,
    role: "inspector",
    signer_user_id: session.userId,
    signer_name: signature.name.trim(),
    signature_path: path,
  });
  if (sigError) return { success: false, error: sigError.message };

  revalidatePath(`/fleet/${inspection.vehicle_id}`);
  revalidatePath(`/fleet/${inspection.vehicle_id}/damage`);
  return { success: true, inspectionId };
}
