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
/**
 * Куда ведёт вход в «Топливо» (пункт меню, старые адреса /fuel и /cards, домашняя страница
 * роли «только топливо»): первая вкладка раздела — «Топливные карты» (решение владельца 13.10).
 */
export const FUEL_HOME = "/cards/registry";

export const ROOT_PATHS: ReadonlySet<string> = new Set([
  "/kepgeo",
  "/fleet",
  "/fuel",
  "/cards",
  // «Топливо» — четыре вкладки (спек 2026-10-11, § 4.1): /fuel и /cards теперь только
  // перенаправляют на «Аудит», а корень раздела — сами вкладки. Без них «назад» с
  // /fuel/audit поднимался на /fuel и возвращал человека на ту же страницу.
  "/fuel/audit",
  "/fuel/transactions",
  "/fuel/analytics",
  "/cards/registry",
  "/workshop",
  "/tools",
  "/employees",
  // /marktzugang — не корень: в него входят из хаба «Инструменты» (HubLink), пункта меню у
  // него нет. Корнем он оставался без стрелки «назад» на обзоре (владелец 16.10).
  // «Команда и права» и «Ответственные» — не корни: в них входят и из «Настроек», и из
  // «Инструментов», и «назад» возвращает туда, откуда пришли (без истории — в «Настройки»).
  "/settings",
  // Кабинет платформы — свой корень: «назад» с него никуда не ведёт (владелец 06.10).
  "/platform",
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

// Страницы, которым нужна вся ширина: ведомость использования машин по дням и
// таблица месяца «Рабочего времени» (сотрудники × дни). Страница сотрудника за
// месяц (/worktime/<id>) — обычной ширины: там список дней, а не сетка.
export function isWidePage(pathname: string): boolean {
  return isUnder(pathname, "/fleet/usage") || pathname === "/worktime" || pathname === "/worktime/";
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
  // iPad: либо «iPad», либо десктопный UA iPadOS — «Macintosh». В Safari он без «Mobile»,
  // а в приложении KEPwise (WKWebView) — с ним: «…Macintosh… Mobile/15E148 KEPwiseApp»
  // (замер в симуляторе 11.11). Телефон «Macintosh» не говорит никогда, поэтому слова
  // достаточно: иначе приложение на iPad получало от сервера страницу телефона — без
  // колонки списка и обзора справа, хотя раскладка на экране уже как на ПК.
  if (/iPad|Macintosh/i.test(ua)) return false;
  return /Android.+Mobile|iPhone|iPod|Windows Phone|Mobi/i.test(ua);
}

// Планшет: iPad (в Safari — «Macintosh» с мультитачем) и Android-планшет («Android» без
// «Mobile»). На нём раскладка ПК в ЛЮБОЙ ориентации (решение владельца 26.10): вертикальный
// iPad — 820–834 px, и по одной ширине он получал бы растянутый телефон. Чистая функция —
// для тестов; PAD_SCRIPT — та же проверка строкой для <script> в оболочке (ставит
// `data-pad` на <html> до первой отрисовки, вариант `lg:` в globals.css его читает).
export function isPadDevice(ua: string, maxTouchPoints = 0): boolean {
  if (/iPad/.test(ua)) return true;
  if (/Macintosh/.test(ua) && maxTouchPoints > 1) return true;
  return /Android/.test(ua) && !/Mobile/.test(ua);
}

export const PAD_ATTR = "data-pad";

// Планшет — это ещё и окно. Split View и Slide Over, а с iPadOS 26 любое окно, которое
// человек сжал (приложение для iPad, 11.11: Apple больше не даёт запретить изменение размера),
// бывают шириной с телефон. Раскладка ПК с меню 256 оставила бы там странице сотню пикселей,
// поэтому метка — только в окне от 740 px. Самый узкий планшет на весь экран — iPad mini,
// 744: он остаётся с раскладкой ПК (странице 488 px — столько же, сколько владелец счёл
// нижней границей 26.10, когда сужал меню до 256); уже — раскладка телефона.
export const PAD_MIN_WIDTH = 740;

/** Хватает ли окну ширины для раскладки ПК. Ширина неизвестна (0 на самом старте WKWebView) —
 *  считаем окно широким, как до 11.11; следующий замер поправит. */
export function padLayoutAt(width: number): boolean {
  return !width || width >= PAD_MIN_WIDTH;
}

// Первый кадр: строка для <script> в оболочке, до отрисовки. Дальше метку ведёт PadFlag
// (src/components/layout/pad-flag.tsx): следит за шириной окна и ставит её после входа —
// переход /login → приложение идёт без перезагрузки, и этот скрипт тогда не выполняется.
export const PAD_SCRIPT =
  '(function(){try{var u=navigator.userAgent,t=navigator.maxTouchPoints||0,' +
  'w=window.innerWidth||(window.screen&&window.screen.width)||0;' +
  'if((/iPad/.test(u)||(/Macintosh/.test(u)&&t>1)||(/Android/.test(u)&&!/Mobile/.test(u)))' +
  `&&(!w||w>=${PAD_MIN_WIDTH}))` +
  'document.documentElement.setAttribute("data-pad","");}catch(e){}})();';

/** «Назад» в разделах с колонкой ведёт на уровень выше, а не по истории браузера:
 *  `/employees/<id>` → `/employees`, `/fleet/<id>/damage` → `/fleet/<id>`,
 *  `/employees/new` → `/employees`. Корень раздела возвращает себя. */
export function parentPath(pathname: string): string {
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length <= 1) return "/" + parts.join("/");
  return "/" + parts.slice(0, -1).join("/");
}

// Промежуточные адреса, у которых нет своей страницы: «вверх» перешагивает их.
// `/locations` — только служебные страницы «Все локации» под ним (07.10).
const NO_PAGE: readonly RegExp[] = [/^\/i$/, /^\/kepgeo\/[^/]+$/, /^\/marktzugang\/(batches|lists)$/, /^\/locations$/];

// Адреса-перенаправления, с которых «вверх» попал бы не в свою вкладку. `/cards` ведёт на
// «Аудит» (первую вкладку «Топлива»), а человек пришёл из «Карт»: с истории карт или
// передачи «назад» без истории должен вернуть в реестр, а не в аудит (спек 2026-10-11, § 4.1).
const UP_INSTEAD: Readonly<Record<string, string>> = { "/cards": "/cards/registry" };

// Экраны, чья вкладка — не их родитель по адресу. Загрузка и откат файлов топлива лежат под
// /fuel/transactions, а открываются из «Аудита» и подсвечивают его вкладку (`tabOfPath`):
// «назад» без истории возвращает в «Аудит», а не в «Заправки» (спек 2026-10-11, § 4.1).
const UP_FROM: Readonly<Record<string, string>> = {
  "/fuel/transactions/import": "/fuel/audit",
  "/fuel/transactions/statements": "/fuel/audit",
};

/** Куда ведёт «назад», когда по истории идти некуда: страницу открыли ссылкой
 *  из письма, push-уведомления или QR-кода, и `router.back()` ничего бы не
 *  сделал. Тогда «назад» поднимается на уровень выше: `/incidents/accidents/<id>`
 *  → `/incidents/accidents`, раздел из хаба (`/inventory`, `/incidents`) →
 *  `/tools`. Своя ссылка «‹ Раздел» на странице раньше была этим выходом, но
 *  рядом со стрелкой оболочки читалась как вторая кнопка «назад» (владелец
 *  06.10) — теперь кнопка одна. `null` — подниматься некуда (корень раздела,
 *  кабинет платформы): остаётся история браузера. */
export function upwardPath(pathname: string): string | null {
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length === 0 || ROOT_PATHS.has(pathname)) return null;
  if (parts.length === 1) return pathname === "/platform" || pathname === "/tools" ? null : "/tools";
  if (pathname in UP_FROM) return UP_FROM[pathname];
  const up = parentPath(pathname);
  if (up in UP_INSTEAD) return UP_INSTEAD[up];
  return NO_PAGE.some((re) => re.test(up)) ? upwardPath(up) : up;
}
