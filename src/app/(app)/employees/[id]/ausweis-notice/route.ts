// Печатное уведомление работника об Ausweismitführungspflicht (§ 2a SchwarzArbG):
// самодостаточный HTML — см. src/lib/report/ausweis-notice-html.ts. По умолчанию
// открывается в браузере (печать → PDF через кнопку в документе); ?download=1
// отдаёт как файл. Доступ — admin | hr | compliance (сотрудник должен быть в своей
// организации; это НЕ ставит запись в журнал вручений — только рендер документа).
import { todayIn } from "@/lib/i18n/datetime";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { renderAusweisNoticeHtml } from "@/lib/report/ausweis-notice-html";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSessionContext();
  if (
    !session?.organization ||
    (!isAdmin(session) && !hasModuleAccess(session, "hr") && !hasModuleAccess(session, "compliance"))
  ) {
    return new NextResponse("Forbidden", { status: 403 });
  }

  const { id } = await params;
  const supabase = await createClient();
  const orgId = session.organization.id;

  const [{ data: employee }, { data: profile }] = await Promise.all([
    supabase
      .from("employees")
      .select("full_name")
      .eq("id", id)
      .eq("organization_id", orgId)
      .single(),
    supabase
      .from("ma_company_profiles")
      .select("street, postal_code, city")
      .eq("organization_id", orgId)
      .maybeSingle(),
  ]);
  if (!employee) return new NextResponse("not found", { status: 404 });

  const plzCity = [profile?.postal_code, profile?.city].filter((s) => s && s.trim()).join(" ");
  const orgAddress = [profile?.street, plzCity].filter((s) => s && s.trim()).join(", ");
  // В поясе фирмы — как и запись в журнале (personnel.ts), иначе на бумаге и в
  // журнале за одно вручение стояли разные числа.
  const date = todayIn(session.organization.timezone);

  const html = renderAusweisNoticeHtml({
    orgName: session.organization.name,
    orgAddress,
    employeeName: employee.full_name,
    date,
    uiLocale: session.profile?.locale,
  });

  const url = new URL(request.url);
  const download = url.searchParams.get("download") === "1";
  // Кириллица/умляуты схлопнулись бы в "____" — тогда фолбэк на "hinweis".
  const lastName = (employee.full_name as string).trim().split(/\s+/).pop() ?? "";
  const sanitized = lastName.replace(/[^a-zA-Z0-9._-]/g, "");
  const safeName = sanitized || "hinweis";

  return new NextResponse(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      ...(download
        ? {
            "Content-Disposition": `attachment; filename="ausweis-hinweis-${safeName}-${date}.html"`,
          }
        : {}),
    },
  });
}
