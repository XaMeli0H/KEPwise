// GET /api/inventory/labels/png?item=<uuid>&profile=<uuid>&v=<updated_at профиля>
// GET /api/inventory/labels/png?items=<uuid,uuid,…>&profile=<uuid>&v=<updated_at профиля>
//
// PNG на ленту Brother P-touch — для печати с телефона через приложение Brother (спек
// 2026-10-07-ptouch-labels § 7; картинка — tape-png.ts). `item=` — одна наклейка
// («INV-00001 · 12 mm.png»); `items=` — лента из 1…TAPE_STRIP_MAX наклеек одной картинкой с
// пунктиром разреза, в порядке запроса («INV-00001 … INV-00010 · 12 mm.png»): приложение
// вставляет только одну картинку за раз. Ответ — сама картинка вложением; ошибки — { error: код }.
//
// Порядок и проверки — как у POST /api/inventory/labels, fail-closed: сессия (401) → право
// «Инвентарь» (403) → наблюдатель без поддержки (403) → запрос с чужого сайта (403) → параметры (400) → профиль своей
// фирмы по RLS (404/409/422) → журнал выгрузки (503) → вещь своей локации, не списанная
// (404; из ленты пропавшие вещи выпадают, не осталось ни одной — 404) → сборка (422/500).
// Каждая картинка — строка журнала с числом наклеек: печать с телефона — та же выгрузка, что и PDF.
import { NextResponse } from "next/server";
import { ActionError } from "@/lib/actions/action-error";
import { isObserverWithoutSupport } from "@/lib/auth/report-access";
import { getSessionContext, hasModuleAccess, hasOrgContext } from "@/lib/auth/session";
import { contentDisposition } from "@/lib/export/file-name";
import { loadLabelItems } from "@/lib/inventory/export-rows-server";
import { readTapeProfile } from "@/lib/inventory/label-profiles-server";
import { TAPE_STRIP_MAX, renderTapeStripPng, tapeStripFileName } from "@/lib/inventory/tape-png";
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
  const single = params.get("item");
  const list = params.get("items");
  const profileId = params.get("profile") ?? "";
  const version = params.get("v") ?? "";
  // Ровно одно из `item` и `items`; повтор вещи в ленте — одна наклейка.
  const requested = single !== null && list === null ? [single] : list !== null && single === null ? list.split(",") : [];
  const itemIds = [...new Set(requested)];
  if (
    !itemIds.length ||
    itemIds.length > TAPE_STRIP_MAX ||
    !itemIds.every((id) => UUID_RE.test(id)) ||
    !UUID_RE.test(profileId) ||
    !version
  ) {
    return fail(400, "rptErrParams");
  }

  const profile = await readTapeProfile(session, profileId, version);
  if (!profile.ok) return fail(profile.status, profile.code);

  const orgId = session.organization.id;
  const logged = await recordReportExport(session, {
    organizationId: orgId,
    entityType: "inventory_labels",
    entityId: orgId,
    report: "inventory_labels",
    details: { target: "tape-png", model: profile.model, tape: profile.mm, count: itemIds.length },
  });
  if (!logged) return fail(503, "errReportAuditFailed");

  const where = `${profile.model} ${profile.mm} mm`;
  let png: Buffer;
  let numbers: string[];
  try {
    // loadLabelItems сортирует по номеру — лента идёт в порядке запроса (как выбрал человек).
    const byId = new Map((await loadLabelItems(session, itemIds)).map((x) => [x.id, x]));
    const items = itemIds.flatMap((id) => byId.get(id) ?? []);
    if (!items.length) return fail(404, "errRecordGone");
    numbers = items.map((x) => x.inventory_number);
    png = await renderTapeStripPng({ items, model: profile.model, tape: profile.mm });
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
      "content-disposition": contentDisposition(tapeStripFileName(numbers, profile.mm)),
      "cache-control": NO_STORE,
    },
  });
}
