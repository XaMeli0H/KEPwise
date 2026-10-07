// «Требует внимания» в общем режиме «Все локации» (07.10): чистая часть.
//
// Движок напоминаний считает по одной организации. В общем режиме его зовут по
// разу на каждое депо метки, а здесь ленты склеиваются: строки уровня компании
// (Marktzugang) приходят от каждого депо с одним и тем же `key` — их оставляем
// один раз, за первым депо; строки депо остаются все (COMPANY_KEY_PREFIXES). Ссылки карточки ведут в своё депо через
// `/locations/open`: карточка записи открывается только из её локации.
//
// Без I/O и без сессии: права, депо и подписи приходят готовыми.

import { hasModuleAccess } from "@/lib/auth/session";
import { locationsOpenHref, pickHref } from "@/lib/auth/scope";
import type { Reminder } from "@/lib/reminders/query";
import type { SessionContext } from "@/types/database";
import type { AttentionGroup } from "./attention";

export type ScopedReminder = Reminder & { orgId: string };

/**
 * Модуль, по праву на который выбираются депо для раздела. Список сотрудников
 * открывается и с правом на кадры, и с правом на автопарк — поэтому «hr», если
 * оно есть, иначе «fleet».
 */
export function attentionModule(session: SessionContext, section: "employees" | "fleet"): "fleet" | "hr" {
  if (section === "fleet") return "fleet";
  return hasModuleAccess(session, "hr") ? "hr" : "fleet";
}

/**
 * Префиксы ключей строк УРОВНЯ КОМПАНИИ — движок считает их по `companyIdIn`, а
 * не по депо, и каждое депо возвращает одну и ту же строку. Сверено по
 * src/lib/reminders/query.ts (07.10): по компании читаются только Marktzugang
 * (`maReminders(companyId)` → `ma-…`) и регламент обслуживания, но строки
 * регламента — `plan-<машина>:<пункт>`, по машине депо, и не совпадают.
 *
 * Все остальные совпадения ключей от разных депо — НЕ дубли: сводные строки
 * депо без id (`vdoc-missing-reg`, `briefing-<тема>-<корзина>`,
 * `vacation-balance-missing`, `inventory-min-…`, `worktime-retention-<месяц>`)
 * считают своё депо, и склейка по ключу молча теряла бы данные второго.
 * Новый блок движка по компании — допиши его префикс сюда.
 */
export const COMPANY_KEY_PREFIXES = ["ma-"] as const;

function isCompanyKey(key: string): boolean {
  return COMPANY_KEY_PREFIXES.some((p) => key.startsWith(p));
}

/**
 * Ленты депо в одну. Строка уровня компании остаётся один раз — за первым депо
 * (головное идёт первым); строки депо сохраняются все, каждая со своим `orgId`.
 */
export function mergeReminders(perOrg: { orgId: string; reminders: Reminder[] }[]): ScopedReminder[] {
  const seen = new Set<string>();
  const out: ScopedReminder[] = [];
  for (const { orgId, reminders } of perOrg) {
    for (const r of reminders) {
      if (isCompanyKey(r.key)) {
        if (seen.has(r.key)) continue;
        seen.add(r.key);
      }
      out.push({ ...r, orgId });
    }
  }
  return out;
}

/** Путь без query и якоря — ключ карты «ссылка → депо». */
export function hrefPath(href: string): string {
  return href.split(/[?#]/)[0];
}

/**
 * Карта «путь записи → депо» из склеенной ленты. Её же дополняют другие
 * источники строк (ТО по пробегу, документы и онбординг из списка сотрудников),
 * когда их строки знают своё депо.
 */
export function hrefOrgMap(reminders: readonly ScopedReminder[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const r of reminders) {
    const path = hrefPath(r.href);
    if (!map.has(path)) map.set(path, r.orgId);
  }
  return map;
}

/**
 * Дополнить карту строками, которые знают своё депо (`orgId`), — машины для ТО по
 * пробегу (`/fleet/<id>`), сотрудники для документов и онбординга
 * (`/employees/<id>`). Строка без `orgId` карту не трогает: её ссылка уйдёт на
 * «Выбери локацию». Уже известный путь не перебивается.
 */
export function addRecordOrgs(
  map: Map<string, string>,
  prefix: "/fleet/" | "/employees/",
  rows: readonly { id: string; orgId?: string }[],
): Map<string, string> {
  for (const r of rows) {
    const path = `${prefix}${r.id}`;
    if (r.orgId && !map.has(path)) map.set(path, r.orgId);
  }
  return map;
}

/** Карточка записи — только из своей локации; остальное открывается через «Выбери локацию». */
const RECORD_PREFIXES = ["/fleet/", "/employees/"];

/**
 * Ссылки групп для общего режима. Строка о машине или сотруднике, чьё депо
 * известно, — вход в это депо, и имя локации перед подписью («Süd · HU 15.09»).
 * Любая другая ссылка строки и заголовок группы — «Выбери локацию»: страница
 * работает по одному депо, а какому — человек решит сам.
 */
export function scopeAttentionLinks(
  groups: AttentionGroup[],
  hrefOrg: Map<string, string>,
  depotName: (orgId: string) => string,
): AttentionGroup[] {
  return groups.map((g) => ({
    ...g,
    ...(g.href ? { href: pickHref(g.href) } : {}),
    items: g.items.map((item) => {
      const path = hrefPath(item.href);
      const org = RECORD_PREFIXES.some((p) => path.startsWith(p)) ? hrefOrg.get(path) : undefined;
      if (!org) return { ...item, href: pickHref(item.href) };
      const note = [depotName(org), item.note].filter(Boolean).join(" · ");
      return { ...item, href: locationsOpenHref(org, item.href), ...(note ? { note } : {}) };
    }),
  }));
}
