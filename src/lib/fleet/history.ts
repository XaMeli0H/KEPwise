// Единый таймлайн истории одной машины: назначения водителей, смены статуса
// (ТО/ремонт/поломка), обходы, повреждения, ремонты, пробег — с автором каждого
// действия. Источник для «кто был за рулём в дату X» (для пересылки штрафов)
// и общей картины по авто.
import { createClient } from "@/lib/supabase/server";
import { getMoveHistory } from "@/lib/locations/move-history";
import { authorNames } from "@/lib/auth/authors";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import type { AppIconName } from "@/components/ui/app-icon";

const STATUS_KEY: Record<string, string> = {
  active: "active",
  at_base: "atBase",
  in_maintenance: "inMaintenance",
  out_of_service: "outOfService",
  reserved: "reserved",
};

export type VehicleHistoryEvent = {
  sort: string; // ISO для сортировки (desc)
  date: string; // YYYY-MM-DD для показа
  icon: AppIconName;
  title: string;
  detail: string;
  /** Кто выполнил действие (profiles.full_name) — рендерится с иконкой user. */
  author?: string;
  /** Ссылка на печатный акт/отчёт (повреждения, передача) — открывается в новой вкладке. */
  reportUrl?: string;
};

export type VehicleHistory = {
  vehicle: {
    id: string;
    plate_number: string;
    fleet_number: string;
    make: string;
    model: string;
  };
  currentDriver: string | null;
  events: VehicleHistoryEvent[];
};

const day = (iso: string) => (iso ?? "").slice(0, 10);

export type AssignmentRow = {
  employee_id: string | null;
  assigned_at: string;
  released_at: string | null;
  assigned_by: string | null;
  start_known: boolean | null;
  end_known: boolean | null;
};

/**
 * Строки истории по записям закрепления. Запись, перенесённая миграцией 150 из
 * «текущего водителя» (start_known = false), честно пишет «начало не записано» вместо
 * даты вставки — это дата миграции, а не дата, когда водитель сел за руль. Так же
 * строка, закрытая чисткой 150 без записи о переезде (end_known = false), пишет
 * «конец не записан» вместо даты закрытия.
 */
export function assignmentEvents(
  rows: AssignmentRow[],
  nameById: Map<string, string>,
  authorOf: (userId: unknown) => string | undefined,
  locale: Locale,
): VehicleHistoryEvent[] {
  return rows.map((a) => {
    const name = nameById.get(a.employee_id as string) ?? "—";
    const from = a.start_known === false ? t(locale, "rptStartNotRecorded") : day(a.assigned_at);
    const to = a.released_at
      ? a.end_known === false ? t(locale, "rptEndNotRecorded") : day(a.released_at)
      : t(locale, "historyNow");
    return {
      sort: a.assigned_at,
      date: from,
      icon: "user",
      // Кратко называем действие: из одного имени не ясно, что это смена водителя.
      title: `${t(locale, "historyDriverChange")}: ${name}`,
      detail: `${from} → ${to}`,
      author: authorOf(a.assigned_by),
    };
  });
}

