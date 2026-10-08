// Что делать со сканом QR-наклейки (`/i/<id>`): чистое решение по ответу
// `inventory_resolve_item` (241). Без I/O — чтобы исходы проверялись тестом, а не
// глазами у шкафа с вещами.
//
// Инвентарь общий на фирму (240): вещь лежит на головной организации, и
// переключать локацию ради неё не нужно никогда. Ответ базы бывает таким:
//   • `null` — вещи нет ИЛИ она чужой фирмы (не различаем, чтобы по id нельзя было
//     узнать, что вещь существует);
//   • `{no_right}` — человек в фирме вещи, но права на «Инвентарь» нет;
//   • `{organization_id, can_open: true}` — место вещи человеку видно: открыть;
//   • `{organization_id, location_label, can_open: false}` — вещь в локации, где
//     человек не состоит: сказать, в какой (подпись — только эта, без данных вещи).
// Названия вещи в ответе нет нарочно: без права страница не показывает ничего про вещь.
//
// Скан короткого кода (`/i/<код>`, 235) спрашивает `inventory_resolve_code`: тот же
// ответ плюс `item_id` — только когда `can_open`. Дальше страница работает с этим
// uuid, а не с кодом из пути: его и передаёт третьим аргументом.
//
// Вещь передана в связанную фирму (238): ответ ведёт по журналу передач к живой
// записи. Человек может её открыть — `can_open`, `company_name` и `item_id` ЖИВОЙ
// записи; если она в другой его фирме — `foreign` (страница предложит перейти в
// фирму). Не может — `{transferred, company_name}`: «вещь передана в фирму “Б”».

export type ResolveResult =
  | {
      organization_id: string;
      location_label: string | null;
      can_open: boolean;
      item_id?: string;
      /** 238: живая запись переданной вещи (поле осталось в ответе базы; решение его не читает). */
      switch?: boolean;
      company_name?: string;
    }
  | { no_right: true }
  | { transferred: true; company_name: string };

export type ResolveDecision =
  | { kind: "open"; href: string }
  /** Вещь фирмы в локации, где человек не состоит; `label` — подпись локации, если есть. */
  | { kind: "hidden"; label: string | null }
  /** Вещь видна, но в другой фирме человека (живая запись переданной вещи или вторая фирма). */
  | { kind: "foreign"; orgId: string; companyName: string }
  | { kind: "transferred"; companyName: string }
  | { kind: "no_right" }
  | { kind: "not_found" };

/**
 * `companyId` — головная организация фирмы сессии (`inventoryOrgId`): вещь своей
 * фирмы открывается из любой её локации и из «Все локации».
 */
export function resolveDecision(r: ResolveResult | null, companyId: string, itemId: string): ResolveDecision {
  if (!r || typeof r !== "object") return { kind: "not_found" };
  if ("no_right" in r && r.no_right === true) return { kind: "no_right" };
  if ("transferred" in r && r.transferred === true) {
    return { kind: "transferred", companyName: typeof r.company_name === "string" ? r.company_name : "" };
  }
  if (!("organization_id" in r) || typeof r.organization_id !== "string") return { kind: "not_found" };
  if (r.can_open === false) {
    return { kind: "hidden", label: typeof r.location_label === "string" && r.location_label ? r.location_label : null };
  }
  // Открывать можно только то, что база сама назвала открываемым.
  if (r.can_open !== true) return { kind: "not_found" };
  if (r.organization_id === companyId) return { kind: "open", href: `/inventory/${itemId}` };
  return {
    kind: "foreign",
    orgId: r.organization_id,
    companyName: typeof r.company_name === "string" ? r.company_name : "",
  };
}
