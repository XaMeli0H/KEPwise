# KEPwise на ПК — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** с ширины окна 1024 px KEPwise раскладывается по-компьютерному (меню слева, «Сотрудники»/«Автопарк» — список + карточка рядом, карточка в две колонки), а ниже 1024 px остаётся пиксель в пиксель прежним.

**Architecture:** только вёрстка, без миграций и без новых прав. Ширину решает CSS (`lg:` = 1024 px, container queries для карточки). Колонка списка — параллельный маршрут `@list` в layout раздела; её строки — те же серверные карточки, что на телефоне (общий загрузчик под `cache()`), слот сам проверяет право и по подсказке устройства не грузит ничего на телефоне.

**Tech Stack:** Next 16.3 App Router (параллельные маршруты, `default.tsx` обязателен), React 19.2, Tailwind 4 (container queries встроены), Vitest + Testing Library (jsdom), Playwright для визуальной проверки.

**Spec:** `docs/superpowers/specs/2026-10-03-desktop-layout-design.md` — читать целиком до начала, особенно «Решения по прогулке 03.10».

## Global Constraints

- Ниже 1024 px — **никаких видимых изменений**: каждая новая разметка либо `hidden lg:…`, либо `lg:`-модификатор; телефонные классы не трогаем.
- **Весь функционал и вся информация остаются** на ПК: каждая кнопка, меню, фильтр, поле, бейдж, предупреждение, строка (спек, «Весь функционал остаётся»).
- Ширину решает CSS, не JS: никакого `useMediaQuery` для выбора разметки. JS-проверка ширины (`matchMedia("(min-width:1024px)")`) допустима только для побочных действий (обновление колонки).
- Тема — как на телефоне: стандарт «тёмная + чёрное стекло»; новые поверхности получают стекло через `globals.css` во всех трёх стилях (`classic`, `liquid`, `liquid_black`) и светлой теме.
- Чат и ассистент — плавающие кнопки справа снизу окна, в меню не переносятся.
- Layout раздела никогда не делает `redirect`; служебный ключ (`createAdminClient`, подпись фото) — только после собственной проверки права в слоте.
- Новый ключ i18n — только `npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`, термины по `docs/i18n-glossary.md`.
- Комментарии в коде — по-русски, в тоне соседнего кода; коммит — автор `XaMeli0H <dizertot@gmail.com>`, последняя строка `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Работа в ветке `feat/desktop-layout`; на `main` не пушим без команды владельца.

## Review Focus

1. **Окно 1024–1279 px (iPad 1180) и 1280/1366 (ноутбук):** на 1024–1279 меню 336 + карточка по центру, без колонки; на 1280/1366 меню + колонка 420 + карточка влезают без горизонтальной прокрутки, карточка в одну колонку (две — только от 40rem панели, т.е. от ~1700 px окна). Тест: визуальная проверка в Task 9 на 1024, 1280, 1440.
2. **Человек без права на список, но с правом на подстраницу** (механик на `/fleet/<id>`, право ДТП на `/fleet/<id>/damage`, диспетчер на `/fleet/usage`): колонки нет, данных списка нет в HTML. Тест: Task 4/5 — юнит на `listRightFor` + проверка HTML в Task 9.
3. **Узкое окно браузера на ПК (< 1024)** и **телефон с десктопным UA**: мобильная раскладка, ничего не съехало. Тест: Task 9, ширина 900 px на ПК-UA и 390 px на мобильном UA.
4. **Устаревание колонки:** правка в карточке (переименование, архив, машина, тур, перевод) видна в колонке без F5. Тест: Task 9, сценарии «без F5».
5. **Плавающие кнопки** не закрывают последнюю кнопку правой панели и не сталкиваются с кнопками шторки KEPgeo. Тест: Task 3 визуально + Task 9.

---

### Task 1: Правила раскладки — чистый модуль

**Files:**
- Create: `src/lib/layout/desktop.ts`
- Create: `src/lib/layout/desktop.test.ts`
- Modify: `src/components/layout/app-shell.tsx:24-40,110` (ROOT_PATHS и `canGoBack` переезжают сюда)

**Interfaces:**
- Produces:
  - `export const DESKTOP_MIN_WIDTH = 1024`
  - `export const DESKTOP_QUERY = "(min-width: 1024px)"`
  - `export const ROOT_PATHS: ReadonlySet<string>` — тот же набор, что сейчас в `app-shell.tsx`
  - `export function canGoBackFrom(pathname: string, canWorkshop: boolean): boolean` — ровно нынешнее правило строки 110
  - `export type SplitSection = "employees" | "fleet"`
  - `export function splitSectionOf(pathname: string): SplitSection | null` — `/employees` и всё под ним → `"employees"`; `/fleet` и всё под ним, **кроме** `/fleet/usage…` → `"fleet"`; остальное (в т.ч. `/fleetx`, `/employees-foo`) → `null`
  - `export function isMobileDevice(h: { chUaMobile: string | null; userAgent: string | null }): boolean` — `?1` → true; `?0` → false; иначе по UA: `/Android.+Mobile|iPhone|iPod|Windows Phone|Mobi/i` → true; iPad (`iPad` или `Macintosh` без `Mobile`) → false; нет данных → false (ошибаемся в сторону ПК: колонка всё равно скрыта CSS)

- [ ] **Step 1: Write the failing tests** — `desktop.test.ts`:
  - `canGoBackFrom("/employees", true) === false`, `("/employees/abc", true) === true`, `("/workshop", false) === true`, `("/workshop", true) === false`
  - `splitSectionOf("/employees") === "employees"`, `("/employees/new")`, `("/employees/x/y")` → `"employees"`; `("/fleet/usage") === null`, `("/fleet/usage/2026") === null`, `("/fleet/abc/damage") === "fleet"`, `("/fleetx") === null`, `("/tools") === null`
  - `isMobileDevice({chUaMobile:"?1",userAgent:null}) === true`; `{chUaMobile:"?0", userAgent:<iPhone UA>} === false`; iPhone UA без CH → true; Android Chrome Mobile UA → true; Android tablet UA (без `Mobile`) → false; iPad Safari desktop-UA (`Macintosh`) → false; `{null,null}` → false
- [ ] **Step 2:** `npx vitest run src/lib/layout/desktop.test.ts` → FAIL (модуля нет)
- [ ] **Step 3:** реализовать модуль; в `app-shell.tsx` удалить локальный `ROOT_PATHS`, импортировать и использовать `canGoBackFrom(pathname, canWorkshop)`
- [ ] **Step 4:** `npx vitest run src/lib/layout` → PASS; `npm run lint` → чисто
- [ ] **Step 5: Commit** `feat(layout): правила ПК-раскладки отдельным модулем`

---

### Task 2: Оболочка на ПК — меню слева, область контента, «назад»

**Files:**
- Create: `src/components/layout/desktop-sidebar.tsx`
- Create: `src/components/layout/desktop-back-bar.tsx`
- Create: `src/components/layout/desktop-sidebar.test.tsx`
- Modify: `src/components/layout/app-shell.tsx` (корень, шапка, `main`, обе `<nav>`)
- Modify: `src/app/globals.css` (стекло `.app-sidebar`, тонкая полоса `.desk-scroll`)

**Interfaces:**
- Consumes: `canGoBackFrom`, `splitSectionOf` (Task 1)
- Produces:
  - `DesktopSidebar(props: { modules: { href: string; label: string; icon: AppIconName; active: boolean }[]; tools: { label: string; active: boolean; badge: number } | null; companyButton: React.ReactNode; bell: React.ReactNode })` — `<aside className="app-sidebar hidden lg:flex …">`; `tools: null` в режиме кабинета (там `modules` = вкладки кабинета)
  - `DesktopBackBar({ show }: { show: boolean })` — `hidden lg:flex`, кнопка «назад» (`router.back()`, `aria-label={t("back")}`), та же иконка, что в шапке; `show=false` → `null`
  - CSS-класс `.desk-scroll` (тонкая видимая полоса: `scrollbar-width: thin`) — его используют Task 4/5

Раскладка (все новые классы — только `lg:`):
- корень: `app-root mx-auto flex h-dvh w-full max-w-lg flex-col …` → добавить `lg:max-w-none lg:flex-row`; всё нынешнее содержимое (шапка, `PlaceSheet`, баннер платформы, `main`, нижние `nav`) обернуть в `<div className="flex min-h-0 min-w-0 flex-1 flex-col">` — на телефоне это единственный ребёнок колонки, вид не меняется (проверить, что ни одно правило `globals.css` не целится в `.app-root > header` / `.app-root > nav`: сейчас нет)
- `DesktopSidebar` — первым ребёнком корня; массив пунктов собирается из того же `modules` и тех же `match`, что у нижних вкладок (одно место правды; в кабинете — `cabinetTabs`); `companyButton` — та же кнопка фирмы/локации, что открывает `PlaceSheet` (`setPlaceOpen(true)`), при `canSwitchPlace=false` — просто текст; `bell` — тот же проп
- шапка `<header className="app-header …">` и обе `<nav className="app-nav …">` → добавить `lg:hidden`
- `main`: для разделов с колонкой (`splitSectionOf(pathname) !== null`) на `lg` — `lg:flex lg:flex-col lg:overflow-hidden lg:px-0 lg:pt-0 lg:pb-0`; обёртка вкладки `tab-enter` — `lg:flex lg:min-h-0 lg:flex-1 lg:flex-col`; плашки из `(app)/layout.tsx` остаются над разделом (отступ `lg:px-6 lg:pt-4` им даёт обёртка в Task 4 — здесь не трогать)
- прочие страницы (не split, не `fillMain`): содержимое `tab-enter` на `lg` — `lg:mx-auto lg:w-full lg:max-w-3xl`, `main` — `lg:px-8 lg:pt-6 lg:pb-28` (запас под плавающие кнопки)
- `DesktopBackBar show={canGoBack && !splitSection && !fullBleed}` — первой строкой внутри `tab-enter` у не-split страниц (для split его ставит Task 4 над правой панелью)
- свайп «назад» и всё остальное — без изменений

- [ ] **Step 1: Write the failing test** — `desktop-sidebar.test.tsx`: рендер `DesktopSidebar` с 3 модулями (второй `active`) и `tools: { badge: 2 }` → три ссылки с теми же `href`, у активной `aria-current="page"`, бейдж «2» на «Инструментах»; `tools: null` → ссылки на `/tools` нет; корень имеет классы `hidden` и `lg:flex`
- [ ] **Step 2:** `npx vitest run src/components/layout/desktop-sidebar.test.tsx` → FAIL
- [ ] **Step 3:** реализовать `DesktopSidebar`, `DesktopBackBar`, правки `app-shell.tsx` и `globals.css` (`.app-sidebar` получает то же стекло, что `.app-header` в `[data-style^="liquid"]` и `liquid_black`, без margin-«пилюли»; в `classic` — `bg-card border-r`)
- [ ] **Step 4:** `npx vitest run src/components/layout` → PASS; `npm run lint`; `npm run build` → успешно
- [ ] **Step 5: Визуальная проверка** (скилл `local-stack`, прод-сборка): под рабочим сотрудником открыть `/tools`, `/cards`, `/settings`, `/kepgeo`, `/chat` на 390×844 и на 1440×900. На 390 — скриншот совпадает с `main` до правок (снять «до» перед Step 3). На 1440 — меню слева, контент по центру `max-w-3xl`, KEPgeo и чат во всю область, «назад» есть на `/tools/…`-подстраницах. Проверить три стиля и светлую тему на 1440.
- [ ] **Step 6: Commit** `feat(layout): меню слева и область контента на ПК`

---

### Task 3: Плавающие кнопки чата и ассистента — угол окна на ПК

**Files:**
- Modify: `src/components/chat/chat-launcher.tsx:105-120` (`fabClass`, обёртка, «лепестки»)
- Modify: `src/components/assistant/assistant-widget.tsx:268` (обёртка панели)

Значения:
- обёртка лаунчера: к `pointer-events-none fixed inset-x-0 bottom-0 z-40 mx-auto w-full max-w-lg` добавить `lg:inset-x-auto lg:right-0 lg:mx-0 lg:w-auto lg:max-w-none`
- `fabClass`: `bottom-24 right-4` + `lg:bottom-6 lg:right-6`; лепестки `bottom-40 right-4` + `lg:bottom-22 lg:right-6`
- панель ассистента: к обёртке добавить `lg:inset-x-auto lg:right-4 lg:mx-0 lg:w-[28rem] lg:max-w-none lg:pb-24` (при открытой клавиатуре `style` как сейчас)
- KEPgeo: на 1440 открыть `/kepgeo`, убедиться, что кнопка не перекрывает `app-sheet-float`; если перекрывает — на `pathname === "/kepgeo"` поднять кнопку над шторкой тем же отступом, что на телефоне (`lg:bottom-24`)

- [ ] **Step 1:** снять скриншоты «до» на 390×844: `/fleet` с закрытым и открытым лаунчером, открытый ассистент
- [ ] **Step 2:** внести классы
- [ ] **Step 3: Визуальная проверка:** 390×844 — пиксель в пиксель с «до»; 1440×900 — кнопка в правом нижнем углу окна, лепестки над ней, ассистент открывается у правого края шириной 28rem, не уезжает за экран при 1024×700; `/kepgeo` — нет столкновения; `/chat` — кнопки нет (как сейчас)
- [ ] **Step 4:** `npm run test:run` → PASS (существующие тесты лаунчера)
- [ ] **Step 5: Commit** `feat(chat): кнопки чата и ассистента в углу окна на ПК`

---

### Task 4: «Сотрудники» — общий загрузчик строк и колонка `@list`

**Files:**
- Create: `src/lib/personnel/roster-view.tsx` (серверный, `import "server-only"`)
- Create: `src/lib/personnel/roster-view.test.ts` (чистые части)
- Modify: `src/app/(app)/employees/page.tsx` (берёт данные и карточки из `roster-view`)
- Create: `src/app/(app)/employees/layout.tsx`
- Create: `src/app/(app)/employees/@list/default.tsx`
- Create: `src/app/(app)/employees/not-found.tsx`
- Create: `src/components/layout/split-view.tsx` (общий с Task 5)
- Create: `src/components/layout/desktop-refresh.tsx`
- Modify: `src/components/personnel/employee-search-list.tsx` (подсветка выбранного, клиентские фильтры)

**Interfaces:**
- Consumes: `isMobileDevice` (Task 1); `DesktopBackBar`, `.desk-scroll` (Task 2)
- Produces:
  - `loadEmployeeRoster = cache(async (session: SessionContext) => EmployeeRoster)` где `EmployeeRoster = { cards: EmployeeCard[]; archivedCards: EmployeeCard[]; summary: { n: number; key: string; cls: string; status: "available" | "vacation" | "sick" }[]; docList: …; obList: …; bulk?: …; celebratingAny: boolean; orgToday: string }` — вынесено **без изменения логики** из нынешнего `page.tsx` (запросы одной волной, порядок `orderRoster`, `card(e)` с теми же классами и бейджами). `EmployeeCard` расширяется: `{ key; haystack; node; tags: ("available" | "vacation" | "sick")[] }`
  - `employeesListRight(session): boolean` — `isAdmin || hasModuleAccess(hr) || hasModuleAccess(fleet)` (то же, что гард `/employees`)
  - `EmployeeSearchList` получает необязательные `activeBase?: string` (например `"/employees/"`: строка с `key` из текущего `usePathname()` после `activeBase` получает `aria-current="page"` и `rounded-2xl ring-2 ring-accent` на обёртке) и `filters?: { status: string; label: string; n: number }[]` + `syncParam?: string` (на корне раздела берёт начальный фильтр из `useSearchParams().get(syncParam)` и следует за ним при изменении). Без этих пропсов поведение и разметка — прежние
  - `SplitView({ list, children }: { list: React.ReactNode; children: React.ReactNode })` — клиентский: `<div className="xl:flex xl:min-h-0 xl:flex-1 xl:-mx-6">` + `{list && <aside className="desk-scroll hidden xl:flex xl:w-[420px] shrink-0 flex-col overflow-y-auto border-r border-border px-3 py-4">}` + правая панель `<div className="@container min-w-0 flex-1 xl:overflow-y-auto desk-scroll xl:px-6 xl:pt-4 xl:pb-28">` с `<DesktopBackBar show={canGoBackFrom(pathname, true)} />` и `<DesktopRefresh />` внутри
  - `SPLIT_MIN_WIDTH = 1280`, `SPLIT_QUERY = "(min-width: 1280px)"` — добавить в `src/lib/layout/desktop.ts` (с тестом на значение)
  - `DesktopRefresh()` — только при `matchMedia(SPLIT_QUERY).matches`: `router.refresh()` на `visibilitychange → visible` (не чаще раза в 60 с) и по интервалу 10 мин; на телефоне ничего не делает

Поведение:
- `employees/layout.tsx`: `({ children, list }) => <SplitView list={list}>{children}</SplitView>`; без `redirect`, без запросов
- `@list/default.tsx`: `getSessionContext()` → нет организации или `!employeesListRight(session)` → `null`; `isMobileDevice({ chUaMobile: headers().get("sec-ch-ua-mobile"), userAgent: headers().get("user-agent") })` → `null`; иначе `loadEmployeeRoster(session)` и разметка колонки: шапка (заголовок «Сотрудники» + счётчик, «+ Добавить» при `canEdit`, тот же `SectionMenu` с PDF списка), `EmployeeSearchList` с `activeBase="/employees/"`, `filters` из `summary` (у платформенного админа без «Больничного» — как в `summary`), `syncParam="status"`, `bulk` как у страницы; внизу свёрнутый `<details>` «Показать архив (N)» с `archivedCards` (ключ `showArchived` уже есть)
- `page.tsx` на `xl`: заголовок с кнопками, `EmployeeSearchList` и архивный `<details>` получают `xl:hidden` **только если колонка есть** — проверять тем же `employeesListRight` (без права колонки нет, а страница этого раздела всё равно уводит такого человека); обзор (счётчики-ссылки `?status=`, «Внимание», конфетти) остаётся видимым на `xl`; при `active.length === 0` на `xl` — один призыв с кнопками «Добавить» и «Импорт» (`/import`, ключи уже есть; проверить через `i18n`-поиск)
- `not-found.tsx`: тот же текст, что у корневого `src/app/not-found.tsx`, ссылкой на `/employees`
- смена фирмы/локации: колонка получает `key={session.organization.id}` на корневом элементе — пересоздаётся
- `cache()` гарантирует один набор запросов на `/employees`, когда и страница, и слот зовут загрузчик

- [ ] **Step 1: Write the failing tests** — `roster-view.test.ts` (чистые функции, вынесенные из страницы): `rosterTags(id, onSick, onVacation)` → `["sick"]` / `["vacation"]` / `["available"]`; `employeesListRight` → true для admin, hr-only, fleet-only; false для scheduling-only и fuel-only; и `employee-search-list.test.tsx`: с `filters` и выбранным `"vacation"` показывает только карточки с этим тегом; с `activeBase="/employees/"` и мок `usePathname()="/employees/b"` у строки `b` есть `aria-current="page"`; без новых пропсов — разметка совпадает со снимком нынешней (снимок снять до правки)
- [ ] **Step 2:** `npx vitest run src/lib/personnel/roster-view.test.ts src/components/personnel` → FAIL
- [ ] **Step 3:** вынести загрузчик и `card()` в `roster-view.tsx`, переключить `page.tsx`; запустить `npm run test:run` — всё прежнее зелёное
- [ ] **Step 4:** расширить `EmployeeSearchList`, создать `SplitView`, `DesktopRefresh`, `layout.tsx`, `@list/default.tsx`, `not-found.tsx`, классы `xl:hidden`/призыв в `page.tsx`
- [ ] **Step 5:** `npm run test:run` → PASS; `npm run lint`; `npm run build` → успешно (Next 16 падает без `default.tsx` у слота — значит, слот на месте); `npm run qa:map` — карта не потеряла маршрутов
- [ ] **Step 6: Визуальная проверка** под рабочим сотрудником с правом hr, прод-сборка: 390×844 `/employees`, `/employees/<id>`, `/employees/new` — совпадают со скриншотами «до»; 1440×900 — колонка слева, выбранная строка подсвечена, клик по другой строке меняет только правую панель (поиск «Pop» и прокрутка колонки сохраняются), счётчик «В отпуске» на обзоре фильтрует колонку, архив раскрывается; под правом `fuel`-only `/employees/<id>` уводит как раньше и колонки нет; `/employees/<несуществующий>` — ответ справа от колонки
- [ ] **Step 7: Commit** `feat(employees): список и карточка рядом на ПК`

---

### Task 5: «Автопарк» — общий загрузчик строк и колонка `@list`

**Files:**
- Create: `src/lib/fleet/fleet-view.tsx` (серверный)
- Create: `src/lib/fleet/fleet-view.test.ts`
- Modify: `src/app/(app)/fleet/page.tsx`
- Create: `src/app/(app)/fleet/layout.tsx`, `src/app/(app)/fleet/@list/default.tsx`, `src/app/(app)/fleet/not-found.tsx`
- Modify: `src/components/fleet/fleet-search-list.tsx` (те же `activeBase`, `filters`, `syncParam`, что в Task 4)

**Interfaces:**
- Consumes: `SplitView`, `DesktopRefresh` (Task 4); `isMobileDevice`, `splitSectionOf` (Task 1)
- Produces:
  - `loadFleetRoster = cache(async (session: SessionContext) => FleetRoster)` — вынесено без изменения логики из `fleet/page.tsx`: `cards: FleetCard[]` (тот же `VehicleCard`, `haystack`), `archived` строки, `stageCounts`, `electricCount`, `bulk`. `FleetCard` расширяется `tags: string[]` = `[stageOf(v)]` + `"electric"` для электро
  - `fleetListRight(session): boolean` — `hasModuleAccess(session, "fleet")` (как гард `/fleet`)

Поведение — как Task 4, отличия:
- фильтры колонки: пять стадий + «Электро»; «Электро» сочетается со стадией (тот же смысл, что `buildHref`); `syncParam` читает `stage` и `fuel`
- `SplitView` в `fleet/layout.tsx` не показывает колонку на `/fleet/usage` (`splitSectionOf(pathname) === null` → `list` не рендерить; там же `main` прокручивается как обычная страница — согласовано с Task 2)
- шапка колонки: `SectionMenu` (`/fleet/usage`, PDF списка), при `canEdit` — `HandoverMenu` и «＋ Добавить»; внизу «Архив (N)» — строки-ссылки на списанные машины; кнопки «Вернуть в парк»/«Удалить» остаются в архивном блоке страницы `/fleet` справа (на `xl` архивный блок страницы **не** скрывается)
- механик/ДТП/диспетчер без `fleet` на `/fleet/<id>…` — `fleetListRight` false → колонки нет, карточка во всю ширину

- [ ] **Step 1: Write the failing tests** — `fleet-view.test.ts`: `fleetTags(stage, fuelType)` → `["working"]`, `["service","electric"]`; `fleetListRight` → true при `fleet`, false при `maintenance`-only, `incidents`-only, `scheduling`-only; `fleet-search-list.test.tsx`: фильтр «Электро» + стадия «service» оставляет только карточки с обоими тегами
- [ ] **Step 2:** запустить → FAIL
- [ ] **Step 3:** вынести загрузчик, переключить `page.tsx`, `npm run test:run` → прежнее зелёное
- [ ] **Step 4:** слот, layout, not-found, расширение `FleetSearchList`, `xl:hidden` у шапки и списка страницы
- [ ] **Step 5:** `npm run test:run`, `npm run lint`, `npm run build`, `npm run qa:map` → успешно
- [ ] **Step 6: Визуальная проверка** как в Task 4, плюс: `/fleet/<id>/damage`, `/history`, `/odometer`, `/fleet/new`, `/fleet/handover`, `/fleet/replace` — справа от колонки; `/fleet/usage` — во всю ширину без колонки; под механиком (maintenance-only) `/fleet/<id>` без колонки
- [ ] **Step 7: Commit** `feat(fleet): список и карточка рядом на ПК`

---

### Task 6: Карточки в две колонки с оглавлением

**Files:**
- Create: `src/components/layout/card-columns.tsx`
- Create: `src/components/layout/card-toc.tsx`
- Create: `src/components/layout/card-columns.test.tsx`
- Modify: `src/app/(app)/employees/[id]/page.tsx:465-800` (основной вид, не `FocusScreen`)
- Modify: `src/app/(app)/fleet/[id]/page.tsx` (основной вид вкладки «Машина» и «Ремонты»)

**Interfaces:**
- Produces:
  - `CardColumns({ head, left, right }: { head: React.ReactNode; left: React.ReactNode; right: React.ReactNode })` — `head` на всю ширину; ниже `<div className="space-y-4 @min-[40rem]:grid @min-[40rem]:grid-cols-2 @min-[40rem]:items-start @min-[40rem]:gap-4 @min-[40rem]:space-y-0">` с `<div className="space-y-4">{left}</div><div className="space-y-4">{right}</div>`. Стопкой (узкая панель и телефон) порядок = `head, left, right` = нынешний порядок страницы. Если нынешние отступы блоков — `mb-4`, а не `space-y-4`, на телефоне вертикальный ритм должен остаться прежним (сверить скриншотом)
  - `CardToc({ items }: { items: { id: string; label: string }[] })` — `hidden lg:flex`, ряд якорей `<a href="#id">`; активный пункт — по `IntersectionObserver` внутри ближайшего прокручиваемого предка; прокрутка к блоку — плавная, внутри правой панели
- Раскладка сотрудника: `head` = строка действий + `vacationYearChanged` + профиль (строки 467–521); `left` = Personalfragebogen, перевод, машина, туры, онбординг, инструктажи, доступ; `right` = история, документы, больничные, уведомления об архиве, экспорт/увольнение. Блокам — `id` (`emp-main`, `emp-docs`, `emp-absence`, `emp-briefings`, `emp-access`, `emp-history` и т. п.); подписи оглавления — существующие ключи заголовков этих блоков (новых ключей не заводить, если заголовок уже есть)
- Раскладка машины: `head` = действия, листы статуса/перевода, предупреждение огнетушителя, вкладки «Машина/Ремонты», шапка машины; остальные блоки — первая половина по порядку в `left`, вторая в `right` (порядок стопкой не меняется)

- [ ] **Step 1: Write the failing test** — `card-columns.test.tsx`: порядок текста в DOM = `head`, затем `left`, затем `right`; контейнер колонок имеет класс `@min-[40rem]:grid-cols-2`; `CardToc` с двумя пунктами рендерит две ссылки `#…` и корень с `hidden lg:flex`
- [ ] **Step 2:** запустить → FAIL
- [ ] **Step 3:** реализовать компоненты; разложить обе страницы; убедиться, что Tailwind 4 генерирует `@min-[40rem]:` (поиск класса в собранном CSS после `npm run build`); правая панель из Task 4 несёт `lg:@container` (ниже `lg` контейнера нет, и `@min-[40rem]:` там никогда не срабатывает — так и задумано)
- [ ] **Step 4:** `npm run test:run`, `npm run lint`, `npm run build` → успешно
- [ ] **Step 5: Визуальная проверка:** 390 — обе карточки совпадают со скриншотами «до» (в т.ч. режимы `?edit=1`, `add=doc`, вкладка «Ремонты»); 1920 (и 1728) — две колонки, оглавление ведёт к блокам внутри правой панели, нет пустых «хвостов» длиннее блока (спек «Плотность»); 1440, 1280 — одна колонка во всю ширину панели с оглавлением; 1024 — одна колонка по центру без горизонтальной прокрутки
- [ ] **Step 6: Commit** `feat(cards): карточки сотрудника и машины в две колонки на ПК`

