// Куда ведёт подсказка «норму меняют в „Операции → Туры“» из карточки находки о пробеге.
//
// Норма для курьеров без тура принадлежит ЛОКАЦИИ МАШИНЫ (`tour_settings`, по строке на
// локацию), а человек смотрит аудит топлива всей фирмы из своей локации. Поэтому ссылка
// ведёт на экран «Туры» локации машины: своя локация — обычный переход, другая локация, где
// человек состоит, — через `/locations/open` (переключает место работы; рисовать только через
// `DashLink` — он ставит обычную `<a>` без предзагрузки, сторож `locations-open-links.test.ts`).
// Локация, куда человеку хода нет, — без ссылки: слова остаются, чтобы было понятно, где
// норму меняют (решение владельца 12.11, вопрос 41).
import { locationsOpenHref } from "@/lib/auth/scope";

/** Строка «Курьеры без тура (FLEX)» на экране «Туры»: якорь, к которому приводит ссылка. */
export const FLEX_ROW_ANCHOR = "flex-norm-row";
export const TOURS_FLEX_PATH = `/daily/tours#${FLEX_ROW_ANCHOR}`;

export type FlexNormLink = {
  /** Адрес или null — ссылки нет, подсказка словами. */
  href: string | null;
  /** Машина не в текущей локации — в подсказке называем локацию. */
  elsewhere: boolean;
};

export function flexNormLink(i: {
  /** Локация машины; null — неизвестна. */
  vehicleOrgId: string | null;
  /** Локация, в которой человек сейчас работает. */
  hereOrgId: string;
  /** Локации, где человек состоит (`session.depots`). */
  depotIds: readonly string[];
}): FlexNormLink {
  if (!i.vehicleOrgId) return { href: null, elsewhere: false };
  if (i.vehicleOrgId === i.hereOrgId) return { href: TOURS_FLEX_PATH, elsewhere: false };
  if (i.depotIds.includes(i.vehicleOrgId)) {
    return { href: locationsOpenHref(i.vehicleOrgId, TOURS_FLEX_PATH), elsewhere: true };
  }
  return { href: null, elsewhere: true };
}
