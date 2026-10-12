// Кнопка дашборда (спек 2026-10-12-phone-dashboards, § 8): на телефоне — в шапке слева
// от колокольчика, на планшете с боковым меню — строкой над «Уведомлениями». Чистая
// функция без React и браузера: по адресу и правам трёх разделов отвечает, есть ли
// кнопка, куда она ведёт и нажата ли. Скрытие там, где дашборд уже стоит на странице
// (компьютер от xl), — забота самой кнопки (CSS), не этой функции.

export type DashSection = "employees" | "fleet" | "workshop";

/** Право на дашборд = право на раздел (решение 13 спека 05.10); мастерская — чистое право фирмы. */
export type DashRights = Record<DashSection, boolean>;

export type DashButtonState = {
  section: DashSection;
  /** Куда ведёт нажатие: закрытый дашборд — на него, открытый — в корень раздела. */
  href: string;
  /** Дашборд раздела сейчас открыт (`aria-pressed`). */
  pressed: boolean;
};

/** Параметр корня раздела: `/employees?dash=1`, `/fleet?dash=1` (страницы читают `sp.dash === "1"`). */
export const DASH_PARAM = "dash";

const SECTIONS: readonly { section: DashSection; root: string; open: string }[] = [
  { section: "employees", root: "/employees", open: `/employees?${DASH_PARAM}=1` },
  { section: "fleet", root: "/fleet", open: `/fleet?${DASH_PARAM}=1` },
  { section: "workshop", root: "/workshop", open: "/workshop/overview" },
];

// Страницы-формы под тремя разделами (§ 8.6): случайное нажатие теряло бы введённое.
const FORM_PATHS: readonly RegExp[] = [
  /^\/employees\/new$/,
  /^\/fleet\/(new|handover|replace)$/,
  /^\/fleet\/[^/]+\/(damage|odometer)$/,
];

// Формы, которые открываются параметром адреса на карточке или в списке: правка и «добавить»
// (сотрудник, машина, склад, закупки), перевод в другую локацию, увольнение, передача,
// новый ремонт и запись выполненной работы.
const FORM_PARAMS: readonly string[] = ["edit", "add", "move", "leave", "transfer", "repair", "new", "recorded"];

type Search = string | { get(name: string): string | null } | null | undefined;

function searchOf(search: Search): { get(name: string): string | null; has(name: string): boolean } {
  if (search == null) return new URLSearchParams();
  if (typeof search === "string") return new URLSearchParams(search);
  return { get: (n) => search.get(n), has: (n) => search.get(n) !== null };
}

export function dashButtonFor(pathname: string, search: Search, rights: DashRights): DashButtonState | null {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  const found = SECTIONS.find((s) => path === s.root || path.startsWith(`${s.root}/`));
  if (!found || !rights[found.section]) return null;
  if (FORM_PATHS.some((re) => re.test(path))) return null;

  const q = searchOf(search);
  if (path !== found.root) {
    if (FORM_PARAMS.some((p) => q.has(p))) return null;
    // `?status=1` на карточке машины — форма смены статуса; в корне раздела `status` — фильтр.
    if (found.section === "fleet" && q.has("status")) return null;
  }

  const pressed =
    found.section === "workshop" ? path === found.open : path === found.root && q.get(DASH_PARAM) === "1";
  return { section: found.section, href: pressed ? found.root : found.open, pressed };
}
