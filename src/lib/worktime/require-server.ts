// src/lib/worktime/require-server.ts — гарды и разбор отказов «Рабочего времени».
//
// Не "use server": экспорт из файла "use server" становится конечной точкой,
// доступной клиенту, и вернул бы ему сессию. Отсюда их берут страницы
// /worktime и src/lib/actions/worktime.ts.
//
// Второй слой — функции 232: каждая сама проверяет право `worktime` в локации
// (worktime_require), принадлежность сотрудника и причину у выгруженного месяца.
import "server-only";
import { redirect } from "next/navigation";
import { ActionError } from "@/lib/actions/action-error";
import { explainDbError } from "@/lib/actions/explain-error";
import { homePath } from "@/lib/auth/home";
import {
  assertCanWrite,
  canEditModule,
  getSessionContext,
  hasModuleAccess,
  hasModuleEditRight,
  hasOrgContext,
  type OrgSessionContext,
  refuseEdit,
} from "@/lib/auth/session";

/** Просмотр раздела (страницы): без входа — на /login, без права — в первый доступный раздел. */
export async function requireWorktimeView(): Promise<OrgSessionContext> {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!hasModuleAccess(session, "worktime")) redirect(homePath(session));
  return session as OrgSessionContext;
}

/** Правка в активной организации (вход + субъект + право + платёжный барьер). */
export async function requireWorktimeEdit(): Promise<OrgSessionContext> {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!canEditModule(session, "worktime")) {
    // Право есть, а подписка в «только чтение» — своя причина, а не «нет прав».
    if (hasModuleEditRight(session, "worktime")) assertCanWrite(session);
    throw refuseEdit(session, "errNoRightsHere");
  }
  return session;
}

/** Коды отказа функций 232/233 (raise exception … P0001) → ключ словаря. */
const WORKTIME_CODES: Record<string, string> = {
  // 233: у K, U, UU, WE, FREI часов работы нет (code_with_times и negative_time ушли с временем).
  code_with_hours: "errWorktimeCodeWithHours",
  target_has_days: "errWorktimeTargetHasDays",
  reason_required: "errWorktimeReasonRequired",
  duration_too_long: "errWorktimeDurationTooLong",
  support_session_forbidden: "errWorktimeSupportSession",
  already_voided: "errWorktimeAlreadyVoided",
  bad_input: "errWorktimeBadInput",
  not_found: "errRecordGone",
  no_right: "errNoRightsHere",
  // Журнал, ставки и минималка только дописываются: сюда через действия не попасть.
  worktime_event_immutable: "errWorktimeBadInput",
  pay_terms_immutable: "errWorktimeBadInput",
  minimum_wage_rate_immutable: "errWorktimeBadInput",
};

/** «2026-02-03» → «03.02.» — даты занятых дней для текста «уже есть записи». */
function shortDate(iso: string): string {
  const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(iso.trim());
  return m ? `${m[2]}.${m[1]}.` : iso.trim();
}

/**
 * Отказ базы → ActionError с объяснением. `target_has_days` несёт занятые даты в
 * DETAIL — они встают в текст («уже есть записи: 03.02., 04.02.»).
 */
export function worktimeDbError(error: { code?: string; message: string; details?: string | null }): ActionError {
  console.error("[worktime]", error.code ?? "", error.message);
  const raised = error.code === "P0001" || !error.code ? WORKTIME_CODES[error.message.trim()] : undefined;
  if (raised === "errWorktimeTargetHasDays") {
    const dates = (error.details ?? "").split(",").filter((d) => d.trim()).map(shortDate);
    return new ActionError(dates.length ? `errWorktimeTargetHasDays:${dates.join(", ")}` : "errWorktimeTargetHasDaysPlain");
  }
  if (raised) return new ActionError(raised);
  return new ActionError(explainDbError(error));
}
