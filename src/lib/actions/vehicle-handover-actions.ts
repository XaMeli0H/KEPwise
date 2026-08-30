"use server";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, canEditModule } from "@/lib/auth/session";
import { requiredHandoverSignatureRole } from "@/lib/fleet/handover";
import { parseSignatureDataUrl } from "@/lib/fleet/damage-sessions";
import { getOpenVehicleDamageMarks, getOpenVehicleDamageMarksForReport } from "@/lib/fleet/damage-view";
import { isValidMark } from "@/lib/fleet/damage-marks";
import { syncVehicleAssignment } from "@/lib/fleet/assignment-server";
import { photoDataUrls } from "@/lib/report/photo-data-urls";
import { orgDateStr } from "@/lib/report/report-date";
import { resolveLocale } from "@/lib/i18n/messages";
import { buildReplacementReportFile } from "@/lib/report/handover-report-html";
import type {
  HandoverPhotoInput,
  HandoverReason,
  HandoverVehicleLegInput,
  ReplaceDriverVehiclePayload,
  ReplaceDriverVehicleResult,
} from "@/types/vehicle-handover";

type Supabase = Awaited<ReturnType<typeof createClient>>;

const MAX_NOTE = 2000;
const MAX_PHOTOS = 12;
const MAX_NEW_MARKS = 30;
const MAX_REASON_NOTE = 500;
const REASONS = new Set<HandoverReason>([
  "breakdown",
  "accident",
  "scheduled",
  "reassignment",
  "archive_replacement",
  "other",
]);

function noteOk(v: string | null | undefined): boolean {
  return v == null || (typeof v === "string" && v.length <= MAX_NOTE);
}

function legOk(orgId: string, leg: HandoverVehicleLegInput | null): boolean {
  if (!leg) return true;
  if (!Number.isFinite(leg.odometerKm) || leg.odometerKm < 0 || leg.odometerKm > 5_000_000) return false;
  if (!noteOk(leg.note)) return false;
  const photos = leg.photos ?? [];
  if (photos.length > MAX_PHOTOS) return false;
  if (
    !photos.every(
      (p) =>
        typeof p.photoPath === "string" &&
        p.photoPath.length <= 300 &&
        p.photoPath.startsWith(`${orgId}/`) &&
        (p.note == null || (typeof p.note === "string" && p.note.length <= MAX_NOTE)),
    )
  ) {
    return false;
  }
  const newMarks = leg.newMarks ?? [];
  return newMarks.length <= MAX_NEW_MARKS && newMarks.every(isValidMark);
}

// Снимок отчёта в бакет reports + SHA-256 в append-only журнал, под каждым из
// переданных id (обе ноги замены делят один и тот же документ). Ошибка не
// роняет фиксацию основной операции — журнал лишь усиливает доказательство,
// источник правды в БД — но она обязана быть видна (console.error) и не
// должна тихо оставить ссылку на несуществующий отчёт: без записи хэша
// vehicle-history-section её не покажет (см. src/lib/fleet/history.ts).
async function storeReportSnapshotForAll(
  supabase: Supabase,
  orgId: string,
  handoverIds: string[],
  html: string,
): Promise<void> {
  const sha256 = createHash("sha256").update(html, "utf8").digest("hex");
  const body = Buffer.from(html, "utf8");
  for (const id of handoverIds) {
    try {
      const path = `${orgId}/${id}.html`;
      let upErr = (
        await supabase.storage
          .from("reports")
          .upload(path, body, { contentType: "text/html; charset=utf-8", upsert: false })
      ).error;
      if (upErr) {
        // Один повтор — сбой заливки может быть кратковременным (сеть/лимит).
        upErr = (
          await supabase.storage
            .from("reports")
            .upload(path, body, { contentType: "text/html; charset=utf-8", upsert: true })
        ).error;
      }
      if (upErr) {
        console.error(`storeReportSnapshotForAll: upload failed for handover ${id}`, upErr);
        continue;
      }
      const { error: hashError } = await supabase.from("vehicle_handover_report_hashes").insert({
        organization_id: orgId,
        handover_id: id,
        report_html_sha256: sha256,
      });
      if (hashError) {
        console.error(`storeReportSnapshotForAll: hash insert failed for handover ${id}`, hashError);
      }
    } catch (e) {
      console.error(`storeReportSnapshotForAll: unexpected error for handover ${id}`, e);
    }
  }
}

