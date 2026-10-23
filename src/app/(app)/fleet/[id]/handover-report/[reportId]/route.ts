// Файл-отчёт «Замена автомобиля»: всегда отдаём СОХРАНЁННЫЙ снапшот (не
// пересобираем на лету) — открытые повреждения на момент передачи со временем
// могут закрыться ремонтом, поэтому только снапшот гарантированно показывает
// то же самое, что было подписано. С 23.10 у каждой ноги замены свой снапшот
// под своим id (возврат, сдача донором, выдача) — роут отдаёт снапшот по id акта.
// ?download=1 отдаёт как файл. ?original=1 — подписанный оригинал общего акта замены,
// если старый акт разложили на отдельные (scripts/split-combined-handover-acts.ts):
// разложенный лежит под `<id>.html`, оригинал переехал в `<id>.orig.html` с прежним хэшем.

import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSessionContext, hasModuleAccess } from "@/lib/auth/session";
import { resolveLocale } from "@/lib/i18n/messages";
import { reportChromeHtml } from "@/lib/report/damage-report-html";
import { contentDisposition } from "@/lib/export/file-name";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string; reportId: string }> },
) {
  const { id: vehicleId, reportId } = await params;
  // reportId идёт в storage-ключ — строго UUID.
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!UUID_RE.test(vehicleId) || !UUID_RE.test(reportId)) {
    return new NextResponse("not found", { status: 404 });
  }
  const session = await getSessionContext();
  if (!session?.organization) return new NextResponse("unauthorized", { status: 401 });
  // Прочитать подписанный акт — чтение, а не запись: организация в режиме
  // только просмотра обязана видеть собственные документы.
  if (!hasModuleAccess(session, "fleet")) return new NextResponse("forbidden", { status: 403 });
  const orgId = session.organization.id;
  const supabase = await createClient();

  const { data: handover } = await supabase
    .from("vehicle_handovers")
    .select("id")
    .eq("id", reportId)
    .eq("vehicle_id", vehicleId)
    .eq("organization_id", orgId)
    .eq("status", "submitted")
    .maybeSingle();
  if (!handover) return new NextResponse("not found", { status: 404 });

  // Снимок лежит под префиксом локации, где акт подписали. После переезда
  // машины акт переезжает (move_vehicle_to_location), а файл остаётся на месте
  // и пути в журнале хэшей нет — ищем по локациям СВОЕЙ компании: сначала
  // текущая, потом остальные; ключом человека, а где у него нет права —
  // служебным, только ПОСЛЕ проверки выше (акт этой машины в этой локации).
  const companyOrgs = [
    ...new Set([...session.depots.map((d) => d.id), ...(session.company?.id ? [session.company.id] : [])]),
  ].filter((id) => id !== orgId);
  const url = new URL(request.url);
  const original = url.searchParams.get("original") === "1";
  const fileName = original ? `${reportId}.orig.html` : `${reportId}.html`;
  let { data: blob } = await supabase.storage.from("reports").download(`${orgId}/${fileName}`);
  let admin: ReturnType<typeof createAdminClient> | null = null;
  for (const other of companyOrgs) {
    if (blob) break;
    const path = `${other}/${fileName}`;
    ({ data: blob } = await supabase.storage.from("reports").download(path));
    if (blob) break;
    try {
      admin ??= createAdminClient();
      ({ data: blob } = await admin.storage.from("reports").download(path));
    } catch (e) {
      console.error("[handover-report] snapshot via service key failed:", e instanceof Error ? e.message : e);
      break;
    }
  }
  if (!blob) return new NextResponse("not found", { status: 404 });

  const download = url.searchParams.get("download") === "1";
  const filename = `kepwise-handover-${reportId.slice(0, 8)}${original ? "-original" : ""}.html`;
  const snapshot = await blob.text();
  // Онлайн-просмотр: впрыскиваем кнопки «Поделиться»/«←» поверх снапшота;
  // скачиваемый файл остаётся чистым (как подписан).
  const html = download
    ? snapshot
    : snapshot.replace(
        "</body>",
        `${reportChromeHtml(resolveLocale(session.profile?.locale), { filename, backHref: `/fleet/${vehicleId}` })}</body>`,
      );
  return new NextResponse(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      ...(download ? { "Content-Disposition": contentDisposition(filename) } : {}),
    },
  });
}
