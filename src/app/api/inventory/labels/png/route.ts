// GET /api/inventory/labels/png?item=<uuid>&profile=<uuid>&v=<updated_at профиля>
//
// PNG одной наклейки на ленту Brother P-touch — для печати с телефона через приложение
// Brother (спек 2026-10-07-ptouch-labels § 7; картинка — tape-png.ts). Ответ — сама картинка
// вложением «INV-00001 · 12 mm.png»; ошибки — { error: код }.
//
// Порядок и проверки — как у POST /api/inventory/labels, fail-closed: сессия (401) → право
// «Инвентарь» (403) → наблюдатель без поддержки (403) → запрос с чужого сайта (403) → параметры (400) → профиль своей
// фирмы по RLS (404/409/422) → журнал выгрузки (503) → вещь своей локации, не списанная
// (404) → сборка (422/500). Каждая картинка — строка журнала: печать с телефона — та же
// выгрузка, что и PDF.
import { NextResponse } from "next/server";
import { ActionError } from "@/lib/actions/action-error";
import { isObserverWithoutSupport } from "@/lib/auth/report-access";
import { getSessionContext, hasModuleAccess, hasOrgContext } from "@/lib/auth/session";
import { contentDisposition } from "@/lib/export/file-name";
import { loadLabelItems } from "@/lib/inventory/export-rows-server";
import { readTapeProfile } from "@/lib/inventory/label-profiles-server";
import { renderTapePng, tapePngFileName } from "@/lib/inventory/tape-png";
import { recordReportExport } from "@/lib/reports/audit-server";

export const runtime = "nodejs";
export const maxDuration = 60;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_STORE = "private, no-store";

function fail(status: number, code: string) {
  return NextResponse.json({ error: code }, { status, headers: { "cache-control": NO_STORE } });
}

export async function GET(request: Request) {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) return fail(401, "errSessionExpired");
  if (!hasModuleAccess(session, "inventory")) return fail(403, "errNoRightsHere");
  if (isObserverWithoutSupport(session)) return fail(403, "rptSupportOnly");

  // GET с куками: чужой сайт мог бы подставить <img src> и писать журнал выгрузок от имени
  // человека. Браузер помечает такие запросы Sec-Fetch-Site; «none» — адрес открыт самим человеком.
  const site = request.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin" && site !== "none") return fail(403, "errNoRightsHere");

  const params = new URL(request.url).searchParams;
  const itemId = params.get("item") ?? "";
  const profileId = params.get("profile") ?? "";
  const version = params.get("v") ?? "";
  if (!UUID_RE.test(itemId) || !UUID_RE.test(profileId) || !version) return fail(400, "rptErrParams");

  const profile = await readTapeProfile(session, profileId, version);
  if (!profile.ok) return fail(profile.status, profile.code);

  const orgId = session.organization.id;
  const logged = await recordReportExport(session, {
    organizationId: orgId,
    entityType: "inventory_labels",
    entityId: orgId,
    report: "inventory_labels",
    details: { target: "tape-png", model: profile.model, tape: profile.mm, count: 1 },
  });
  if (!logged) return fail(503, "errReportAuditFailed");

  const where = `${profile.model} ${profile.mm} mm`;
  let png: Buffer;
  let number: string;
  try {
    const [item] = await loadLabelItems(session, [itemId]);
    if (!item) return fail(404, "errRecordGone");
    number = item.inventory_number;
    png = await renderTapePng({ item, model: profile.model, tape: profile.mm, showName: profile.showName });
  } catch (e) {
    // Каталог разошёлся с профилем (лента больше не годится): причина профиля, а не сбой.
    if (e instanceof ActionError && e.digest.startsWith("invLblErr")) {
      console.error(`[inventory/labels/png] tape unsupported at build: ${where}: ${e.digest}`);
      return fail(422, "invLblProfileUnsupported");
    }
    console.error(`[inventory/labels/png] build ${where}:`, e instanceof Error ? e.message : e);
    return fail(500, "rptErrBuild");
  }

  return new Response(new Uint8Array(png), {
    headers: {
      "content-type": "image/png",
      "content-disposition": contentDisposition(tapePngFileName(number, profile.mm)),
      "cache-control": NO_STORE,
    },
  });
}