interface CreateLegParams {
  orgId: string;
  vehicleId: string;
  fromEmployeeId: string | null;
  toEmployeeId: string | null;
  leg: HandoverVehicleLegInput;
  reason: HandoverReason;
  reasonNote: string | null;
  signerEmployeeId: string;
  signatureName: string;
  signatureDataUrl: string;
  createdBy: string;
  /** Автоматически перевести машину в статус "в работе" (выход из простоя/архива). */
  activate: boolean;
}

// Одна нога замены: draft → подпись (PNG в Storage) → фото → назначение
// водителя + история → пробег (source='handover') → submitted. Одна и та же
// подпись водителя А накладывается на обе ноги, каждая — своей ролью.
async function createHandoverLeg(
  supabase: Supabase,
  p: CreateLegParams,
): Promise<{ id: string } | { error: string }> {
  const role = requiredHandoverSignatureRole(p.toEmployeeId);
  const png = parseSignatureDataUrl(p.signatureDataUrl);
  if (!png) return { error: "invalid_signature_image" };

  const { data: handover, error: handoverError } = await supabase
    .from("vehicle_handovers")
    .insert({
      organization_id: p.orgId,
      vehicle_id: p.vehicleId,
      from_employee_id: p.fromEmployeeId,
      to_employee_id: p.toEmployeeId,
      odometer_km: Math.round(p.leg.odometerKm),
      note: p.leg.note?.trim() || null,
      reason: p.reason,
      reason_note: p.reasonNote,
      created_by: p.createdBy,
      status: "draft",
    })
    .select("id")
    .single();
  if (handoverError || !handover) return { error: handoverError?.message ?? "save_failed" };

  let inspectionId: string | null = null;
  const rollback = async () => {
    if (inspectionId) await supabase.from("vehicle_damage_inspections").delete().eq("id", inspectionId);
    await supabase.from("vehicle_handovers").delete().eq("id", handover.id);
  };

  const path = `${p.orgId}/handover/${handover.id}/${role}.png`;
  const { error: uploadError } = await supabase.storage
    .from("signatures")
    .upload(path, png, { contentType: "image/png", upsert: false });
  if (uploadError) {
    await rollback();
    return { error: uploadError.message };
  }
  const { error: sigError } = await supabase.from("vehicle_handover_signatures").insert({
    organization_id: p.orgId,
    handover_id: handover.id,
    role,
    signer_employee_id: p.signerEmployeeId,
    signer_name: p.signatureName.trim(),
    signature_path: path,
  });
  if (sigError) {
    await rollback();
    return { error: sigError.message };
  }

  const photos = p.leg.photos ?? [];
  if (photos.length) {
    const { error: photosError } = await supabase.from("vehicle_handover_photos").insert(
      photos.map((photo) => ({
        organization_id: p.orgId,
        handover_id: handover.id,
        photo_path: photo.photoPath,
        note: photo.note?.trim() || null,
      })),
    );
    if (photosError) {
      await rollback();
      return { error: photosError.message };
    }
  }

  const { data: assignRows, error: assignError } = await supabase
    .from("vehicles")
    .update({
      assigned_employee_id: p.toEmployeeId,
      ...(p.activate ? { status: "active" } : {}),
    })
    .eq("id", p.vehicleId)
    .eq("organization_id", p.orgId)
    .select("id");
  if (assignError || !assignRows?.length) {
    await rollback();
    return { error: assignError?.message ?? "assign_failed" };
  }
  await syncVehicleAssignment(supabase, p.orgId, p.vehicleId, p.toEmployeeId, p.createdBy);

  const { error: odoError } = await supabase.from("vehicle_odometer_entries").insert({
    organization_id: p.orgId,
    vehicle_id: p.vehicleId,
    odometer: Math.round(p.leg.odometerKm),
    recorded_by: p.createdBy,
    source: "handover",
    comment: "",
  });
  if (odoError) {
    await rollback();
    return { error: odoError.message };
  }
  const { data: odoRows, error: odoUpdateError } = await supabase
    .from("vehicles")
    .update({ current_odometer: Math.round(p.leg.odometerKm) })
    .eq("id", p.vehicleId)
    .eq("organization_id", p.orgId)
    .select("id");
  if (odoUpdateError || !odoRows?.length) {
    await rollback();
    return { error: odoUpdateError?.message ?? "odometer_update_failed" };
  }

  const newMarks = p.leg.newMarks ?? [];
  if (newMarks.length) {
    const { data: inspection, error: inspectionError } = await supabase
      .from("vehicle_damage_inspections")
      .insert({
        organization_id: p.orgId,
        vehicle_id: p.vehicleId,
        created_by: p.createdBy,
        status: "draft",
      })
      .select("id")
      .single();
    if (inspectionError || !inspection) {
      await rollback();
      return { error: inspectionError?.message ?? "save_failed" };
    }
    inspectionId = inspection.id;

    const { error: marksError } = await supabase.from("vehicle_damage_marks").insert(
      newMarks.map((m) => ({
        organization_id: p.orgId,
        inspection_id: inspection.id,
        view: m.view,
        zone_id: m.zoneId,
        label: m.label,
        damage_type: m.damageType ?? null,
        mark_kind: m.markKind,
        points: m.points ?? null,
        source: "manual",
      })),
    );
    if (marksError) {
      await rollback();
      return { error: marksError.message };
    }

    const inspectionSigPath = `${p.orgId}/${inspection.id}/driver.png`;
    const { error: inspectionSigUploadError } = await supabase.storage
      .from("signatures")
      .upload(inspectionSigPath, png, { contentType: "image/png", upsert: false });
    if (inspectionSigUploadError) {
      await rollback();
      return { error: inspectionSigUploadError.message };
    }
    const { error: inspectionSigError } = await supabase.from("vehicle_damage_signatures").insert({
      organization_id: p.orgId,
      inspection_id: inspection.id,
      role: "driver",
      signer_employee_id: p.signerEmployeeId,
      signer_name: p.signatureName.trim(),
      signature_path: inspectionSigPath,
    });
    if (inspectionSigError) {
      await rollback();
      return { error: inspectionSigError.message };
    }

    const { data: inspectionSubmitRows, error: inspectionSubmitError } = await supabase
      .from("vehicle_damage_inspections")
      .update({ status: "submitted", submitted_at: new Date().toISOString() })
      .eq("id", inspection.id)
      .eq("status", "draft")
      .select("id");
    if (inspectionSubmitError || !inspectionSubmitRows?.length) {
      await rollback();
      return { error: inspectionSubmitError?.message ?? "inspection_submit_failed" };
    }
  }

  const { data: submitRows, error: submitError } = await supabase
    .from("vehicle_handovers")
    .update({ status: "submitted", submitted_at: new Date().toISOString() })
    .eq("id", handover.id)
    .eq("status", "draft")
    .select("id");
  if (submitError || !submitRows?.length) {
    await rollback();
    return { error: submitError?.message ?? "submit_failed" };
  }

  return { id: handover.id };
}