---

### Task 6b: Плитки ключевых цифр машины (ПК)

**Files:**
- Create: `src/components/fleet/vehicle-key-tiles.tsx`
- Create: `src/components/fleet/vehicle-key-tiles.test.tsx`
- Modify: `src/app/(app)/fleet/[id]/page.tsx` (основной вид, над блоками; данные — уже вычисленные там факты: `odometer`, `untilService`, ближайший истекающий документ машины)

**Interfaces:**
- Produces: `VehicleKeyTiles({ tiles }: { tiles: { label: string; value: string; sub?: string; tone?: "warning" | "danger" }[] })` — `hidden lg:grid grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] gap-3` (три плитки в ряд уже на 476 px панели; ряд «2 + пустота» недопустим — спек, «Плотность»); внутри плитки подпись (`text-xs text-muted-foreground truncate`), значение (`font-semibold tabular-nums whitespace-nowrap`, размер `clamp(1rem, 1.6vw, 1.375rem)`), подпись под ним. Значение **никогда не режется и не переносится**: при нехватке ширины плитки перестраиваются в 2+1 (auto-fit), проверка значения «1 000 000 km» на панели 476 px (1280) и 636 px (1440) — помещается.
- Данные: пробег (`current_odometer` + источник/время последней записи, если есть), «до ТО» (`km_until_service`, тон `warning` при ≤ 2000, как в фактах страницы), ближайший истекающий документ машины (тип + дата, тон по `documentStatus`). Нет данных → плитки нет (не «0 km»), ни одной → компонент не рендерится. Это те же факты, что в блоках ниже (на телефоне плиток нет — паритет информации держат блоки).
- [ ] **Step 1: Write the failing test** — рендер с тремя плитками: значения на месте, у значения классы `whitespace-nowrap` и `tabular-nums`; с пустым массивом → `null`; длинное значение «1 000 000 km» не получает перенос (`white-space: nowrap` в стиле)
- [ ] **Step 2:** запустить → FAIL
- [ ] **Step 3:** реализовать; вставить в `fleet/[id]/page.tsx` над `CardColumns` (внутри `head`)
- [ ] **Step 4:** `npm run test:run`, `npm run lint`, `npm run build`
- [ ] **Step 5: Визуальная проверка:** 390 — плиток нет, скриншот «до» совпадает; 1280 и 1440 — три плитки в ряд или 2+1, с подменённым пробегом 1 000 000 км (через сид/правку в карточке) значение целиком
- [ ] **Step 6: Commit** `feat(fleet): плитки пробега, ТО и ближайшего срока в карточке машины на ПК`

