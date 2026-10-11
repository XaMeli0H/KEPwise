// Акт ремонта: печатный документ по ЗАВЕРШЁННОМУ ремонту (как акт передачи авто). Собирается
// из базы на каждый запрос — завершённый ремонт закрыт (253), меняется только через шаг назад.
// ?download=1 отдаёт чистый файл без кнопок.
import { NextResponse } from "next/server";
import { getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { isUuid } from "@/lib/fuel-audit/validate";
import { resolveLocale } from "@/lib/i18n/messages";
import { contentDisposition } from "@/lib/export/file-name";
import { getRepair } from "@/lib/maintenance/query";
import { buildRepairActHtml, repairActFilename } from "@/lib/report/repair-act-html";
import { workshopCompanyId, workshopPageRights } from "@/lib/workshop/require-server";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) return new NextResponse("not found", { status: 404 });
  const session = await getSessionContext();
  if (!hasOrgContext(session)) return new NextResponse("unauthorized", { status: 401 });
  // Чтение документа — не запись: фирма в режиме «только чтение» свои акты видит.
  // Право — как у карточки ремонта: «Мастерская» в любой организации фирмы.
  const [rights, detail] = await Promise.all([
    workshopPageRights(session),
    getRepair(workshopCompanyId(session), id),
  ]);
  if (!rights.view) return new NextResponse("forbidden", { status: 403 });
  // Акт есть только у завершённого ремонта: у открытого и отменённого подписывать нечего.
  if (!detail || detail.repair.status !== "done") return new NextResponse("not found", { status: 404 });

  const download = new URL(request.url).searchParams.get("download") === "1";
  const filename = repairActFilename(detail.vehicle?.plateNumber ?? "", detail.repair.occurred_on);
  const html = buildRepairActHtml(detail, {
    locale: resolveLocale(session.profile?.locale),
    tz: session.organization.timezone,
    companyName: session.company?.name ?? session.organization.name,
    chrome: download ? null : { filename, backHref: `/workshop/repairs/${id}` },
  });
  return new NextResponse(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
      ...(download ? { "Content-Disposition": contentDisposition(filename) } : {}),
    },
  });
}
