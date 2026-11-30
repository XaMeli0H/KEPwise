// src/lib/auth/scope.ts — метка «Все локации» (07.10).
//
// Обычный режим — одна активная локация. Общий режим — только чтение сразу по
// всем депо человека в компании; включается кукой `kepwise-scope=all`. Кука —
// лишь просьба: её принимают, только если человек вправе так смотреть прямо
// сейчас (не наблюдатель, есть активная организация, депо больше одного и хотя
// бы в одном право на автопарк, кадры или отчёты). Иначе — обычный режим.
//
// Модуль в общем режиме открывается не всем депо разом, а тем, где у человека
// есть на него право (то же правило, что hasModuleAccess). Депо, выпавшие из
// отбора, называет scopeGaps — экран говорит о них, а не молчит.
//
// Без I/O: те же правила нужны сессии, прокси и тестам.

import { depotLabel } from "./active-org";
import type { ScopeAccess, SessionContext, SessionScope } from "@/types/database";
import type { DepotInfo } from "./active-org";
import { safeNextPath } from "./safe-next";

export const SCOPE_COOKIE = "kepwise-scope";

/**
 * Модули, ради которых общий режим вообще имеет смысл. «Отчёты» (08.10, I1):
 * численность по всей фирме теперь только здесь, и бухгалтер с одним правом
 * «Отчёты» без метки терял к ней путь. «Топливо» — см. HEAD_ENTRY_MODULES ниже.
 */
const ENTRY_MODULES = ["fleet", "hr", "reports"] as const;
/**
 * «Топливо» открывает вид фирмы только через «Hauptstandort» (головная с членством): в пункте
 * «Мои локации» по куке (`pick`) топливо и карты закрыты (`allScopePathAllowed`), и человек с
 * одним «Топливом» попадал бы с него прямо на «Выбери локацию» (проверка стыков 05.11).
 */
const HEAD_ENTRY_MODULES = [...ENTRY_MODULES, "fuel"] as const;

/** Право на модуль в одном депо — как hasModuleAccess: владелец, admin=edit, view|edit. */
function grants(a: ScopeAccess | undefined, module: string): boolean {
  if (!a) return false;
  if (a.is_owner || a.module_access?.admin === "edit") return true;
  const level = a.module_access?.[module];
  return level === "view" || level === "edit";
}

export function resolveScope(i: {
  cookie: string | null | undefined;
  depots: DepotInfo[];
  observerMode: boolean;
  activeOrgId: string | null;
  memberships: { organization_id: string; is_owner: boolean; module_access: Record<string, unknown> | null }[];
}): SessionScope {
  const orgIds = i.depots.map((d) => d.id);
  const ids = new Set(orgIds);
  const access: Record<string, ScopeAccess> = {};
  for (const m of i.memberships) {
    if (ids.has(m.organization_id)) {
      access[m.organization_id] = { is_owner: m.is_owner, module_access: m.module_access ?? null };
    }
  }
  const viaHeadPossible = i.depots.some((d) => d.isHead);
  const entry: readonly string[] = viaHeadPossible ? HEAD_ENTRY_MODULES : ENTRY_MODULES;
  const eligible =
    !i.observerMode &&
    Boolean(i.activeOrgId) &&
    orgIds.length > 1 &&
    orgIds.some((id) => entry.some((mod) => grants(access[id], mod)));
  if (!eligible) return { all: false, eligible };
  // «Hauptstandort» = вся фирма (решение владельца 12.10): у кого есть членство в головной,
  // тому общий вид включает она сама, без куки; отдельного пункта у него нет, кука — мусор
  // (isStaleScope её снимет). Без членства в головной — прежний пункт по куке (`pick`).
  const head = i.depots.find((d) => d.isHead);
  if (head) {
    if (head.id !== i.activeOrgId) return { all: false, eligible, pick: false };
    return { all: true, eligible: true, viaHead: true, pick: false, orgIds, access };
  }
  if (i.cookie !== "all") return { all: false, eligible, pick: true };
  return { all: true, eligible: true, viaHead: false, pick: true, orgIds, access };
}

/**
 * Протухшая метка (/qa 08.10, T2): кука «all» есть, а сессия общий вид не
 * приняла (локация осталась одна, сняли право). Кука живёт 400 дней и пережила
 * бы потерю доступа: вернули вторую локацию — и общий вид включился сам, без
 * выбора человека. Оболочка по этому флагу один раз тихо снимает куку.
 */
export function isStaleScope(cookie: string | null | undefined, scope: SessionScope): boolean {
  // У человека с членством в головной кука ничего не решает (вид включает сама головная),
  // а proxy по ней увёл бы разделы на «Выбери локацию» — снимаем и её.
  return cookie === "all" && (!scope.all || scope.viaHead === true);
}

/**
 * Организации, из которых экран модуля читает данные. Обычный режим — активная
 * организация; общий — депо метки, где у человека есть право на модуль. Чтения
 * сервисным ключом в общем режиме берут id ТОЛЬКО отсюда, не из запроса.
 */
