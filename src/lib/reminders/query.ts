// src/lib/reminders/query.ts
// Unified "what needs attention" feed, aggregated live over fleet/personnel/
// complaints/fuel. Each underlying query is RLS-scoped, so users only see
// signals from modules they can access.
import { createClient } from "@/lib/supabase/server";
import { getComplaints } from "@/lib/complaints/query";
import { getFuelOverview } from "@/lib/fuel/query";
import { ausweisValid } from "@/lib/pqkep/calc";

export type ReminderSeverity = "red" | "yellow";
export type Reminder = {
  key: string;
  category: "service" | "ausweis" | "complaint" | "fuel";
  title: string;
  detail: string;
  href: string;
  severity: ReminderSeverity;
};

const SERVICE_SOON = 2000; // km
const SERVICE_URGENT = 500; // km
const AUSWEIS_SOON_DAYS = 60;

function addDays(iso: string, days: number): string {
  const d = new Date(iso);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

export async function getReminders(orgId: string): Promise<Reminder[]> {
  const supabase = await createClient();
  const today = new Date().toISOString().slice(0, 10);
  const soonCutoff = addDays(today, AUSWEIS_SOON_DAYS);
  const out: Reminder[] = [];

  // 1. Service due (km until service <= threshold).
  const { data: vehicles } = await supabase
    .from("vehicles")
    .select("id, fleet_number, current_odometer, last_service_odometer, service_interval_km")
    .eq("organization_id", orgId)
    .eq("is_archived", false);
  for (const v of vehicles ?? []) {
    const kmUntil = v.last_service_odometer + v.service_interval_km - v.current_odometer;
    if (kmUntil <= SERVICE_SOON) {
      out.push({
        key: `service-${v.id}`,
        category: "service",
        title: v.fleet_number,
        detail: `${Math.max(kmUntil, 0)} km`,
        href: `/fleet/${v.id}`,
        severity: kmUntil <= SERVICE_URGENT ? "red" : "yellow",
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
    });
  }

  // 4. Fuel over-consumption (latest month flagged).
  const fuel = await getFuelOverview(orgId);
  for (const f of fuel) {
    if (f.latest?.anomaly) {
      out.push({
        key: `fuel-${f.vehicleId}`,
        category: "fuel",
        title: f.fleetNumber,
        detail: f.latest.lPer100 != null ? `${f.latest.lPer100.toFixed(1)} L/100km` : "",
        href: `/fuel/${f.vehicleId}`,
        severity: "yellow",
      });
    }
  }

  // Red first.
  return out.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "red" ? -1 : 1));
}