async function legReportPhotos(supabase: Supabase, photos: HandoverPhotoInput[] | undefined) {
  return photoDataUrls(supabase, (photos ?? []).map((p, i) => ({ num: i + 1, path: p.photoPath })));
}

/**
 * Замена автомобиля водителю одним действием: возвращает старую машину (если
 * была — обязательно ПЕРВОЙ, иначе новую не назначить из-за уникального
 * индекса "один водитель — одна активная машина"), затем занимает новую.
 * Прежний водитель новой машины (донор), если был, тихо снимается — без
 * осмотра и подписи с его стороны. Одна подпись водителя А покрывает обе
 * ноги; один комбинированный HTML-отчёт сохраняется под обоими id.
 */
export async function replaceDriverVehicle(
  employeeId: string,
  payload: ReplaceDriverVehiclePayload,
): Promise<ReplaceDriverVehicleResult> {
  const session = await getSessionContext();
  if (!session?.organization) return { success: false, error: "unauthorized" };
  if (!canEditModule(session, "fleet")) return { success: false, error: "forbidden" };

  const { reason, newVehicleId, oldVehicle, newVehicle, signature, archivedVehicleId } = payload;
  if (!REASONS.has(reason)) return { success: false, error: "invalid_payload" };
  if (typeof newVehicleId !== "string" || !newVehicleId) return { success: false, error: "invalid_payload" };
  if (!signature?.name?.trim() || signature.name.length > 200 || typeof signature.dataUrl !== "string") {
    return { success: false, error: "invalid_signatures" };
  }
  const orgId = session.organization.id;
  if (!legOk(orgId, oldVehicle) || !legOk(orgId, newVehicle)) return { success: false, error: "invalid_payload" };
  if (reason === "archive_replacement" && !archivedVehicleId) return { success: false, error: "invalid_payload" };
  const reasonNote = payload.reasonNote?.trim() || null;
  if (reason === "other" && !reasonNote) return { success: false, error: "invalid_payload" };
  if (reasonNote && reasonNote.length > MAX_REASON_NOTE) return { success: false, error: "invalid_payload" };

  const supabase = await createClient();

  const { data: employee } = await supabase
    .from("employees")
    .select("id, full_name")
    .eq("id", employeeId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!employee) return { success: false, error: "employee_not_found" };

  const { data: currentVehicle } = await supabase
    .from("vehicles")
    .select("id, fleet_number, plate_number")
    .eq("organization_id", orgId)
    .eq("assigned_employee_id", employeeId)
    .eq("is_archived", false)
    .maybeSingle();

  const { data: targetVehicle } = await supabase
    .from("vehicles")
    .select("id, fleet_number, plate_number, assigned_employee_id, is_archived")
    .eq("id", newVehicleId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!targetVehicle || targetVehicle.is_archived) return { success: false, error: "vehicle_not_found" };
  if (currentVehicle?.id === targetVehicle.id) return { success: false, error: "invalid_payload" };

  const donorId = (targetVehicle.assigned_employee_id as string | null) ?? null;
  let donorName: string | null = null;
  if (donorId) {
    const { data: donor } = await supabase.from("employees").select("full_name").eq("id", donorId).maybeSingle();
    donorName = donor?.full_name ?? null;
  }

  let oldHandoverId: string | undefined;
  if (currentVehicle && oldVehicle) {
    const result = await createHandoverLeg(supabase, {
      orgId,
      vehicleId: currentVehicle.id,
      fromEmployeeId: employeeId,
      toEmployeeId: null,
      leg: oldVehicle,
      reason,
      reasonNote,
      signerEmployeeId: employeeId,
      signatureName: signature.name,
      signatureDataUrl: signature.dataUrl,
      createdBy: session.userId,
      activate: false,
    });
    if ("error" in result) return { success: false, error: result.error };
    oldHandoverId = result.id;
  }

  const newResult = await createHandoverLeg(supabase, {
    orgId,
    vehicleId: targetVehicle.id,
    fromEmployeeId: donorId,
    toEmployeeId: employeeId,
    leg: newVehicle,
    reason,
    reasonNote,
    signerEmployeeId: employeeId,
    signatureName: signature.name,
    signatureDataUrl: signature.dataUrl,
    createdBy: session.userId,
    activate: reason === "breakdown" || reason === "accident" || reason === "archive_replacement",
  });
  if ("error" in newResult) {
    // Старая машина уже отдана — best-effort вернуть водителя на неё, чтобы
    // он не остался совсем без машины (настоящей транзакции между двумя
    // vehicles-апдейтами нет).
    if (currentVehicle) {
      await supabase
        .from("vehicles")
        .update({ assigned_employee_id: employeeId })
        .eq("id", currentVehicle.id)
        .eq("organization_id", orgId);
      await syncVehicleAssignment(supabase, orgId, currentVehicle.id, employeeId, session.userId);
    }
    return { success: false, error: newResult.error };
  }

  if (reason === "archive_replacement" && archivedVehicleId) {
    await supabase
      .from("vehicles")
      .update({ replacement_suggested_vehicle_id: null, assigned_employee_id: null })
      .eq("id", archivedVehicleId)
      .eq("organization_id", orgId);
  }

  {
    const locale = resolveLocale(session.profile?.locale);
    const { data: org } = await supabase.from("organizations").select("timezone").eq("id", orgId).maybeSingle();
    const stamp = orgDateStr(locale, org?.timezone ?? null);

    const legs = [];
    if (currentVehicle && oldVehicle && oldHandoverId) {
      const [openMarks, photos] = await Promise.all([
        getOpenVehicleDamageMarksForReport(orgId, currentVehicle.id),
        legReportPhotos(supabase, oldVehicle.photos),
      ]);
      legs.push({
        kind: "return" as const,
        vehicleLabel: `${currentVehicle.fleet_number} · ${currentVehicle.plate_number}`,
        odometerKm: Math.round(oldVehicle.odometerKm),
        note: oldVehicle.note?.trim() || null,
        openMarks,
        photos,
      });
    }
    const [openMarksNew, photosNew] = await Promise.all([
      getOpenVehicleDamageMarksForReport(orgId, targetVehicle.id),
      legReportPhotos(supabase, newVehicle.photos),
    ]);
    legs.push({
      kind: "receive" as const,
      vehicleLabel: `${targetVehicle.fleet_number} · ${targetVehicle.plate_number}`,
      odometerKm: Math.round(newVehicle.odometerKm),
      note: newVehicle.note?.trim() || null,
      openMarks: openMarksNew,
      photos: photosNew,
    });

    const file = buildReplacementReportFile(locale, {
      orgName: session.organization.name,
      dateStr: stamp,
      driverName: employee.full_name,
      donorName,
      performedByName: session.profile?.full_name || "—",
      reason,
      reasonNote,
      legs,
      signature: { name: signature.name.trim(), dataUrl: signature.dataUrl, signedAtStr: stamp },
      sessionId: newResult.id,
    });
    const ids = oldHandoverId ? [newResult.id, oldHandoverId] : [newResult.id];
    await storeReportSnapshotForAll(supabase, orgId, ids, file.html);
  }

  revalidatePath("/fleet");
  revalidatePath(`/fleet/${targetVehicle.id}`);
  if (currentVehicle) revalidatePath(`/fleet/${currentVehicle.id}`);
  revalidatePath(`/employees/${employeeId}`);
  if (donorId) revalidatePath(`/employees/${donorId}`);

  return { success: true, oldHandoverId, newHandoverId: newResult.id };
}