---

### Task 7: Печать, справочник ассистента, решения

**Files:**
- Modify: `src/app/globals.css` (`@media print`)
- Modify: `src/lib/assistant/app-guide.ts`
- Create: `docs/decisions/2026-10-03-desktop-unsaved-form.md`

- `@media print`: скрыть `.app-sidebar`, колонку `aside` из `SplitView`, лаунчер чата, `DesktopBackBar`; `.app-root` — `height:auto; overflow:visible`; правая панель и `main` — `overflow:visible`
- справочник: на компьютере (окно шире 1024) меню разделов слева; в «Сотрудниках» и «Автопарке» список слева, карточка справа, поиск и фильтр списка сохраняются при переходах; архив — «Показать архив» внизу списка; чат и ассистент — кнопка справа внизу, как на телефоне; функций, которых нет на телефоне, нет
- решение: несохранённая форма при клике по другой строке теряется без предупреждения — как на телефоне (паритет), пересмотр — по жалобе
- [ ] **Step 1:** внести правки
- [ ] **Step 2:** `npm run test:run` (сторож `app-guide.test.ts`) → PASS
- [ ] **Step 3:** проверить печать: Chrome «Печать» на `/employees/<id>` при 1440 — карточка целиком, без меню и колонки
- [ ] **Step 4: Commit** `docs(layout): печать, справочник ассистента и решение о формах на ПК`

