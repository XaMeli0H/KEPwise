// Что делать со сканом QR-наклейки (`/i/<id>`): чистое решение по ответу
// `inventory_resolve_item` (224). Без I/O — чтобы четыре исхода проверялись
// тестом, а не глазами у шкафа с вещами.
//
// Ответ базы бывает трёх видов: `null` (вещи нет ИЛИ она чужой фирмы — не
// различаем, чтобы по id нельзя было узнать, что вещь существует), `{no_right}`
// (человек в фирме вещи, но права на «Инвентарь» нет) и `{organization_id,
// location_label, can_open}`. Названия вещи в ответе нет нарочно: без права
// страница не показывает ничего про вещь.
//
// Скан короткого кода (`/i/<код>`, 235) спрашивает `inventory_resolve_code`: тот же
// ответ плюс `item_id` — только когда `can_open`. Дальше страница работает с этим
// uuid, а не с кодом из пути: его и передаёт третьим аргументом.
//
// Вещь передана в связанную фирму (238): ответ ведёт по журналу передач к живой
// записи. Человек может её открыть — тот же ответ, что у локации, плюс `switch`,
// `company_name` и `item_id` ЖИВОЙ записи (и для старой uuid-наклейки страница берёт
// uuid из ответа, а не из пути). Не может — `{transferred, company_name}`: «вещь
// передана в фирму “Б”», без данных живой записи.

export type ResolveResult =
  | {
      organization_id: string;
      location_label: string;
      can_open: true;
      item_id?: string;
      /** 238: живая запись переданной вещи — в другой организации человека. */
      switch?: boolean;
      company_name?: string;
    }
  | { no_right: true }
  | { transferred: true; company_name: string };

export type ResolveDecision =
  | { kind: "open"; href: string }
  | {
      kind: "switch";
      orgId: string;
      label: string;
      /** 238: вещь передана, живая запись — у фирмы `companyName` (пусто — переключение локации). */
      companyName?: string;
    }
  | { kind: "transferred"; companyName: string }
  | { kind: "no_right" }
  | { kind: "not_found" };

export function resolveDecision(
  r: ResolveResult | null,
  activeOrgId: string,
  itemId: string,
): ResolveDecision {
  if (!r || typeof r !== "object") return { kind: "not_found" };
  if ("no_right" in r && r.no_right === true) return { kind: "no_right" };
  if ("transferred" in r && r.transferred === true) {
    return { kind: "transferred", companyName: typeof r.company_name === "string" ? r.company_name : "" };
  }
  if (!("organization_id" in r) || typeof r.organization_id !== "string") return { kind: "not_found" };
  // Открывать можно только то, что база сама назвала открываемым.
  if (r.can_open !== true) return { kind: "no_right" };
  if (r.organization_id === activeOrgId) return { kind: "open", href: `/inventory/${itemId}` };
  if (r.switch === true && typeof r.company_name === "string" && r.company_name) {
    return { kind: "switch", orgId: r.organization_id, label: r.location_label, companyName: r.company_name };
  }
  return { kind: "switch", orgId: r.organization_id, label: r.location_label };
}
