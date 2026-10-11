// src/lib/fuel-audit/month-gate-server.ts — общий вход действий в месяц аудита топлива:
// прочитать месяц единым загрузчиком и решить, можно ли в нём править (спек 2026-10-11,
// § 3.4, § 3.7). Им пользуются действия месяца (`src/lib/actions/fuel-month.ts`) и
// перепривязка заправки из находки (`reassignFindingVehicle` в `fuel-audit.ts`): правило
// «закрытый месяц не правят, закрытый с хвостами сначала открывает система» — одно.
//
// НЕ "use server": зовётся только изнутри действий, уже прошедших гард записи в «Топливо»
// (`requireFuelEdit`). Чтение месяца идёт служебным ключом — без гарда его звать нельзя.
import "server-only";
import type { OrgSessionContext } from "@/lib/auth/session";
import { fuelOrgId } from "./fuel-org";
import { monthHalfKeys, parseMonthKey, type ActionMonthView } from "./month-actions";
import { reopenClosedMonths } from "./month-reopen-server";
import { loadMonthViews, type MonthView } from "./month-server";

/**
 * Месяц из единого загрузчика. ВЫЗЫВАТЬ ТОЛЬКО ПОСЛЕ ГАРДА: чтение идёт служебным ключом.
 * Сбой чтения — null и строка в логе: действие отвечает «Ошибка», а не решает по половине данных.
 */
export async function loadView(orgId: string, tz: string, month: string): Promise<MonthView | null> {
  try {
    return (await loadMonthViews(orgId, tz, [month]))[0] ?? null;
  } catch (e) {
    console.error("[fuel-month] month read:", month, e);
    return null;
  }
}

/**
 * Месяц закрыт по журналу, но с хвостами (`sync_reopen`): дописать системное «открыт снова».
 * Причину выводит проверка пересчёта из того, что блокирует месяц сейчас (§ 3.7); событие
 * пишет функция базы под блокировкой месяца — параллельный вызов второго не добавит (тогда
 * ответ 0, и это тоже успех: журнал уже правдив). false — запись не удалась.
 * ВЫЗЫВАТЬ ТОЛЬКО ПОСЛЕ ГАРДА и только по решению `monthGate`.
 */
export async function openStaleClosed(session: OrgSessionContext, month: string): Promise<boolean> {
  try {
    await reopenClosedMonths(fuelOrgId(session), session.organization.timezone, monthHalfKeys(month), null);
    return true;
  } catch (e) {
    console.error("[fuel-month] stale closed month: reopen write failed:", month, e);
    return false;
  }
}

/**
 * Общий вход пометок и пробега: код отказа — или null, когда править можно (в том числе после
 * успешной записи «открыт снова» у месяца, закрытого с хвостами).
 */
export async function passGate(
  session: OrgSessionContext,
  month: string,
  gate: "ok" | "open_first" | "sync_reopen" | "not_closable" | "not_found",
): Promise<string | null> {
  if (gate === "ok") return null;
  if (gate === "not_closable") return "fuelMonthNotClosable";
  if (gate === "open_first") return "fuelMonthOpenFirst";
  if (gate === "not_found") return "notFound";
  return (await openStaleClosed(session, month)) ? null : "error";
}

/**
 * Можно ли править заправки этих моментов (`occurred_local`) — код отказа или null. Месяц
 * берётся у КАЖДОЙ затронутой заправки; отказ одного месяца — отказ всему вызову. Что значит
 * «можно», решает переданное правило: `bindingGate` у привязки из находки, `fillGate` у
 * карточки заправки. Месяц, закрытый по журналу, но с хвостами, сначала открывает система.
 * ВЫЗЫВАТЬ ТОЛЬКО ПОСЛЕ ГАРДА: месяц читается служебным ключом.
 */
export async function fillsRefusal(
  session: OrgSessionContext,
  occurredLocal: readonly string[],
  gate: (view: Pick<ActionMonthView, "status" | "input">) => Parameters<typeof passGate>[2],
): Promise<string | null> {
  for (const raw of [...new Set(occurredLocal.map((at) => at.slice(0, 7)))].sort()) {
    const month = parseMonthKey(raw);
    if (!month) return "notFound";
    const view = await loadView(fuelOrgId(session), session.organization.timezone, month);
    if (!view) return "error";
    const refusal = await passGate(session, month, gate(view));
    if (refusal) return refusal;
  }
  return null;
}
