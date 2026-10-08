// Смена места работы из шапки (27.09): фирма И локация по названию компании.
//
// Раньше (13.09) локации переключались только в «Инструментах», а по названию
// в шапке (23.09) — только фирмы. Владелец попросил обе смены в одном месте:
// человек смотрит на шапку, чтобы понять, где он, и туда же тянется, чтобы уйти.
//
// Без I/O — чтобы правила «когда кнопка есть» и «куда вернуть после смены»
// проверялись тестом, а не глазами.

import { depotLabel, type DepotInfo } from "./active-org";

export type PlaceSwitchInput = {
  /** Платформенный без открытой компании — кабинет, шапки компании нет. */
  cabinetOnly: boolean;
  /** Платформенный в чужой фирме без членства. */
  observerMode: boolean;
  /** У наблюдателя живая сессия поддержки — локации этой фирмы ему доступны. */
  supportMode?: boolean;
  /** Название компании в шапке; нет — и нажимать не на что. */
  companyName: string | null;
  activeOrgId: string | null;
  companies: readonly unknown[];
  depots: readonly unknown[];
  /**
   * Метка «Все локации» доступна (`session.scope.eligible`, 07.10). Правило
   * одно — `resolveScope`: здесь его не повторяем, только кладём пункт туда,
   * где виден раздел локаций.
   */
  allEligible: boolean;
};

export type PlaceSwitchOptions = { companies: boolean; depots: boolean; all: boolean };

/**
 * Какие разделы показать в панели шапки. Каждый — только когда выбирать есть
 * из чего (больше одного): у большинства людей одна фирма и одна локация, и
 * лишняя кнопка в шапке им только мешает.
 *
 * Наблюдатель платформы без сессии поддержки локации здесь не меняет: в чужую
 * фирму он входит из кабинета, с причиной и журналом, а не по cookie из шапки.
 * С живой сессией поддержки — меняет, но только локации ЭТОЙ фирмы (сессия
 * переносится на целевую, `switchDepot`). Фирмы — как было до 27.09 (свои
 * членства): другую фирму клиента провайдер открывает только из кабинета.
 *
 * `all` (07.10) — пункт «Все локации»: только внутри видимого раздела локаций
 * и только когда метка человеку доступна (`allEligible`).
 */
export function placeSwitchOptions(i: PlaceSwitchInput): PlaceSwitchOptions {
  if (i.cabinetOnly || !i.companyName) return { companies: false, depots: false, all: false };
  const depots = (!i.observerMode || Boolean(i.supportMode)) && Boolean(i.activeOrgId) && i.depots.length > 1;
  return {
    companies: i.companies.length > 1,
    depots,
    // «Все локации» — первым пунктом раздела локаций. Провайдеру (и в сессии
    // поддержки) метки нет: общий вид — для своих членств, не для чужой фирмы.
    all: depots && i.allEligible && !i.observerMode,
  };
}

/**
 * Скрытая активная локация в общем виде «Все локации» (07.10) — для подписи
 * «По локации X» там, где счёт всё ещё по ней (колокольчик, `/reminders`,
 * ассистент). Не общий вид или локация не найдена — null, подписи нет.
 */
export function hiddenDepotLabel(
  allActive: boolean,
  depots: readonly Pick<DepotInfo, "id" | "name" | "isHead">[],
  activeOrgId: string | null | undefined,
  headLabel: string,
): string | null {
  if (!allActive || !activeOrgId) return null;
  const d = depots.find((x) => x.id === activeOrgId);
  return d ? depotLabel(d, headLabel) : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Куда вернуть человека после смены: на ТУ ЖЕ страницу, если она есть и в новом
 * месте. Список раздела (`/fleet`, `/daily/tours`) есть везде; карточка записи
 * (`/fleet/<id>`) — нет: запись принадлежит прежней локации, и в новой была бы
 * «не найдено». Такой путь — и всё непонятное — даёт null, и сервер ведёт на
 * домашнюю страницу по правам. Параметры запроса отбрасываем: в них тоже бывают
 * id (`?vehicle=…`).
 */
export function stayPathAfterSwitch(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return null;
  const path = raw.split(/[?#]/)[0];
  if (path.length > 200) return null;
  const segments = path.split("/").filter(Boolean);
  if (segments.length === 0) return null;
  for (const s of segments) {
    // Только статичные сегменты маршрутов: латиница, дефис. Всё с цифрами —
    // id, дата, номер — значит, страница про конкретную запись.
    if (UUID.test(s) || !/^[a-z-]+$/.test(s)) return null;
  }
  // Кабинет платформы и вход — не рабочие страницы фирмы. `/locations/*` —
  // служебные страницы «Все локации» (выбор и вход в депо): после смены места
  // человек застрял бы на них, а не вернулся к работе.
  if (["platform", "login", "auth", "locations"].includes(segments[0])) return null;
  return `/${segments.join("/")}`;
}
