// src/lib/fuel-audit/station-name.ts — короткое имя станции без вопроса человеку.
//
// До 05.10 предпросмотр выписки и счёта спрашивал «короткое имя» у каждой новой
// станции. Владелец: «лишний раз только проблемы» — поля никто не понимал, а
// переименовать станцию потом было негде. Теперь имя составляется само из того,
// что напечатано, и правится позже на экране «Договорные цены».
//
// Два вида исходного названия:
//   • выписка Excel: «Hoyer Automatenstation - Am Golfplatz, 14979 Großbeeren»
//     (марка - улица, индекс город) — разбирает `splitStation`;
//   • счёт PDF: «Berlin, Mecklenburgische Str. 76 (» — город, улица, и Hoyer
//     обрезает строку по ширине колонки, оставляя «(», «(A», «(AP)».
// Итог один: «улица», если город — домашний для фирмы, иначе «Город, улица».

/**
 * «Sprint Tankstelle (AP) - Chausseestr. 1, 15745 Wildau» → части. (AP) — партнёрская станция.
 * Здесь, а не в providers/hoyer.ts: тот тянет ExcelJS, а имя станции нужно и экранам.
 */
export function splitStation(raw: string): { name: string; address: string; postalCode: string; city: string; isPartner: boolean } {
  const isPartner = /\(AP\)/i.test(raw);
  const m = raw.match(/^(.*?)\s+-\s+(.*?),\s*(\d{5})\s+(.+)$/);
  if (!m) return { name: raw.trim(), address: "", postalCode: "", city: "", isPartner };
  return { name: m[1].trim(), address: m[2].trim(), postalCode: m[3], city: m[4].trim(), isPartner };
}

export const STATION_SHORT_MAX = 40;

/** Хвостовая скобка — целая «(AP)» или обрезанная «(», «(A»: смысла в имени она не несёт. */
const TAIL_PAREN = /\s*\([^()]*\)?\s*$/;
const clean = (s: string) => s.replace(/\s+/g, " ").replace(/\s+,/g, ",").trim();
const sameCity = (a: string, b: string) => a.trim().toLocaleLowerCase("de") === b.trim().toLocaleLowerCase("de");

/** Город и улица из названия станции; без города — только то, что есть. */
function cityAndStreet(raw: string): { city: string; street: string } {
  const statement = splitStation(raw);
  if (statement.city) return { city: statement.city, street: clean(statement.address) };
  const name = clean(raw.replace(TAIL_PAREN, ""));
  const comma = name.indexOf(",");
  if (comma < 0) return { city: "", street: name };
  return { city: clean(name.slice(0, comma)), street: clean(name.slice(comma + 1)) };
}

/**
 * Короткое имя станции. `homeCity` — город фирмы: его в имени не повторяем,
 * потому что в нём почти все станции, и «Berlin, …» у каждой — шум.
 */
export function autoShortName(raw: string, homeCity = ""): string {
  const { city, street } = cityAndStreet(raw);
  const name = !city ? street : !street ? city : homeCity && sameCity(city, homeCity) ? street : `${city}, ${street}`;
  return (name || clean(raw)).slice(0, STATION_SHORT_MAX).trim();
}

/**
 * Домашний город фирмы для имён — город, на который приходится БОЛЬШЕ ПОЛОВИНЫ станций
 * файла: у берлинской фирмы это Berlin. Файл важнее настроек: город площадки
 * (`site_city`) — адрес фирмы для Marktzugang, а заправляются машины там, где работают
 * (локальная проверка 05.10: фирма из Дортмунда с берлинскими станциями оставляла
 * «Berlin, …» в каждом имени). Большинства нет — город площадки; нет и его — пусто,
 * и город остаётся в каждом имени: лишнее слово безопаснее, чем потерянный город у
 * станции в другом месте.
 */
export function homeCityOf(raws: string[], siteCity: string | null | undefined): string {
  const counts = new Map<string, { city: string; n: number }>();
  for (const raw of raws) {
    const { city } = cityAndStreet(raw);
    if (!city) continue;
    const key = city.toLocaleLowerCase("de");
    const e = counts.get(key) ?? { city, n: 0 };
    e.n += 1;
    counts.set(key, e);
  }
  const best = [...counts.values()].sort((a, b) => b.n - a.n)[0];
  if (best && best.n * 2 > raws.length) return best.city;
  return siteCity?.trim() ?? "";
}

/** Имя станции на экране: заданное, иначе составленное (для станций до 05.10 без имени). */
export function stationLabel(station: { short_name: string; name_raw: string } | null | undefined): string {
  if (!station) return "";
  return station.short_name || autoShortName(station.name_raw);
}

/** Имена новых станций файла: домашний город — один на весь файл (см. `homeCityOf`). */
export function shortNamesFor(raws: string[], siteCity: string | null | undefined): Record<string, string> {
  const home = homeCityOf(raws, siteCity);
  return Object.fromEntries(raws.map((raw) => [raw, autoShortName(raw, home)]));
}