export interface EmployeeCurrentVehicleInfo {
  vehicle: { id: string; fleet_number: string; plate_number: string; current_odometer: number } | null;
  openMarks: Awaited<ReturnType<typeof getOpenVehicleDamageMarks>>;
}

/** Текущая машина водителя (если есть) — подгружается на шаге 1 мастера «Замена авто». */
export async function getEmployeeCurrentVehicle(employeeId: string): Promise<EmployeeCurrentVehicleInfo> {
  const session = await getSessionContext();
  if (!session?.organization || !canEditModule(session, "fleet")) return { vehicle: null, openMarks: [] };
  const orgId = session.organization.id;
  const supabase = await createClient();

  const { data: vehicle } = await supabase
    .from("vehicles")
    .select("id, fleet_number, plate_number, current_odometer")
    .eq("organization_id", orgId)
    .eq("assigned_employee_id", employeeId)
    .eq("is_archived", false)
    .maybeSingle();
  if (!vehicle) return { vehicle: null, openMarks: [] };

  const openMarks = await getOpenVehicleDamageMarks(orgId, vehicle.id);
  return { vehicle, openMarks };
}

export interface VehicleReplaceInfo {
  vehicle: { id: string; fleet_number: string; plate_number: string; current_odometer: number } | null;
  occupantName: string | null;
  openMarks: Awaited<ReturnType<typeof getOpenVehicleDamageMarks>>;
}

