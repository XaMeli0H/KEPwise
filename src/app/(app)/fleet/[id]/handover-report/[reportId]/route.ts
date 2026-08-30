// Файл-отчёт «Замена автомобиля»: всегда отдаём СОХРАНЁННЫЙ снапшот (не
// пересобираем на лету) — открытые повреждения на момент передачи со временем
// могут закрыться ремонтом, поэтому только снапшот гарантированно показывает
// то же самое, что было подписано. Один и тот же снапшот сохранён под id
// обеих ног замены — этот роут отдаёт его по любому из них. ?download=1
// отдаёт как файл.

import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, canEditModule } from "@/lib/auth/session";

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
  if (!canEditModule(session, "fleet")) return new NextResponse("forbidden", { status: 403 });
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

  const { data: blob } = await supabase.storage.from("reports").download(`${orgId}/${reportId}.html`);
  if (!blob) return new NextResponse("not found", { status: 404 });

  const url = new URL(request.url);
  const download = url.searchParams.get("download") === "1";
  return new NextResponse(await blob.text(), {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      ...(download
        ? { "Content-Disposition": `attachment; filename="kepwise-handover-${reportId.slice(0, 8)}.html"` }
        : {}),
    },
  });
}
