// src/lib/reminders/query.ts
// Unified "what needs attention" feed, aggregated live over fleet/personnel/
// complaints/fuel. Each underlying query is RLS-scoped, so users only see
// signals from modules they can access.
import { createClient } from "@/lib/supabase/server";
import { getComplaints } from "@/lib/complaints/query";
import { getFuelOverview } from "@/lib/fuel/query";
import { ausweisValid } from "@/lib/pqkep/calc";
import {
  NACHWEIS_RULES,
  PQ_DOC_NAME_KEY,
  isGueterkraftRequired,
  latestByTypeAndLabel,
  nachweisStatus,
  nachweisValidUntil,
  type NachweisCycle,
} from "@/lib/pqkep/nachweise";
import { getOpenVehicleTasks } from "@/lib/vehicle-tasks/query";
import { getInspectionOverview } from "@/lib/inspection/query";
import { isBirthdaySoon } from "@/lib/reminders/birthday";
import { resolveResponsible } from "@/lib/responsibilities/resolve";
import { t, tFormat } from "@/lib/i18n/messages";
import {
  PQ_DOCUMENT_TYPES,
  type OrgResponsibility,
  type PqDocumentType,
  type ResponsibilityCategory,
  type VehicleClass,
} from "@/types/database";

export type ReminderSeverity = "red" | "yellow";
export type ReminderCategory =
  | "service"
  | "ausweis"
  | "complaint"
  | "fuel"
  | "task"
  | "document"
  | "birthday"
  | "inspection"
  | "security"
  | "compliance"
  | "damage";
export type Reminder = {
  key: string;
  category: ReminderCategory;
  title: string;
  detail: string;
  href: string;
  severity: ReminderSeverity;
  /** Требует решения (vs. информационное — ДР, аномалии топлива). */
  actionRequired: boolean;
  /** Для обхода: дней до срока (≤0 — просрочен); рендерится локализованно. */
  daysUntil?: number | null;
};

const SERVICE_SOON = 2000; // km
const SERVICE_URGENT = 500; // km

// Заголовок строки про авто: госномер + модель («B-DT 2002 · Ford Transit»).
// Голый номер парка («2», авто-нумерация БД) в ленте уведомлений не говорит ничего.
function vehicleTitle(
  plate: string | null | undefined,
  make?: string | null,
  model?: string | null,
): string {
  const name = [make, model].filter(Boolean).join(" ");
  if (!plate) return name;
  return name ? `${plate} · ${name}` : plate;
}
const AUSWEIS_SOON_DAYS = 60;
const DOC_SOON_DAYS = 60;
const BIRTHDAY_WINDOW_DAYS = 7;