export function scopeOrgIds(session: SessionContext, module: string): string[] {
  const scope = session.scope;
  // `?.`: тесты собирают частичные сессии без scope — это обычный режим, не TypeError.
  if (!scope?.all) return session.organization ? [session.organization.id] : [];
  return scope.orgIds.filter((id) => grants(scope.access[id], module));
}

/**
 * Право «изменять» модуль в одном депо общего вида — владелец, admin=edit или
 * уровень edit именно там. Нужен действиям «Hauptstandort», которые пишут в
 * чужое депо (KEPgeo: команда машине депо, 29.10): право головной тут не в счёт.
 * Обычный режим — false: там решает право активной организации.
 */
export function scopeGrantsEdit(session: Pick<SessionContext, "scope">, orgId: string, module: string): boolean {
  const scope = session.scope;
  if (!scope?.all) return false;
  const a = scope.access[orgId];
  if (!a) return false;
  return a.is_owner || a.module_access?.admin === "edit" || a.module_access?.[module] === "edit";
}

/** Депо метки, выпавшие из отбора по модулю (нет права) — чтобы экран о них сказал. */
export function scopeGaps(session: SessionContext, module: string): DepotInfo[] {
  const scope = session.scope;
  // `?.`: сессия без scope (частичная из тестов) — обычный режим.
  if (!scope?.all) return [];
  const kept = new Set(scopeOrgIds(session, module));
  const inScope = new Set(scope.orgIds);
  return session.depots.filter((d) => inScope.has(d.id) && !kept.has(d.id));
}

export function isAllScope(session: SessionContext): boolean {
  // `?.`: многие тесты строят частичные сессии без scope — это обычный режим, не TypeError.
  return session.scope?.all === true;
}

/**
 * Общий вид «только смотреть» — отдельный пункт по куке у человека без членства в головной.
 * Активная локация там скрыта, поэтому правка закрыта и разделы по одной локации ведут на
 * «Выбери локацию». В «Hauptstandort» (`viaHead`) этого нет: активная — головная, пишем в неё.
 */
export function isPickScope(session: Pick<SessionContext, "scope">): boolean {
  return session.scope?.all === true && session.scope.viaHead !== true;
}

/** Отдельный пункт общего вида человеку доступен (членства в головной нет, локаций больше одной). */
export function scopePickable(session: Pick<SessionContext, "scope">): boolean {
  return Boolean(session.scope?.eligible && session.scope.pick !== false);
}

// ── Проход в общем режиме (первый слой защиты, src/proxy.ts) ─────────────────
//
// Открыто только то, что в общем режиме умеет читать по всем депо или от депо
// не зависит. Всё остальное proxy уводит на «Выбери локацию». Списки — ровно
// списки: карточка записи (`/fleet/<id>`) и страницы по депо (`/fleet/usage`)
// принадлежат одной локации и открываются только из неё (`/locations/open`).

/** Точные пути: списки, хаб «Инструменты» без подстраниц, личные настройки. */
const ALL_SCOPE_EXACT = new Set([
  // Вход в приложение: сам решает, куда дальше (`homePath`).
  "/start",
  "/fleet",
  "/employees",
  "/inventory",
  "/reports",
  "/tools",
  "/settings",
  // «Мой профиль» — личные настройки, от локации не зависят (11.10: настройки разложены по разделам).
  "/settings/profile",
  "/chat",
  "/reminders",
  "/platform",
]);

/**
 * Ветки целиком: отчёты общего режима, служебные страницы, кабинет, чат и
 * «Инвентарь» целиком (`/inventory/*`, 08.10: реестр общий на фирму, права по
 * месту проверяет база) и QR-наклейка (`/i/<код>`, 08.10): скан сам решает, в какой локации
 * вещь, и ведёт туда через `/locations/open` — иначе proxy увёл бы скан на
 * «Выбери локацию» без вещи.
 */
const ALL_SCOPE_PREFIXES = ["/reports/", "/locations/", "/platform/", "/chat/", "/i/", "/inventory/"];

export function allScopePathAllowed(pathname: string): boolean {
  return ALL_SCOPE_EXACT.has(pathname) || ALL_SCOPE_PREFIXES.some((p) => pathname.startsWith(p));
}

/** Вход в депо из общего режима. Только обычной ссылкой `<a href>`, не `<Link>`: GET с побочным эффектом. */
export function locationsOpenHref(orgId: string, to: string): string {
  return `/locations/open?org=${encodeURIComponent(orgId)}&to=${encodeURIComponent(to)}`;
}

/** «Выбери локацию» для страницы, которая работает по одному депо. */
export function pickHref(next: string): string {
  return `/locations/pick?next=${encodeURIComponent(next)}`;
}

/**
 * Снять общий вид и вернуться на `next` в активной локации — для мест, где
 * действие компании (договор, запрос поддержки) в общем виде закрыто, а выбирать
 * нечего: локация уже стоит. Обычной ссылкой `<a href>` — GET снимает куку.
 */