---

### Task 8: Сторож паритета — `npm run qa:desktop`

**Files:**
- Create: `scripts/qa-desktop.mjs`
- Modify: `package.json` (`"qa:desktop": "node scripts/qa-desktop.mjs"`)
- Modify: `docs/QA.md` (строка о новом стороже)

Скрипт (Playwright, образец входа — `scripts/qa-timing.mjs`; `BASE` по умолчанию `http://localhost:3100`, `EMAIL` — рабочий сотрудник сида):
- маршруты: `/employees`, `/employees/<первый>`, `/employees/<IMP01>`, `/employees/new`, `/fleet`, `/fleet/<первая>`, `/fleet/<первая>/history`, `/fleet/usage`, `/tools`, `/cards`
- для каждого — два контекста: 390×844 с мобильным UA и 1440×900 с десктопным UA; дождаться `networkidle` и исчезновения скелета (`docs` про стримящиеся страницы: читать после догрузки)
- собрать из **правой панели / main** (без меню, колонки и шапки): множество видимых текстов (`innerText` по строкам, нормализованных) и множество управляющих элементов (`role` + доступное имя для `a, button, input, select, textarea, summary`)
- на `/employees` и `/fleet` множество ПК = обзор (правая панель) ∪ колонка; сравнить с телефоном
- вывести расхождения таблицей; код выхода 1 при любом расхождении; скриншоты в `qa/desktop/<route>-<width>.png` (каталог в `.gitignore`)
- [ ] **Step 1:** написать скрипт и запись в `package.json`
- [ ] **Step 2:** прогнать на ветке `main` (до изменений — через `git stash`/worktree) → 0 расхождений по определению (ПК там = телефон)
- [ ] **Step 3:** прогнать на ветке → 0 расхождений; каждое найденное — дефект в соответствующей задаче, чинить там
- [ ] **Step 4: Commit** `test(qa): сторож паритета телефона и ПК`

