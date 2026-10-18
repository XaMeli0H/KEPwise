import "server-only";

import { ActionError } from "@/lib/actions/action-error";
import { depotLabel } from "@/lib/auth/active-org";
import { isAllScope, scopeOrgIds, scopePickable } from "@/lib/auth/scope";
import { hasModuleAccess } from "@/lib/auth/session";
import { fleetListRight } from "@/lib/fleet/fleet-view";
import { todayIn } from "@/lib/i18n/datetime";
import { resolveLocale, t } from "@/lib/i18n/messages";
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
import {
  addRecordOrgs,
  attentionModule,
  hrefOrgMap,
  mergeReminders,
  scopeAttentionLinks,
  type ScopedReminder,
} from "./scoped-reminders";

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
 * Общий режим «Все локации»: лента движка по каждому депо метки, где у человека
 * есть право на модуль раздела (`attentionModule`), — параллельно, одной волной,
 * затем склейка: строки компании — один раз, строки депо — все (mergeReminders). Каждый
 * вызов — тот же getReminders с примитивами-аргументами, поэтому прогрев и
 * группы попадают в одни и те же записи cache() и не читают базу дважды.
 * Регламент живёт на компании — `companyIdIn` у всех депо один.
 */
async function scopedEngineReminders(session: SessionContext, section: "employees" | "fleet"): Promise<ScopedReminder[]> {
  const org = session.organization;
  if (!org) return [];
  const companyId = session.company?.id ?? org.parent_id ?? org.id;
  const flags = engineFlagArgs(session);
  const perOrg = await Promise.all(
    scopeOrgIds(session, attentionModule(session, section)).map(async (orgId) => ({
      orgId,
      reminders: await getReminders(orgId, org.timezone ?? null, companyId, ...flags),
    })),
  );
  return mergeReminders(perOrg);
}

/** Подпись депо для строки «Внимания» — как в переключателе локаций. */
function depotNamer(session: SessionContext): (orgId: string) => string {
  const head = t(resolveLocale(session.profile?.locale), "depotHead");
  const names = new Map(session.depots.map((d) => [d.id, depotLabel(d, head)]));
  return (orgId) => names.get(orgId) ?? "";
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
  if (!wanted) return undefined;
  return isAllScope(session) ? scopedEngineReminders(session, section) : engineReminders(session);
}

export async function employeeAttentionGroups(session: SessionContext, roster: EmployeeRoster): Promise<AttentionGroup[]> {
  // Второй слой: загрузчик не полагается на гард страницы.
  if (!employeesListRight(session)) throw new ActionError("Forbidden");
  const locale = resolveLocale(session.profile?.locale);
  const rights = rightsOf(session);
  // Ни одного права на группы движка — ленту не читаем вовсе.
  const needsEngine = rights.health || rights.compliance || rights.vacationCarry;
  if (isAllScope(session)) {
    const reminders = needsEngine ? await scopedEngineReminders(session, "employees") : [];
    const groups = sortGroups([...rosterGroups(roster, locale), ...groupReminders(reminders, rights, "employees", locale)]);
    // Строки списка (документы, онбординг) знают депо сотрудника (orgId) — ведут туда.
    const hrefOrg = addRecordOrgs(hrefOrgMap(reminders), "/employees/", [...roster.docList, ...roster.obList]);
    return scopeAttentionLinks(groups, hrefOrg, depotNamer(session), scopePickable(session));
  }
  const fromEngine = needsEngine ? groupReminders(await engineReminders(session), rights, "employees", locale) : [];
  return sortGroups([...rosterGroups(roster, locale), ...fromEngine]);
}

export async function fleetAttentionGroups(
  session: SessionContext,
  /** `orgId` — депо машины (общий режим): строка ТО по пробегу ведёт в своё депо. */
  serviceRows: { id: string; plate: string; kmLeft: number; orgId?: string }[],
): Promise<AttentionGroup[]> {
  if (!fleetListRight(session)) throw new ActionError("Forbidden");
  const locale = resolveLocale(session.profile?.locale);
  const rights = rightsOf(session);
  const service = serviceGroup(serviceRows, locale);
  // Горизонт карточки — месяц от сегодня по поясу фирмы (ATTENTION_HORIZON_DAYS).
  const today = todayIn(session.organization?.timezone);
  if (isAllScope(session)) {
    const reminders = await scopedEngineReminders(session, "fleet");
    const groups = sortGroups([...(service ? [service] : []), ...groupReminders(reminders, rights, "fleet", locale, today)]);
    const hrefOrg = addRecordOrgs(hrefOrgMap(reminders), "/fleet/", serviceRows);
    return scopeAttentionLinks(groups, hrefOrg, depotNamer(session), scopePickable(session));
  }
  const fromEngine = groupReminders(await engineReminders(session), rights, "fleet", locale, today);
  return sortGroups([...(service ? [service] : []), ...fromEngine]);
}