export function pickResetHref(next: string): string {
  return `/locations/pick/reset?next=${encodeURIComponent(next)}`;
}

/**
 * Куда вести после служебной страницы: свой путь с query (через safeNextPath) —
 * но не служебные `/locations/*` сами: иначе `next`, указывающий на них же,
 * строил бы цепочку переходов (pick → open → pick…).
 */
export function scopeTarget(raw: unknown, fallback: string): string {
  const target = safeNextPath(raw, fallback);
  const path = target.split(/[?#]/)[0];
  if (path === "/locations" || path.startsWith("/locations/")) return fallback;
  return target;
}

/**
 * Решение `/locations/open`: депо — только из своих (`session.depots`),
 * наблюдатель платформы — никогда (в чужую фирму он входит из кабинета, с
 * причиной и журналом). `ok: false` — куки не меняем, маршрут уводит на выбор или домой.
 */
export function resolveLocationsOpen(i: {
  depotIds: readonly string[];
  observer: boolean;
  org: string | null | undefined;
  to: string | null | undefined;
  home: string;
}): { ok: false } | { ok: true; orgId: string; to: string } {
  if (i.observer || !i.org || !i.depotIds.includes(i.org)) return { ok: false };
  return { ok: true, orgId: i.org, to: scopeTarget(i.to, i.home) };
}

/**
 * Фильтры списков, которые переживают включение «Все локации» (/qa 08.10, U4):
 * человек вернулся «Назад» из карточки на `/fleet?loc=…&stage=…` в одной
 * локации и снова включил общий вид — чипы должны остаться. Только эти ключи:
 * прочий query (id записей, `edit`, `add`) общему виду не принадлежит.
 */
const LIST_FILTERS: Record<string, readonly string[]> = {
  "/fleet": ["stage", "fuel", "loc"],
  "/employees": ["status", "loc"],
};

function keepListFilters(path: string, query: string): string {
  const keys = LIST_FILTERS[path];
  if (!keys || !query) return path;
  const kept = new URLSearchParams();
  for (const [k, v] of new URLSearchParams(query)) {
    // Значения фильтров короткие (стадия, «electric», id депо); длинное — мусор.
    if (keys.includes(k) && v && v.length <= 64 && !kept.has(k)) kept.append(k, v);
  }
  const q = kept.toString();
  return q ? `${path}?${q}` : path;
}

/**
 * Куда после включения «Все локации»: на ту же страницу, если она открыта в
 * общем режиме (без query — в нём бывают id записей; у списков `/fleet` и
 * `/employees` остаются их фильтры, `LIST_FILTERS`), иначе в раздел по правам:
 * автопарк → кадры → «Отчёты» (у кого нет ни автопарка, ни кадров — бухгалтер с
 * одним правом «Отчёты», 08.10). `has` — право в активной локации: по нему же
 * пускают гарды этих страниц, значит, страница точно откроется.
 */
export function allScopeLanding(stayOn: unknown, has: (module: string) => boolean): string {
  const fallback = has("fleet") ? "/fleet" : !has("hr") && has("reports") ? "/reports" : "/employees";
  // Пустой запасной: чужой адрес и служебные `/locations/*` дают "" — и список по правам.
  const target = scopeTarget(stayOn, "");
  const path = target.split(/[?#]/)[0];
  if (!path || !allScopePathAllowed(path)) return fallback;
  return keepListFilters(path, target.slice(path.length).split("#")[0].replace(/^\?/, ""));
}

/**
 * Строка «← Все локации» на списке `/fleet` или `/employees` в ОДНОЙ локации
 * (/qa 08.10, U4). `?loc=` в адресе списка ставят только чипы общего вида:
 * значит, человек пришёл «Назад» из карточки, открытой из «Все локации», и
 * хочет туда вернуться — с теми же фильтрами. Только своё депо и только если
 * общий вид ему доступен.
 */
export function backToAllShown(session: Pick<SessionContext, "scope" | "depots">, loc: unknown): boolean {
  return (
    session.scope?.all === false &&
    session.scope.eligible &&
    // Вернуться есть куда: отдельный пункт или головная в списке локаций человека.
    (session.scope.pick !== false || session.depots.some((d) => d.isHead)) &&
    typeof loc === "string" &&
    session.depots.some((d) => d.id === loc)
  );
}

/**
 * Как называется общий вид у этого человека: головная локация («Hauptstandort» или её своё
 * название), а без членства в головной — отдельный пункт (`pickLabel`, «Meine Standorte»).
 */
export function companyViewLabel(session: Pick<SessionContext, "depots">, headLabel: string, pickLabel: string): string {
  const head = session.depots.find((d) => d.isHead);
  return head ? depotLabel(head, headLabel) : pickLabel;
}

/** Адрес списка с его query — для возврата в общий вид (сервер оставит только фильтры). */
export function listStayOn(path: "/fleet" | "/employees", params: Record<string, string | string[] | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (typeof v === "string") q.append(k, v);
  const s = q.toString();
  return s ? `${path}?${s}` : path;
}
