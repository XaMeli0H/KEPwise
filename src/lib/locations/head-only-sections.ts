// src/lib/locations/head-only-sections.ts — разделы «по одной локации» в виде фирмы
// («Hauptstandort», 12.10) и право на них в каждой локации.
//
// Строка `HeadOnlyNote` над таким разделом даёт кнопки других локаций. До 18.10 кнопки
// стояли у всех локаций человека, и та, где права на раздел нет, переключала локацию и
// уводила домой — человек терял и раздел, и выбранную локацию. Права по правилу 229 одни на
// все локации человека, расхождение бывает у старых членств — для них и фильтр.
//
// Фильтр мягкий: раздел, чей вход решается не одним модулем (мастерская общая на фирму,
// KEPgeo, импорт), не фильтруется — лучше кнопка, уводящая домой, чем спрятанная рабочая.

/** Разделы, которые читают одну локацию (и в виде «вся фирма» — только головную). */
export const ONE_LOCATION_SECTIONS = [
  "/tourenplanung",
  "/daily",
  "/scheduling",
  "/worktime",
  "/incidents",
  "/insurance",
  "/inspection",
  "/complaints",
  "/warenschaden",
  "/compliance-management",
  "/maintenance",
  "/kepgeo",
  "/import",
  "/fleet/usage",
  // «/cards» переведён на всю фирму 05.11: реестр, карточка, мастер и «Передачи карт» читают
  // все депо с правом «Топливо» и пишут в локацию карты (src/lib/cards/scope-server.ts).
] as const;

/**
 * Модули, ЛЮБОЙ из которых открывает раздел, — по гардам самих страниц (владелец и
 * `admin: edit` проходят везде). Нет записи — раздел не фильтруется.
 */
const SECTION_MODULES: Partial<Record<(typeof ONE_LOCATION_SECTIONS)[number], readonly string[]>> = {
  "/tourenplanung": ["scheduling"],
  // Хаб «Операции»: жалобы, план, люди, обходы — открывает любое из них.
  "/daily": ["claims", "scheduling", "hr", "inspection", "fleet"],
  // Календарь — scheduling; «Добавить отпуск» из карточки — hr/fleet.
  "/scheduling": ["scheduling", "hr", "fleet"],
  "/worktime": ["worktime"],
  "/incidents": ["incidents"],
  "/insurance": ["insurance"],
  "/inspection": ["inspection", "fleet"],
  "/complaints": ["claims"],
  "/warenschaden": ["claims"],
  "/compliance-management": ["compliance"],
};

/**
 * Экраны внутри раздела одной локации, которые уже читают всю фирму: строка «показывает
 * только головную» над ними соврала бы. Списки и статистика «ДТП и штрафы» — общие на
 * все локации с правом (решения владельца №259, №275, 30.11); новый штраф и карточка
 * по-прежнему в своей локации.
 */
const COMPANY_WIDE_PAGES = new Set([
  "/incidents",
  "/incidents/fines",
  "/incidents/fines/by-driver",
  "/incidents/accidents",
  "/incidents/accidents/by-driver",
]);

/** Раздел одной локации, к которому относится адрес, или null. */
export function oneLocationSection(pathname: string): string | null {
  if (COMPANY_WIDE_PAGES.has(pathname)) return null;
  return ONE_LOCATION_SECTIONS.find((p) => pathname === p || pathname.startsWith(`${p}/`)) ?? null;
}

export type DepotAccess = { is_owner: boolean; module_access: Record<string, unknown> | null } | null | undefined;

/**
 * Разделы, которые эта локация человеку НЕ откроет. `undefined` — права в ней не знаем
 * (платформенный аккаунт, нет строки членства): не прячем ничего.
 */
export function closedSections(access: DepotAccess): string[] | undefined {
  if (!access) return undefined;
  if (access.is_owner || access.module_access?.admin === "edit") return [];
  const has = (m: string) => {
    const level = access.module_access?.[m];
    return level === "view" || level === "edit";
  };
  return Object.entries(SECTION_MODULES)
    .filter(([, modules]) => !modules.some(has))
    .map(([section]) => section);
}