---

### Task 9: Полная проверка ветки

- [ ] **Step 1:** агент `integration-seams` по ветке (стыки: Task 2 ↔ Task 4 — прокрутка `main` и `SplitView`; Task 3 ↔ отступ правой панели; Task 4 ↔ Task 5 — общий `SplitView`, `@list`; Task 6 ↔ `@container`)
- [ ] **Step 2:** `npm run qa:desktop` → 0 расхождений на богатом сиде и после `db:reset` на голом `IMP01`
- [ ] **Step 3:** `npm run qa:timing` до (на `main`) и после: `/employees/<id>` и `/fleet/<id>` с мобильным UA — не хуже прежнего; с десктопным — рост объяснён одной волной загрузчика
- [ ] **Step 4:** сценарии «без F5» на 1440 (по спеку, решение 5): переименовать сотрудника, архивировать и вернуть, закрепить машину, добавить тур, внести отпуск и больничный, сменить фото, перевести в другую локацию (одиночно и массово), создать сотрудника и машину, списать и вернуть машину — колонка показывает изменение без перезагрузки
- [ ] **Step 5:** права (Review Focus 2): под `fuel`-only, `maintenance`-only, `incidents`-only, `scheduling`-only, `hr`-only, `fleet`-only, платформенный админ внутри фирмы — открыть `/employees/<id>` и `/fleet/<id>`; в HTML ответа нет имён/госномеров колонки там, где права нет (`curl` с куками или `page.content()`)
- [ ] **Step 6:** ширины 1024, 1280, 1366, 1440, 1920 и окно 900 px на ПК — без горизонтальной прокрутки, раскладка по правилам; три стиля + светлая тема на 1440; **плотность** (спек): ни на одном экране «Сотрудников»/«Автопарка» нет пустой области шире блока, пока ниже есть контент
- [ ] **Step 7:** полный `/qa` (сторожа + ревьюеры); находки — в соответствующие задачи
- [ ] **Step 8:** скилл `whats-new` — заметка «На компьютере KEPwise теперь во весь экран: меню слева, список и карточка рядом» во всех 6 локалях, запись в `CHANGELOG.md`; **не пушить** — релиз по команде владельца