function addDays(iso: string, days: number): string {
  const d = new Date(iso);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

// Категория уведомления → категория ответственности (кому слать).
// «security» здесь нет: такие уведомления персональные, добавляются адресно.
const REMINDER_RESPONSIBILITY: Partial<Record<ReminderCategory, ResponsibilityCategory>> = {
  service: "fleet",
  ausweis: "hr",
  complaint: "claims",
  fuel: "fuel",
  task: "fleet",
  document: "fleet",
  birthday: "hr",
  inspection: "inspection",
  compliance: "compliance",
  damage: "fleet",
};

// Цикл обновления → i18n-ключ pqCycle<...>.
const PQ_CYCLE_KEY: Record<NachweisCycle, string> = {
  quarterly: "pqCycleQuarterly",
  yearly: "pqCycleYearly",
  on_change: "pqCycleOnChange",
  until_expiry: "pqCycleUntilExpiry",
};

// Как и блоки 2 (Ausweis)/6 (Zulassung) выше, getReminders(orgId) не знает locale
// зрителя (роутинг по ответственным происходит до рендера) — строки строятся
// фиксированной локалью "de" через те же t()/tFormat(), что и остальной i18n.
function pqDocName(docType: PqDocumentType, label: string | null): string {
  const base = t("de", PQ_DOC_NAME_KEY[docType]);
  return label ? `${base} · ${label}` : base;
}

function pqCycleDetail(docType: PqDocumentType, label: string | null): string {
  const cycle = t("de", PQ_CYCLE_KEY[NACHWEIS_RULES[docType].cycle]);
  return label ? `${cycle} · ${label}` : cycle;
}

/**
 * Оставить уведомления, адресованные конкретному человеку: ответственный за категорию
 * (из настроек), а если ответственного нет — владелец компании. Чистая логика.
 */
export function visibleReminders(
  reminders: Reminder[],
  opts: {
    responsibilities: Pick<OrgResponsibility, "category" | "member_id">[];
    viewerMemberId: string | null;
    ownerMemberId: string | null;
  },
): Reminder[] {
  if (!opts.viewerMemberId) return [];
  return reminders.filter((r) => {
    const category = REMINDER_RESPONSIBILITY[r.category];
    if (!category) return false;
    const responsible = resolveResponsible(category, opts.responsibilities, opts.ownerMemberId);
    return responsible != null && responsible === opts.viewerMemberId;
  });
}

export async function getReminders(orgId: string): Promise<Reminder[]> {
  const supabase = await createClient();
  const today = new Date().toISOString().slice(0, 10);
  const soonCutoff = addDays(today, AUSWEIS_SOON_DAYS);
  const out: Reminder[] = [];

  // 1. Service due (km until service <= threshold).
  const { data: vehicles } = await supabase
    .from("vehicles")
    .select(
      "id, fleet_number, plate_number, make, model, current_odometer, last_service_odometer, service_interval_km",
    )
    .eq("organization_id", orgId)
    .eq("is_archived", false);
  for (const v of vehicles ?? []) {
    const kmUntil = v.last_service_odometer + v.service_interval_km - v.current_odometer;
    if (kmUntil <= SERVICE_SOON) {
      out.push({
        key: `service-${v.id}`,
        category: "service",
        title: vehicleTitle(v.plate_number, v.make, v.model),
        detail: `${Math.max(kmUntil, 0)} km`,
        href: `/fleet/${v.id}`,
        severity: kmUntil <= SERVICE_URGENT ? "red" : "yellow",
        actionRequired: true,
      });
    }
  }

  // 2. Ausweis missing / expired / expiring within 60 days (active drivers).
  const [{ data: drivers }, { data: docs }] = await Promise.all([
    supabase
      .from("employees")
      .select("id, full_name, is_driver, archived_at")
      .eq("organization_id", orgId)
      .is("archived_at", null),
    supabase
      .from("employee_documents")
      .select("employee_id, expires_on")
      .eq("organization_id", orgId)
      .eq("doc_type", "ausweis"),
  ]);
  const ausweisByEmp = new Map<string, (string | null)[]>();
  for (const d of docs ?? []) {
    const list = ausweisByEmp.get(d.employee_id) ?? [];
    list.push(d.expires_on);
    ausweisByEmp.set(d.employee_id, list);
  }
  for (const e of (drivers ?? []).filter((x) => x.is_driver)) {
    const list = ausweisByEmp.get(e.id) ?? [];
    const hasValid = list.some((exp) => ausweisValid(exp, today));
    if (!hasValid) {
      out.push({
        key: `ausweis-${e.id}`,
        category: "ausweis",
        title: e.full_name,
        detail: "",
        href: "/pqkep",
        severity: "red",
        actionRequired: true,
      });
    } else {
      // valid but expiring soon?
      const expiringSoon = list.some(
        (exp) => exp !== null && exp >= today && exp <= soonCutoff,
      );
      if (expiringSoon) {
        out.push({
          key: `ausweis-soon-${e.id}`,
          category: "ausweis",
          title: e.full_name,
          detail: "",
          href: "/pqkep",
          severity: "yellow",
          actionRequired: true,
        });
      }
    }
  }

  // 3. Complaints overdue (>3 days without update, not resolved).
  const complaints = await getComplaints(orgId);
  for (const c of complaints.filter((x) => x.overdue)) {
    out.push({
      key: `complaint-${c.id}`,
      category: "complaint",
      title: c.parcel_number || c.driverName,
      detail: c.occurred_on,
      href: `/complaints/${c.id}`,
      severity: "red",
      actionRequired: true,
    });
  }

  // 4. Fuel over-consumption (latest month flagged).
  const fuel = await getFuelOverview(orgId);
  for (const f of fuel) {
    if (f.latest?.anomaly) {
      out.push({
        key: `fuel-${f.vehicleId}`,
        category: "fuel",
        title: vehicleTitle(f.plateNumber, f.make, f.model),
        detail: f.latest.lPer100 != null ? `${f.latest.lPer100.toFixed(1)} L/100km` : "",
        href: `/fuel/${f.vehicleId}`,
        severity: "yellow",
        actionRequired: false,
      });
    }
  }

  // 5. Открытые задачи на авто (просроченные — красные).
  const tasks = await getOpenVehicleTasks(orgId);
  for (const tk of tasks) {
    const overdue = tk.due_date != null && tk.due_date < today;
    out.push({
      key: `task-${tk.id}`,
      category: "task",
      title: vehicleTitle(tk.plate_number, tk.make, tk.model) || tk.title,
      detail: tk.title,
      href: `/fleet/${tk.vehicle_id}`,
      severity: overdue ? "red" : "yellow",
      actionRequired: true,
    });
  }

  // 6. Документы авто: истекают/истекли + отсутствует прописка (Zulassung).
  const [{ data: vDocs }, { data: activeVehicles }] = await Promise.all([
    supabase
      .from("vehicle_documents")
      .select("id, vehicle_id, doc_type, expires_on")
      .eq("organization_id", orgId),
    supabase
      .from("vehicles")
      .select("id, fleet_number, plate_number, make, model")
      .eq("organization_id", orgId)
      .eq("is_archived", false),
  ]);
  const docSoonCutoff = addDays(today, DOC_SOON_DAYS);
  const fleetById = new Map(
    (activeVehicles ?? []).map((v) => [v.id, vehicleTitle(v.plate_number, v.make, v.model)]),
  );
  const hasRegistration = new Set<string>();
  for (const d of vDocs ?? []) {
    if (d.doc_type === "registration") hasRegistration.add(d.vehicle_id);
    if (!fleetById.has(d.vehicle_id)) continue; // только активные авто
    if (d.expires_on && d.expires_on <= docSoonCutoff) {
      const expired = d.expires_on < today;
      out.push({
        key: `vdoc-${d.id}`,
        category: "document",
        title: fleetById.get(d.vehicle_id) ?? "",
        detail: d.expires_on,
        href: `/fleet/${d.vehicle_id}`,
        severity: expired ? "red" : "yellow",
        actionRequired: true,
      });
    }
  }
  // Отсутствует прописка (Zulassung, обязательна в Германии) — одна агрегированная
  // строка, чтобы не превращать ленту во флуд при пустых документах.
  const missingReg = [...fleetById.keys()].filter((id) => !hasRegistration.has(id));
  if (missingReg.length > 0) {
    out.push({
      key: "vdoc-missing-reg",
      category: "document",
      title: "Zulassung",
      detail: String(missingReg.length),
      href: "/fleet",
      severity: "red",
      actionRequired: true,
    });
  }

  // 7. Дни рождения сотрудников (информационное).
  const { data: birthdayEmps } = await supabase
    .from("employees")
    .select("id, full_name, birth_date")
    .eq("organization_id", orgId)
    .is("archived_at", null)
    .not("birth_date", "is", null);
  for (const e of birthdayEmps ?? []) {
    if (isBirthdaySoon(e.birth_date, today, BIRTHDAY_WINDOW_DAYS)) {
      out.push({
        key: `birthday-${e.id}`,
        category: "birthday",
        title: e.full_name,
        detail: e.birth_date ?? "",
        href: `/employees/${e.id}`,
        severity: "yellow",
        actionRequired: false,
      });
    }
  }

  // 8. Обход авто: просрочен или подходит срок — напоминания за 10/5/1 день.
  const inspections = await getInspectionOverview(orgId);
  for (const r of inspections) {
    const upcoming = r.daysUntil != null && r.daysUntil > 0 && r.daysUntil <= 10;
    if (!r.due && !upcoming) continue;
    const overdue = r.due; // просрочен или ещё не осматривался
    const severity: ReminderSeverity =
      overdue || (r.daysUntil != null && r.daysUntil <= 1) ? "red" : "yellow";
    out.push({
      key: `inspection-${r.vehicleId}`,
      category: "inspection",
      title: vehicleTitle(r.plateNumber, r.make, r.model),
      detail: r.nextDue ?? r.lastInspectedOn ?? "",
      href: `/inspection/${r.vehicleId}`,
      severity,
      actionRequired: overdue || (r.daysUntil != null && r.daysUntil <= 1),
      daysUntil: r.due ? (r.daysUntil ?? null) : r.daysUntil,
    });
  }

  // 9. PQ-KEP: справки фирмы (Nachweise). «Отсутствует» — только если фирма
  // вообще в процессе/в реестре PQ (иначе 10 красных у новой организации).
  {
    const [{ data: pqDocs }, { data: pqProfile }, { data: pqActiveVehicles }] = await Promise.all([
      supabase
        .from("pq_documents")
        .select("doc_type, label, issued_on, valid_until")
        .eq("organization_id", orgId)
        // Tie-break по created_at — как в getPqNachweise: при двух записях
        // одного дня «свежайшая» должна совпадать со страницей /pqkep/documents.
        .order("issued_on", { ascending: false })
        .order("created_at", { ascending: false }),
      supabase
        .from("pq_company_profiles")
        .select("pq_status")
        .eq("organization_id", orgId)
        .maybeSingle(),
      supabase
        .from("vehicles")
        .select("vehicle_class")
        .eq("organization_id", orgId)
        .eq("is_archived", false),
    ]);
    const pqActive = (pqProfile?.pq_status ?? "none") !== "none";
    const gueterkraftNeeded = isGueterkraftRequired(
      (pqActiveVehicles ?? []).map((v) => v.vehicle_class as VehicleClass),
    );
    // Свежайшая запись на (тип, label) — krankenkasse может быть несколько касс.
    // pqDocs уже отсортирован issued_on desc, created_at desc (см. select выше).
    const typedPqDocs = (pqDocs ?? []).map((d) => ({
      doc_type: d.doc_type as PqDocumentType,
      label: (d.label as string | null) ?? null,
      issued_on: d.issued_on as string,
      valid_until: (d.valid_until as string | null) ?? null,
    }));
    const latestByKey = latestByTypeAndLabel(typedPqDocs);
    for (const docType of PQ_DOCUMENT_TYPES) {
      const required = docType === "gueterkraft_lizenz" ? gueterkraftNeeded : true;
      const entries = [...latestByKey.values()].filter((d) => d.doc_type === docType);
      if (entries.length === 0) {
        const status = nachweisStatus(null, today, required);
        if (status === "missing" && pqActive) {
          out.push({
            key: `pq-doc-${docType}`,
            category: "compliance",
            title: tFormat("de", "pqRemMissing", { name: pqDocName(docType, null) }),
            detail: pqCycleDetail(docType, null),
            href: "/pqkep/documents",
            severity: "red",
            actionRequired: true,
          });
        }
        continue;
      }
      for (const entry of entries) {
        const status = nachweisStatus(entry, today, required);
        if (status === "ok" || status === "not_required") continue;
        const until = nachweisValidUntil(entry);
        const days = until ? Math.round((Date.parse(until) - Date.parse(today)) / 86_400_000) : null;
        const label = entry.label || null;
        out.push({
          key: `pq-doc-${docType}-${entry.label ?? ""}`,
          category: "compliance",
          title:
            status === "expired"
              ? tFormat("de", "pqRemExpired", { name: pqDocName(docType, label) })
              : tFormat("de", "pqRemExpiring", { name: pqDocName(docType, label), days: days ?? 0 }),
          detail: pqCycleDetail(docType, label),
          href: "/pqkep/documents",
          severity: status === "expired" ? "red" : "yellow",
          actionRequired: true,
          daysUntil: days,
        });
      }
    }
  }

  // 10. Осмотры повреждений без подписи проверяющего — зафиксированы мастером
  // замены авто (одна подпись водителя, без виновника/оценки, см. 077) и
  // ждут дозаполнения на /fleet/[id]/damage.
  const { data: incompleteInspRaw } = await supabase
    .from("vehicle_damage_inspections")
    .select(
      "id, vehicle_id, vehicle:vehicles(plate_number, make, model, is_archived), " +
        "signatures:vehicle_damage_signatures(role)",
    )
    .eq("organization_id", orgId)
    .eq("status", "submitted");
  for (const insp of (incompleteInspRaw ?? []) as unknown as {
    id: string;
    vehicle_id: string;
    vehicle: { plate_number: string; make: string; model: string; is_archived: boolean } | null;
    signatures: { role: string }[];
  }[]) {
    if (!insp.vehicle || insp.vehicle.is_archived) continue;
    if (insp.signatures.some((s) => s.role === "inspector")) continue;
    out.push({
      key: `damage-${insp.id}`,
      category: "damage",
      title: vehicleTitle(insp.vehicle.plate_number, insp.vehicle.make, insp.vehicle.model),
      detail: "",
      href: `/fleet/${insp.vehicle_id}/damage`,
      severity: "yellow",
      actionRequired: true,
    });
  }

  // Red first.
  return out.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "red" ? -1 : 1));
}