/** Состояние целевой машины (текущий пробег/занятость/повреждения) — шаг 3. */
export async function getVehicleReplaceInfo(vehicleId: string): Promise<VehicleReplaceInfo> {
  const session = await getSessionContext();
  if (!session?.organization || !canEditModule(session, "fleet")) {
    return { vehicle: null, occupantName: null, openMarks: [] };
  }
  const orgId = session.organization.id;
  const supabase = await createClient();

  const { data: vehicle } = await supabase
    .from("vehicles")
    .select("id, fleet_number, plate_number, current_odometer, assigned_employee_id")
    .eq("id", vehicleId)
    .eq("organization_id", orgId)
    .eq("is_archived", false)
    .maybeSingle();
  if (!vehicle) return { vehicle: null, occupantName: null, openMarks: [] };

  let occupantName: string | null = null;
  if (vehicle.assigned_employee_id) {
    const { data: occupant } = await supabase
      .from("employees")
      .select("full_name")
      .eq("id", vehicle.assigned_employee_id)
      .maybeSingle();
    occupantName = occupant?.full_name ?? null;
  }

  const openMarks = await getOpenVehicleDamageMarks(orgId, vehicle.id);
  return {
    vehicle: {
      id: vehicle.id,
      fleet_number: vehicle.fleet_number,
      plate_number: vehicle.plate_number,
      current_odometer: vehicle.current_odometer,
    },
    occupantName,
    openMarks,
  };
}
