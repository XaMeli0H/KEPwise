import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { buildWorkbook, xlsxResponse, type Cell } from "@/lib/export/workbook";
import { t, resolveLocale } from "@/lib/i18n/messages";
import { companyFileName } from "@/lib/export/file-name";

const TYPE_KEY: Record<string, string> = {
  vacation: "vacation",
  unpaid: "unpaid",
  other: "otherLeave",
};

export async function GET() {
  const session = await getSessionContext();
  if (
    !session?.organization ||
    (!isAdmin(session) && !hasModuleAccess(session, "scheduling"))
  ) {
    return new Response("Forbidden", { status: 403 });
  }

  const locale = resolveLocale(session.profile?.locale);
  const supabase = await createClient();
  const orgId = session.organization.id;

  const [{ data: employees }, { data: leaves }, { data: sick }] = await Promise.all([
    supabase.from("employees").select("id, full_name").eq("organization_id", orgId),
    supabase
      .from("leaves")
      .select("employee_id, leave_type, starts_on, ends_on, status")
      .eq("organization_id", orgId),
    supabase
      .from("sick_leaves")
      .select("employee_id, starts_on, ends_on")
      .eq("organization_id", orgId),
  ]);

  const nameById = new Map((employees ?? []).map((e) => [e.id, e.full_name]));

  const rows: Cell[][] = [];
  for (const l of leaves ?? []) {
    rows.push([
      nameById.get(l.employee_id) ?? "—",
      t(locale, TYPE_KEY[l.leave_type] ?? "otherLeave"),
      l.starts_on,
      l.ends_on,
      t(locale, l.status === "approved" ? "statusApproved" : "statusPlanned"),
    ]);
  }
  for (const s of sick ?? []) {
    rows.push([nameById.get(s.employee_id) ?? "—", t(locale, "onSick"), s.starts_on, s.ends_on, ""]);
  }
  rows.sort((a, b) => String(a[2] ?? "").localeCompare(String(b[2] ?? "")));

  const headers = [
    t(locale, "name"),
    t(locale, "leaveType"),
    t(locale, "leaveFrom"),
    t(locale, "leaveUntil"),
    t(locale, "status"),
  ];

  const buffer = await buildWorkbook({
    sheetName: t(locale, "scheduling"),
    headers,
    rows,
  });
  return xlsxResponse(buffer, companyFileName(session.organization.name, "scheduling-plan"));
}