export async function getVehicleHistory(
  orgId: string,
  vehicleId: string,
  locale: Locale,
): Promise<VehicleHistory | null> {
  const supabase = await createClient();

  const { data: vehicle } = await supabase
    .from("vehicles")
    .select("id, plate_number, fleet_number, make, model, assigned_employee_id")
    .eq("id", vehicleId)
    .eq("organization_id", orgId)
    .single();
  if (!vehicle) return null;

  const [assignments, statusEvents, inspections, damages, repairs, odo, employees, handovers] = await Promise.all([
    supabase
      .from("vehicle_assignments")
      .select("employee_id, assigned_at, released_at, assigned_by, start_known, end_known")
      .eq("vehicle_id", vehicleId)
      .eq("organization_id", orgId)
      .order("assigned_at", { ascending: false }),
    supabase
      .from("vehicle_status_events")
      .select("new_status, event_type, comment, created_at, actor_id")
      .eq("vehicle_id", vehicleId)
      .eq("organization_id", orgId),
    supabase
      .from("vehicle_inspections")
      .select("inspected_on, condition, notes, inspected_by")
      .eq("vehicle_id", vehicleId)
      .eq("organization_id", orgId),
    supabase
      .from("vehicle_damage_inspections")
      .select("created_at, submitted_at, created_by, culprit_employee_id, marks:vehicle_damage_marks(id)")
      .eq("vehicle_id", vehicleId)
      .eq("organization_id", orgId)
      .eq("status", "submitted"),
    supabase
      .from("repairs")
      .select("occurred_on, severity, description, status, recorded_by")
      .eq("vehicle_id", vehicleId)
      .eq("organization_id", orgId),
    // Аннулированное показание (157) в ленте не показываем: человек аннулировал именно
    // опечатку, и оставить её рядом с верной значит снова заставить гадать, какая из двух.
    supabase
      .from("vehicle_odometer_entries")
      .select("odometer, comment, recorded_at, recorded_by")
      .eq("vehicle_id", vehicleId)
      .eq("organization_id", orgId)
      .is("voided_at", null),
    supabase.from("employees").select("id, full_name").eq("organization_id", orgId),
    supabase
      .from("vehicle_handovers")
      .select("id, from_employee_id, to_employee_id, odometer_km, submitted_at, created_by")
      .eq("vehicle_id", vehicleId)
      .eq("organization_id", orgId)
      .eq("status", "submitted"),
  ]);

  const nameById = new Map(
    (employees.data ?? []).map((e) => [e.id as string, e.full_name as string]),
  );
  // Ссылка на отчёт показывается только если снапшот реально сохранён
  // (см. storeReportSnapshotForAll в vehicle-handover-actions.ts — заливка
  // может не удаться, и тогда маршрут .../handover-report/[reportId] отдаст
  // 404; без этой проверки история молча ссылалась бы в никуда).
  const handoverIds = (handovers.data ?? []).map((h) => h.id as string);
  const reportedHandoverIds = new Set<string>();
  if (handoverIds.length) {
    const { data: reportHashes } = await supabase
      .from("vehicle_handover_report_hashes")
      .select("handover_id")
      .eq("organization_id", orgId)
      .in("handover_id", handoverIds);
    for (const r of reportHashes ?? []) reportedHandoverIds.add(r.handover_id as string);
  }
  // Автор действия (auth.users → profiles) — одним запросом для всех типов событий.
  const authors = await authorNames(supabase, [
    ...(assignments.data ?? []).map((a) => a.assigned_by as string | null),
    ...(statusEvents.data ?? []).map((s) => s.actor_id as string | null),
    ...(inspections.data ?? []).map((i) => i.inspected_by as string | null),
    ...(damages.data ?? []).map((d) => d.created_by as string | null),
    ...(repairs.data ?? []).map((r) => r.recorded_by as string | null),
    ...(odo.data ?? []).map((o) => o.recorded_by as string | null),
    ...(handovers.data ?? []).map((h) => h.created_by as string | null),
  ]);
  const authorOf = (userId: unknown): string | undefined =>
    authors.get((userId as string) ?? "") || undefined;
  const events: VehicleHistoryEvent[] = [];

  // Назначения водителей — периоды (для «кто был за рулём в дату X»). После миграции 150
  // у каждой машины с водителем есть открытая запись закрепления, поэтому отдельной
  // строки «текущий водитель» больше нет — иначе водитель показывался бы дважды.
  events.push(...assignmentEvents(assignments.data ?? [], nameById, authorOf, locale));

  // Переезд между локациями (23.09): лежит в audit_log с самого начала, но до сих
  // пор был виден только в досье PDF. «Почему сменился номер в парке» — вопрос,
  // который задают именно здесь.
  for (const m of await getMoveHistory(orgId, "vehicle", vehicleId, locale)) {
    events.push({
      sort: m.at,
      date: (m.at ?? "").slice(0, 10),
      icon: "truck",
      title: t(locale, "historyMovedLocation"),
      detail: [m.fromName ? `← ${m.fromName}` : "", m.detail].filter(Boolean).join(" · "),
    });
  }
  const currentDriver = vehicle.assigned_employee_id
    ? nameById.get(vehicle.assigned_employee_id as string) ?? null
    : null;

  for (const s of statusEvents.data ?? []) {
    const et = s.event_type as string;
    const reasonKey =
      et === "breakdown"
        ? "reasonBreakdown"
        : et === "accident"
          ? "reasonAccident"
          : et === "scheduled"
            ? "reasonScheduled"
            : null;
    const icon: AppIconName =
      et === "breakdown" ? "warn" : et === "accident" ? "car" : et === "scheduled" ? "wrench" : "car";
    const statusLabel = t(locale, STATUS_KEY[s.new_status as string] ?? "outOfService");
    const title = reasonKey ? t(locale, reasonKey) : statusLabel;
    // Системные события (архивация) пишут в comment служебную строку на английском
    // («Vehicle archived») — её не показываем; статус уже локализован в title.
    // Пользовательский comment (поломка/авария) остаётся.
    const showComment = et !== "archived";
    const detail = [reasonKey ? `→ ${statusLabel}` : "", showComment ? (s.comment as string) || "" : ""]
      .filter(Boolean)
      .join(" · ");
    events.push({
      sort: s.created_at as string,
      date: day(s.created_at as string),
      icon,
      title,
      detail,
      author: authorOf(s.actor_id),
    });
  }

  for (const ins of inspections.data ?? []) {
    const cond = ins.condition != null ? `${ins.condition}/10` : "";
    events.push({
      sort: ins.inspected_on as string,
      date: ins.inspected_on as string,
      icon: "inspection",
      title: t(locale, "walkaround"),
      detail: [cond, ins.notes as string].filter(Boolean).join(" · "),
      author: authorOf(ins.inspected_by),
    });
  }

  // Осмотры повреждений (только зафиксированные): сколько меток, виновник, кто оформил.
  for (const d of damages.data ?? []) {
    const at = (d.submitted_at as string | null) ?? (d.created_at as string);
    const culprit = d.culprit_employee_id ? nameById.get(d.culprit_employee_id as string) : null;
    events.push({
      sort: at,
      date: day(at),
      icon: "warn",
      title: t(locale, "damageInspection"),
      detail: [
        tFormat(locale, "historyDamageCount", { count: (d.marks as { id: string }[] | null)?.length ?? 0 }),
        culprit ?? "",
      ]
        .filter(Boolean)
        .join(" · "),
      author: authorOf(d.created_by),
    });
  }

  for (const r of repairs.data ?? []) {
    events.push({
      sort: r.occurred_on as string,
      date: r.occurred_on as string,
      icon: "wrench",
      title: r.description
        ? `${t(locale, "maintenance")}: ${r.description}`
        : t(locale, "maintenance"),
      detail: t(locale, r.severity === "major" ? "repairMajor" : "repairMinor"),
      author: authorOf(r.recorded_by),
    });
  }

  for (const o of odo.data ?? []) {
    events.push({
      sort: o.recorded_at as string,
      date: day(o.recorded_at as string),
      icon: "gauge",
      title: `${t(locale, "odometer")}: ${o.odometer} km`,
      detail: (o.comment as string) || "",
      author: authorOf(o.recorded_by),
    });
  }

  for (const h of handovers.data ?? []) {
    const base = t(locale, "replaceReturnToBase");
    const fromName = h.from_employee_id ? (nameById.get(h.from_employee_id as string) ?? "—") : base;
    const toName = h.to_employee_id ? (nameById.get(h.to_employee_id as string) ?? "—") : base;
    const at = h.submitted_at as string;
    events.push({
      sort: at,
      date: day(at),
      icon: "key",
      title: t(locale, "handoverHistoryEntry"),
      detail: `${fromName} → ${toName} · ${h.odometer_km} km`,
      author: authorOf(h.created_by),
      reportUrl: reportedHandoverIds.has(h.id as string)
        ? `/fleet/${vehicleId}/handover-report/${h.id as string}`
        : undefined,
    });
  }

  events.sort((a, b) => (b.sort ?? "").localeCompare(a.sort ?? ""));

  return {
    vehicle: {
      id: vehicle.id as string,
      plate_number: vehicle.plate_number as string,
      fleet_number: vehicle.fleet_number as string,
      make: vehicle.make as string,
      model: vehicle.model as string,
    },
    currentDriver,
    events,
  };
}
