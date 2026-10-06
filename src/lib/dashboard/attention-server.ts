import "server-only";

import { ActionError } from "@/lib/actions/action-error";
import { hasModuleAccess } from "@/lib/auth/session";
import { fleetListRight } from "@/lib/fleet/fleet-view";
import { resolveLocale } from "@/lib/i18n/messages";
import { employeesListRight, type EmployeeRoster } from "@/lib/personnel/roster-view";
import { engineFlagArgs, viewerCanSeeHealth } from "@/lib/reminders/personal";
import { getReminders, mayReceiveVacationReminder, type Reminder } from "@/lib/reminders/query";
import type { SessionContext } from "@/types/database";
import {
  groupReminders,
  hiddenByRights,
  rosterGroups,
  serviceGroup,
  sortGroups,
  type AttentionGroup,
  type AttentionRights,
} from "./attention";

/** hasModuleAccess уже пускает владельца и админа — отдельный isAdmin не нужен. */
export function rightsOf(session: SessionContext): AttentionRights {
  return {
    health: viewerCanSeeHealth(session),
    compliance: hasModuleAccess(session, "compliance"),
    vacationCarry: mayReceiveVacationReminder(session),
    fleet: fleetListRight(session),
    inspection: hasModuleAccess(session, "inspection"),
    insurance: hasModuleAccess(session, "insurance"),
  };
}

/** Подписи групп «Внимания», скрытых правами зрителя, на его языке (строка под карточкой). */
export function hiddenAttention(session: SessionContext, section: "employees" | "fleet"): string[] {
  return hiddenByRights(rightsOf(session), section, resolveLocale(session.profile?.locale));
}

/**
 * Лента движка с теми же аргументами (флаги зрителя — `engineFlagArgs`), что у `routedReminders` (колокольчик).
 * React cache() склеивает вызовы по аргументам ТОЛЬКО внутри одного рендера
 * страницы: колокольчик — отдельный клиентский запрос (/api/reminders/badge), с ним
 * кэш не делится. Здесь он нужен, чтобы прогрев (`warmAttention`) и сама группа
 * шли одним обращением к базе. Маршрутизацию и скрытие крестиком НЕ применяем —
 * это личные задачи. Меняешь аргументы тут — держи их в согласии с personal.ts.
 */
function engineReminders(session: SessionContext): Promise<Reminder[]> {
  const org = session.organization;
  if (!org) return Promise.resolve([]);
  return getReminders(
    org.id,
    org.timezone ?? null,
    org.parent_id === undefined ? undefined : (org.parent_id ?? org.id),
    ...engineFlagArgs(session),
  );
}

/**
 * Прогрев: страница зовёт его рядом с загрузчиком списка, и самая тяжёлая часть
 * «Внимания» (лента движка) стартует одной волной с ним, а не после его ожидания.
 * Те же аргументы, что у групп, — cache() отдаст ту же задачу. Читает ленту лишь
 * тогда, когда группы её действительно спросят (то же условие, что ниже), —
 * без права прогрев не должен платить за запрос, которого не будет. Сам права
 * не «решает»: отказ по-прежнему бросают группы.
 */
export async function warmAttention(session: SessionContext, section: "employees" | "fleet"): Promise<unknown> {
  const rights = rightsOf(session);
  const wanted =
    section === "employees"
      ? employeesListRight(session) && (rights.health || rights.compliance || rights.vacationCarry)
      : fleetListRight(session);
  return wanted ? engineReminders(session) : undefined;
}

export async function employeeAttentionGroups(session: SessionContext, roster: EmployeeRoster): Promise<AttentionGroup[]> {
  // Второй слой: загрузчик не полагается на гард страницы.
  if (!employeesListRight(session)) throw new ActionError("Forbidden");
  const locale = resolveLocale(session.profile?.locale);
  const rights = rightsOf(session);
  // Ни одного права на группы движка — ленту не читаем вовсе.
  const needsEngine = rights.health || rights.compliance || rights.vacationCarry;
  const fromEngine = needsEngine ? groupReminders(await engineReminders(session), rights, "employees", locale) : [];
  return sortGroups([...rosterGroups(roster, locale), ...fromEngine]);
}

export async function fleetAttentionGroups(
  session: SessionContext,
  serviceRows: { id: string; plate: string; kmLeft: number }[],
): Promise<AttentionGroup[]> {
  if (!fleetListRight(session)) throw new ActionError("Forbidden");
  const locale = resolveLocale(session.profile?.locale);
  const rights = rightsOf(session);
  const service = serviceGroup(serviceRows, locale);
  const fromEngine = groupReminders(await engineReminders(session), rights, "fleet", locale);
  return sortGroups([...(service ? [service] : []), ...fromEngine]);
}
