// POST /api/inventory/labels
//   { ids: uuid[], target?: { kind: "sheet", format, start?, frame? }
//                         | { kind: "tape", profileId: uuid, profileUpdatedAt: string } }
//   или прежнее { ids, format: "70x37"|"48x25", start?, frame? } — это лист A4.
//
// QR-наклейки: лист A4 (спек «Инвентарь» § 9, п. 3) или лента Brother P-touch по профилю
// принтера фирмы (спек 2026-10-07-ptouch-labels § 5, § 8). Ответ — { url, fileName }:
// подписанная ссылка на PDF в приватном бакете report-exports; ошибки — { error: код }.
// Профиль читается по RLS пользователя (не админским клиентом): нет в видимых — 404,
// изменён после превью — 409, модель или лента вне каталога — 422. Пока профиль не
// принят, журнал не пишется: печати, которой не было, в нём нет.
// Создание PDF НИЧЕГО не отмечает: отметка «Наклейки наклеены» — отдельное действие
// (`markLabelsApplied`) после того, как лист действительно напечатан и наклеен.
//
// Порядок как у Nachweis, fail-closed: сессия (401) → право «Инвентарь» (403) →
// наблюдатель без поддержки (403) → параметры (400) → [лента: профиль своей фирмы
// 404/409/422] → журнал выгрузки (503) → чтение → сборка (500; сбой каталога ленты — 422)
// → хранилище (500).
// В наклейку идёт только то, что человек видит по RLS в активной локации: чужой
// или списанный id молча отпадает.
import { NextResponse } from "next/server";
import { isObserverWithoutSupport } from "@/lib/auth/report-access";
import { getSessionContext, hasModuleAccess, hasOrgContext } from "@/lib/auth/session";
import { exportFileName, fileCompanyLabel } from "@/lib/export/file-name";
import { todayIn } from "@/lib/i18n/datetime";
import { labelProfileOrgId } from "@/lib/inventory/label-profiles-server";
import { labelFormat } from "@/lib/inventory/label-sheet";
import { parseLabelTarget } from "@/lib/inventory/label-target";
import { isPtouchModel, isTapeMm, tapeProblem, type PtouchModelKey, type TapeMm } from "@/lib/inventory/ptouch-models";
import { renderTapeLabels } from "@/lib/inventory/tape-pdf";
import { createClient } from "@/lib/supabase/server";
import { ActionError } from "@/lib/actions/action-error";
import { renderLabelSheet } from "@/lib/inventory/label-sheet-pdf";
import { loadLabelItems, storeInventoryFile } from "@/lib/inventory/export-rows-server";
import { recordReportExport } from "@/lib/reports/audit-server";

export const runtime = "nodejs";
export const maxDuration = 120;

/** Предел за один лист-заказ: больше тысячи наклеек одним PDF — это ошибка, а не работа. */
const MAX_LABELS = 1000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fail(status: number, code: string) {
  return NextResponse.json({ error: code }, { status, headers: { "cache-control": "private, no-store" } });
}

export async function POST(request: Request) {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) return fail(401, "errSessionExpired");
  if (!hasModuleAccess(session, "inventory")) return fail(403, "errNoRightsHere");
  if (isObserverWithoutSupport(session)) return fail(403, "rptSupportOnly");

  const body = (await request.json().catch(() => null)) as { ids?: unknown } | null;
  const target = parseLabelTarget(body);
  if (!body || !target || !Array.isArray(body.ids)) return fail(400, "rptErrParams");
  const ids = [...new Set(body.ids.filter((x): x is string => typeof x === "string" && UUID_RE.test(x)))];
  if (!ids.length || ids.length > MAX_LABELS) return fail(400, "rptErrParams");

  // Лента: профиль по RLS пользователя, до журнала. tape_mm из numeric(4,1) приходит
  // числом или строкой — приводим; updated_at сверяем как момент времени (формат
  // PostgREST «+00:00» и браузерный «Z» — одно и то же).
  let tape: { model: PtouchModelKey; mm: TapeMm; showName: boolean } | null = null;
  if (target.kind === "tape") {
    const supabase = await createClient();
    const { data: profile, error: profileError } = await supabase
      .from("inventory_label_profiles")
      .select("id, model, tape_mm, show_name, updated_at")
      .eq("id", target.profileId)
      // RLS пускает профили всех фирм, где человек состоит; печатаем только по своей.
      .eq("organization_id", labelProfileOrgId(session))
      .maybeSingle();
    if (profileError) {
      console.error("[inventory/labels] profile:", profileError.message);
      return fail(500, "rptErrBuild");
    }
    if (!profile) return fail(404, "invLblProfileGone");
    const changed = Date.parse(String(profile.updated_at)) !== Date.parse(target.profileUpdatedAt);
    if (changed) return fail(409, "invLblProfileChanged");
    const mm = Number(profile.tape_mm);
    if (tapeProblem(String(profile.model), mm) !== null || !isPtouchModel(profile.model) || !isTapeMm(mm)) {
      return fail(422, "invLblProfileUnsupported");
    }
    tape = { model: profile.model, mm, showName: profile.show_name === true };
  }

  const sheet = target.kind === "sheet" ? target : null;
  const orgId = session.organization.id;
  const logged = await recordReportExport(session, {
    organizationId: orgId,
    entityType: "inventory_labels",
    entityId: orgId,
    report: "inventory_labels",
    details: tape
      ? { target: "tape", model: tape.model, tape: tape.mm, count: ids.length }
      : { format: sheet!.format, start: sheet!.start, count: ids.length, frame: sheet!.frame },
  });
  if (!logged) return fail(503, "errReportAuditFailed");

  const company = session.company?.name ?? session.organization.name ?? "";
  let file: Buffer;
  try {
    const items = await loadLabelItems(session, ids);
    if (!items.length) return fail(404, "errRecordGone");
    file = tape
      ? await renderTapeLabels({ items, model: tape.model, tape: tape.mm, showName: tape.showName, company })
      : await renderLabelSheet({ items, company, format: sheet!.format, start: sheet!.start, frame: sheet!.frame });
  } catch (e) {
    // Каталог или раскладка разошлись с профилем (лента больше не годится): это
    // причина профиля, а не сбой сборки.
    const where = tape ? ` ${tape.model} ${tape.mm} mm` : "";
    if (e instanceof ActionError && e.digest.startsWith("invLblErr")) {
      console.error(`[inventory/labels] tape unsupported at build:${where}: ${e.digest}`);
      return fail(422, "invLblProfileUnsupported");
    }
    console.error(`[inventory/labels] build${where}:`, e instanceof Error ? e.message : e);
    return fail(500, "rptErrBuild");
  }

  const fileName = exportFileName({
    what: "QR-Etiketten",
    subject: tape ? `${tape.model} ${tape.mm} mm` : labelFormat(sheet!.format).caption,
    company: fileCompanyLabel(session),
    date: todayIn(session.organization.timezone),
    ext: "pdf",
  });
  try {
    const url = await storeInventoryFile(orgId, new Uint8Array(file), "application/pdf", "pdf", fileName);
    return NextResponse.json({ url, fileName }, { headers: { "cache-control": "private, no-store" } });
  } catch (e) {
    console.error("[inventory/labels] storage:", e instanceof Error ? e.message : e);
    return fail(500, "rptErrStorage");
  }
}
