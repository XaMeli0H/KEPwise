// Правила раскладки для ПК: чистые функции без React и браузера, чтобы их
// одинаково читали оболочка, разделённые экраны «список + карточка» и сервер.

export const DESKTOP_MIN_WIDTH = 1024;
export const DESKTOP_QUERY = "(min-width: 1024px)";

// Колонка списка рядом с карточкой («Сотрудники», «Автопарк») — с xl (1280):
// на 1024–1279 меню 336 + список 420 оставили бы карточке меньше телефона
// (решение владельца 03.10). Tailwind `xl:` и этот запрос должны совпадать.
export const SPLIT_MIN_WIDTH = 1280;
export const SPLIT_QUERY = "(min-width: 1280px)";

// Корневые экраны разделов: на них кнопка «назад» в шапке не нужна; на любых
// вложенных страницах (детали, формы) — показываем, чтобы можно было вернуться.
// /complaints, /scheduling, /inspection, /import, /reminders живут внутри
// хаба /tools (см. HubLink в app/(app)/tools/page.tsx) — они больше не
// корневые, иначе из них некуда вернуться кнопкой «назад» в хаб.
export const ROOT_PATHS: ReadonlySet<string> = new Set([
  "/kepgeo",
  "/fleet",
  "/fuel",
  "/cards",
  "/workshop",
  "/tools",
  "/employees",
  "/marktzugang",
  "/settings",
  "/settings/team",
  "/settings/responsibilities",
]);

// /workshop без права на мастерскую — не корень: человека туда не пускают,
// и «назад» должен вести из заглушки.
export function canGoBackFrom(pathname: string, canWorkshop: boolean): boolean {
  return !ROOT_PATHS.has(pathname) || (pathname === "/workshop" && !canWorkshop);
}

export type SplitSection = "employees" | "fleet";

function isUnder(pathname: string, base: string): boolean {
  return pathname === base || pathname.startsWith(`${base}/`);
}

// Страница, которой нужна вся ширина: ведомость использования машин по дням.
export function isWidePage(pathname: string): boolean {
  return isUnder(pathname, "/fleet/usage");
}

// Раздел, который на ПК делится на список слева и карточку справа.
export function splitSectionOf(pathname: string): SplitSection | null {
  if (isUnder(pathname, "/employees")) return "employees";
  if (isUnder(pathname, "/fleet") && !isWidePage(pathname)) return "fleet";
  return null;
}

// Телефон ли это. Client Hint точнее UA; нет данных — считаем ПК (ошибаемся
// в сторону ПК: колонка списка всё равно скрыта CSS на узком экране).
export function isMobileDevice(h: {
  chUaMobile: string | null;
  userAgent: string | null;
}): boolean {
  if (h.chUaMobile === "?1") return true;
  if (h.chUaMobile === "?0") return false;
  const ua = h.userAgent;
  if (!ua) return false;
  // iPad: либо «iPad», либо десктопный UA iPadOS («Macintosh» без «Mobile»).
  if (/iPad/i.test(ua) || (/Macintosh/i.test(ua) && !/Mobile/i.test(ua))) return false;
  return /Android.+Mobile|iPhone|iPod|Windows Phone|Mobi/i.test(ua);
}
