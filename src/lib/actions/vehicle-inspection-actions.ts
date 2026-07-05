"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, canEditModule } from "@/lib/auth/session";
import {
  isValidMarkGeometry,
  DAMAGE_TYPE_LABEL_KEYS,
  VIEW_LABEL_KEYS,
  zoneLabelKey,
} from "@/lib/fleet/damage-marks";
import {
  hasRequiredSignatures,
  parseSignatureDataUrl,
} from "@/lib/fleet/damage-sessions";
import { inspectionReportEmail, repairReportEmail } from "@/lib/email/damage-report";
import {
  buildInspectionReportFile,
  buildRepairReportFile,
} from "@/lib/report/damage-report-html";
import { sendEmail } from "@/lib/email/send";
import { t, resolveLocale, type Locale } from "@/lib/i18n/messages";
import type {
  DamageMark,
  SaveInspectionResult,
  InspectionSessionPayload,
  BodyRepairPayload,
} from "@/types/vehicle-inspection";

const VIEWS = new Set(["front", "rear", "left", "right", "top"]);
const DAMAGE_TYPES = new Set(["scratch", "dent", "chip", "glass_crack", "rust", "other"]);
const MARK_KINDS = new Set(["zone", "point", "line", "stroke"]);
const SIGNATURE_ROLES = new Set(["driver", "inspector", "witness"]);
const RESOLUTIONS = new Set(["repaired", "replaced"]);
const MAX_NOTE = 2000;

function isValidMark(d: DamageMark): boolean {
  return (
    VIEWS.has(d.view) &&
    MARK_KINDS.has(d.markKind) &&
    (d.damageType == null || DAMAGE_TYPES.has(d.damageType)) &&
    isValidMarkGeometry(d.markKind, d.points ?? null) &&
    typeof d.zoneId === "string" && d.zoneId.length > 0 && d.zoneId.length <= 64 &&
    typeof d.label === "string" && d.label.length > 0 && d.label.length <= 200
  );
}

function noteOk(v: string | null | undefined): boolean {
  return v == null || (typeof v === "string" && v.length <= MAX_NOTE);
}

async function appUrl(path: string): Promise<string> {
  const h = await headers();
  const host = h.get("host") ?? "kepwise.vercel.app";
  const proto = host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https";
  return `${proto}://${host}${path}`;
}

function orgDateStr(locale: Locale, timezone: string | null): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: timezone ?? "Europe/Berlin",
  }).format(new Date());
}

/**
 * Завершённая сессия осмотра одним действием: осмотр (draft) → метки → подписи
 * (PNG в Storage) → submitted → письмо в бюро. При ошибке черновик удаляется
 * (submitted-осмотры неизменяемы на уровне RLS).
 */
export async function submitVehicleInspection(
  vehicleId: string,
  payload: InspectionSessionPayload,
): Promise<SaveInspectionResult> {
  const session = await getSessionContext();
  if (!session?.organization) return { success: false, error: "unauthorized" };
  if (!canEditModule(session, "inspection") && !canEditModule(session, "fleet")) {
    return { success: false, error: "forbidden" };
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
  const supabase = await createClient();

  const { data: vehicle } = await supabase
    .from("vehicles")
    .select("id, fleet_number, plate_number")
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
      repair_cost_estimate: repairCostEstimate ?? null,
      estimate_note: estimateNote?.trim() || null,
    })
    .select("id")
    .single();
  if (inspectionError || !inspection) {
    return { success: false, error: inspectionError?.message ?? "save_failed" };
  }

  const rollback = async () => {
    await supabase.from("vehicle_damage_inspections").delete().eq("id", inspection.id);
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

  // Письмо в бюро — уведомление, не источник правды: ошибки не роняют сохранение.
  try {
    const locale = resolveLocale(session.profile?.locale);
    const { data: org } = await supabase
      .from("organizations")
      .select("damage_report_email, timezone")
      .eq("id", orgId)
      .maybeSingle();
    if (org?.damage_report_email) {
      let culpritName: string | null = null;
      if (culpritEmployeeId) {
        const { data: emp } = await supabase
          .from("employees")
          .select("full_name")
          .eq("id", culpritEmployeeId)
          .maybeSingle();
        culpritName = emp?.full_name ?? null;
      }
      const { subject, html } = inspectionReportEmail(locale, {
        vehicleLabel: `${vehicle.fleet_number} · ${vehicle.plate_number}`,
        dateStr: orgDateStr(locale, org.timezone ?? null),
        inspectorName: session.profile?.full_name ?? "—",
        culpritName,
        culpritNote: culpritNote?.trim() || null,
        marks: marks.map((m, i) => ({
          num: i + 1,
          typeLabel: m.damageType ? t(locale, DAMAGE_TYPE_LABEL_KEYS[m.damageType]) : m.label,
          viewLabel: t(locale, VIEW_LABEL_KEYS[m.view]),
          zoneLabel: (() => { const k = zoneLabelKey(m.view, m.zoneId); return k ? t(locale, k) : m.label })(),
        })),
        estimate: repairCostEstimate ?? null,
        estimateNote: estimateNote?.trim() || null,
        signatureLines: signatures.map(
          (s) =>
            `${t(locale, s.role === "driver" ? "roleDriver" : s.role === "inspector" ? "roleInspector" : "roleWitness")} (${s.name.trim()}) ✓`,
        ),
        url: await appUrl(`/fleet/${vehicleId}/damage`),
      });
      const stamp = orgDateStr(locale, org.timezone ?? null);
      const file = buildInspectionReportFile(locale, {
        orgName: session.organization.name,
        vehicleLabel: `${vehicle.fleet_number} · ${vehicle.plate_number}`,
        dateStr: stamp,
        inspectorName: session.profile?.full_name ?? "—",
        culpritName,
        culpritNote: culpritNote?.trim() || null,
        marks,
        estimate: repairCostEstimate ?? null,
        estimateNote: estimateNote?.trim() || null,
        signatures: signatures.map((s) => ({
          role: s.role,
          name: s.name.trim(),
          dataUrl: s.dataUrl,
          signedAtStr: stamp,
        })),
        sessionId: inspection.id,
      });
      void sendEmail(org.damage_report_email, subject, html, [
        { filename: file.filename, content: Buffer.from(file.html).toString("base64") },
      ]);
    }
  } catch {
    // намеренно молча: фиксация уже в БД
  }

  revalidatePath(`/fleet/${vehicleId}`);
  revalidatePath(`/fleet/${vehicleId}/damage`);
  return { success: true, inspectionId: inspection.id };
}

/** Кузовной ремонт: закрывает открытые метки ссылкой (append-only) + письмо в бюро. */
export async function createBodyRepair(
  vehicleId: string,
  payload: BodyRepairPayload,
): Promise<SaveInspectionResult> {
  const session = await getSessionContext();
  if (!session?.organization) return { success: false, error: "unauthorized" };
  if (!canEditModule(session, "inspection") && !canEditModule(session, "fleet")) {
    return { success: false, error: "forbidden" };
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
    .select("id, fleet_number, plate_number")
    .eq("id", vehicleId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!vehicle) return { success: false, error: "vehicle_not_found" };

  // Метки должны существовать в этой организации, на этой машине, и быть открытыми.
  const { data: markRows } = await supabase
    .from("vehicle_damage_marks")
    .select("id, view, zone_id, label, damage_type, mark_kind, points, inspection_id, vehicle_damage_inspections!inner(vehicle_id, status)")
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

  const { data: repair, error: repairError } = await supabase
    .from("vehicle_damage_repairs")
    .insert({
      organization_id: orgId,
      vehicle_id: vehicleId,
      created_by: session.userId,
      note: note?.trim() || null,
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

  // Дублируем факт во вкладку «Ремонт» машины (модуль обслуживания): пометка
  // «кузовной ремонт», фактическая стоимость. Ошибка здесь не роняет операцию —
  // источник правды остаётся в модуле повреждений.
  try {
    const markRowById = new Map((markRows ?? []).map((m) => [m.id, m]));
    const panels = effectiveItems
      .map((i) => {
        const m = markRowById.get(i.markId);
        return m ? zoneLabelOf(m.view, (m as { zone_id: string }).zone_id, m.label) : null;
      })
      .filter(Boolean)
      .join(", ");
    await supabase.from("repairs").insert({
      organization_id: orgId,
      vehicle_id: vehicleId,
      occurred_on: new Date().toISOString().slice(0, 10),
      severity: "minor",
      description: `${t(locale, "dmgBodyRepair")}: ${panels}`,
      status: "done",
      labor_cost: actualCost ?? 0,
      comment: note?.trim() || "",
      recorded_by: session.userId,
    });
  } catch {
    // намеренно молча
  }

  try {
    const { data: org } = await supabase
      .from("organizations")
      .select("damage_report_email, timezone")
      .eq("id", orgId)
      .maybeSingle();
    if (org?.damage_report_email && markRows) {
      const byId = new Map(markRows.map((m) => [m.id, m]));
      const { subject, html } = repairReportEmail(locale, {
        vehicleLabel: `${vehicle.fleet_number} · ${vehicle.plate_number}`,
        dateStr: orgDateStr(locale, org.timezone ?? null),
        performedBy: session.profile?.full_name ?? "—",
        actualCost: actualCost ?? null,
        items: effectiveItems.map((i, idx) => {
          const m = byId.get(i.markId)!;
          return {
            num: idx + 1,
            typeLabel: m.damage_type
              ? t(locale, DAMAGE_TYPE_LABEL_KEYS[m.damage_type as keyof typeof DAMAGE_TYPE_LABEL_KEYS])
              : m.label,
            zoneLabel: zoneLabelOf(m.view, (m as { zone_id: string }).zone_id, m.label),
            resolutionLabel: t(locale, i.resolution === "repaired" ? "resolutionRepaired" : "resolutionReplaced"),
          };
        }),
        note: note?.trim() || null,
        url: await appUrl(`/fleet/${vehicleId}/damage`),
      });
      const file = buildRepairReportFile(locale, {
        orgName: session.organization.name,
        vehicleLabel: `${vehicle.fleet_number} · ${vehicle.plate_number}`,
        dateStr: orgDateStr(locale, org.timezone ?? null),
        performedBy: session.profile?.full_name ?? "—",
        actualCost: actualCost ?? null,
        items: effectiveItems.map((i) => {
          const m = byId.get(i.markId)!;
          return {
            mark: {
              view: m.view as never,
              zoneId: (m as { zone_id: string }).zone_id,
              label: m.label,
              markKind: (m as { mark_kind: string }).mark_kind as never,
              damageType: (m.damage_type ?? null) as never,
              points: (m as { points: { x: number; y: number }[] | null }).points,
            },
            resolutionLabel: t(locale, i.resolution === "repaired" ? "resolutionRepaired" : "resolutionReplaced"),
          };
        }),
        note: note?.trim() || null,
        sessionId: repair.id,
      });
      void sendEmail(org.damage_report_email, subject, html, [
        { filename: file.filename, content: Buffer.from(file.html).toString("base64") },
      ]);
    }
  } catch {
    // намеренно молча
  }

  revalidatePath(`/fleet/${vehicleId}`);
  revalidatePath(`/fleet/${vehicleId}/damage`);
  return { success: true, inspectionId: repair.id };
}
