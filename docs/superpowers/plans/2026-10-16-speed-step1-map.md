# Скорость, шаг 1 — план работ

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** KEPgeo открывается мгновенно на мне, в стиле «как у почты», и не перестраивается при возврате; переходы между разделами без серверных ступеней.

**Architecture:** MapKit и токен готовятся заранее в оболочке `(app)`; у KEPgeo свои опции карты (приглушённая, без POI) и своя логика камеры; своя позиция — через нативный плагин в приложении и `navigator.geolocation` в браузере; живой маршрут отдаёт позиции, экран обновляет метки без `router.refresh()`; карта живёт в хосте оболочки между вкладками (механизм — по итогам спайка).

**Tech Stack:** Next.js App Router, Apple MapKit JS 5.x, Supabase, vitest, Playwright (`qa:mobile`), Capacitor 8 (`@capacitor/geolocation`).

**Spec:** `docs/superpowers/specs/2026-10-16-speed-step1-map-design.md` — обязателен к прочтению каждым исполнителем (§ 2–5 — поведение, § 4 — решения владельца).

## Global Constraints

- Рабочая копия `/Users/ruslan/Projects/kepwise-push`, ветка `feat/speed`. Конвенции — `AGENTS.md`.
- Без миграций.
- В `src/app/(app)/layout.tsx` — ни одного нового `await`; новое — в существующую волну `Promise.all` или клиентским компонентом.
- Стиль KEPgeo: `mapkit.Map.MapTypes.MutedStandard`, `mapkit.PointOfInterestFilter.filterExcludingAllCategories` — **только KEPgeo**; `baseMapOptions`/`applyTheme` (карта аварии) не менять.
- Камера входа: своя позиция → центр, span ≈ 5 км (`latitudeDelta ≈ 0.045`), автопарк поверх не вписывать; до позиции — заглушка «последний регион» (ключ по пользователю и организации, 24 ч, стирается при выходе), иначе весь автопарк; Берлин-заглушку убрать.
- Своя позиция не уходит на сервер и не хранится (кроме последнего региона в localStorage).
- Маршрут `/api/maps/token`: проверка входа прежняя (`getSessionContext()`, без права модуля).
- Предзагрузка MapKit/токена — только при `kepgeoOn` (право или админ + флаг платформы), после первого экрана и простоя; не при `navigator.connection.saveData`.
- Живая карта: освобождение — 15 мин без возврата, выход, несовпадение организации/области, 401/403, потеря контекста.
- i18n — только `npm run i18n:add`, 6 локалей, глоссарий.
- localStorage/sessionStorage — каждое обращение в try/catch.
- Коммиты — явным списком файлов, окончание `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; пуш — по `/ship`.

## Review Focus

1. **Карта аварии не изменилась** — токен без права KEPgeo, стандартная тема, POI на месте (Task 2, Task 3 — тест на `baseMapOptions` без изменений).
2. **Смена фирмы/локации в соседней вкладке** — живая карта не показывает чужие машины (Task 6, тест «ответ с другой организацией → карта освобождена»).
3. **Отказ в геоданных** — весь автопарк, без повторных вопросов (Task 4, тест на `denied`).
4. **Час открытой карты** — фото и статус не протухают без `router.refresh()` (Task 5, тест «фото истекают < 10 мин → refresh»).
5. **Человек без KEPgeo** — нет preconnect, нет загрузки MapKit (Task 2, тест на `kepgeoOn=false`).

---

### Task 1: Спайк — как держать карту живой между вкладками

**Files:** Create `docs/superpowers/specs/2026-10-16-speed-map-host-spike.md` (итог); временный код — не коммитить.

- [ ] **Step 1:** Локально (прод-сборка, `LOGIN=eval@kepwise.local:kepwise-demo`) сделать прототип хоста в `(app)/layout`, который показывает/прячет один `mapkit.Map` при уходе/возврате на `/kepgeo`; сравнить с переносом DOM-узла.
- [ ] **Step 2:** Проверить и записать цифрами: регион после `display:none`/возврата (восстанавливается ли, нужен ли `resize`), идут ли кадры (`requestAnimationFrame`/Performance) в скрытом виде, время возврата до карты, поведение при `webglcontextlost` (форс через `WEBGL_lose_context`), Safari и Chrome.
- [ ] **Step 3:** Итог-документ: выбранный механизм, интерфейс хоста (имена компонента/хука, как страница «забирает» карту и «отдаёт» её), список ловушек. Коммит документа.

### Task 2: Предзагрузка MapKit, кеш токена, preconnect

**Files:**
- Create: `src/lib/maps/mapkit-token-cache.ts`, `src/components/maps/mapkit-preload.tsx`, тесты рядом
- Modify: `src/lib/maps/mapkit-client.ts` (`fetchToken` → кеш; загрузка скрипта — общая функция), `src/app/(app)/layout.tsx` (preconnect + `<MapkitPreload enabled={canKepgeo} />`)

**Interfaces — Produces:**
- `getMapkitToken(): Promise<string>` — из памяти/sessionStorage `kw-mapkit-token` до `exp − 60 с`, иначе `fetch("/api/maps/token")`; 401/403 → бросает `MapkitAuthError` (без ретраев), прочие — ретраи как сейчас.
- `preloadMapkit(): Promise<void>` — скрипт + `mapkit.init` + `getMapkitToken()`; идемпотентна (то же обещание, что у `useMapkit`).
- `<MapkitPreload enabled: boolean />` — при `enabled` после простоя ~2 с (`requestIdleCallback` или таймер) и не при `saveData` зовёт `preloadMapkit()`; рендерит `<link rel="preconnect">` к `https://cdn.apple-mapkit.com` и `https://api.apple-mapkit.com` только при `enabled`.

- [ ] **Step 1: Тесты:** кеш — второй вызов в пределах срока не ходит в сеть; истёк (exp − 60 с) — ходит; 403 → `MapkitAuthError`, ровно один fetch; sessionStorage бросает → работает из памяти. `MapkitPreload`: `enabled=false` — ни preconnect, ни вызова; `saveData=true` — нет вызова; `enabled=true` — вызов после простоя (fake timers).
- [ ] **Step 2:** FAIL → реализовать → PASS; `npx tsc --noEmit`.
- [ ] **Step 3:** Commit `perf(maps): MapKit и токен заранее у людей с KEPgeo`.

### Task 3: KEPgeo «как у почты» — стиль, камера, «Весь автопарк»

**Files:**
- Create: `src/lib/maps/kepgeo-map.ts` (опции и чистая логика камеры), `src/lib/maps/last-region.ts`, тесты
- Modify: `src/components/kepgeo/live-map.tsx` (опции, камера, пометка готовности), `src/components/kepgeo/kepgeo-screen.tsx` (кнопка), `src/lib/actions/auth.ts` или клиент выхода — стирание региона, `src/lib/i18n/messages.ts`

**Interfaces — Produces:**
- `kepgeoMapOptions(dark: boolean): mapkit.MapConstructorOptions` — `baseMapOptions(dark)` + `mapType: MutedStandard` + `pointOfInterestFilter: filterExcludingAllCategories`.
- `ME_SPAN_DEG = 0.045`
- `entryCamera(input: { me: {lat;lon}|null; lastRegion: Region|null; fleet: Bounds|null }): { kind: "me" | "last" | "fleet" | "none"; region?: Region }` — `me` → регион вокруг себя span ME_SPAN_DEG; иначе `lastRegion` (заглушка); иначе `fleet`; иначе `none`.
- `readLastRegion(userId: string, orgId: string): Region | null` (null, если старше 24 ч), `writeLastRegion(userId, orgId, r: Region): void`, `clearLastRegions(): void` — ключ `kw-kepgeo-region:<userId>:<orgId>`.
- `data-kw-map-ready="1"` на контейнере карты после первой отрисовки меток (для замера Task 9).
- i18n `kepgeoFitAll` («Весь автопарк» / de «Gesamte Flotte» …).

- [ ] **Step 1: Тесты:** `entryCamera` — все четыре ветки, `me` побеждает `lastRegion`; `readLastRegion` — чужой userId/orgId → null, 25 ч → null, бросающий storage → null; `kepgeoMapOptions(true|false)` — MutedStandard и фильтр; `baseMapOptions(false)` — по-прежнему Standard и без фильтра POI.
- [ ] **Step 2:** FAIL → реализовать: live-map создаёт карту сразу с регионом `entryCamera` (без Берлина); пришла своя позиция (через `locateAt`/Task 4) → регион «me», без последующего fit автопарка; без позиции и без last — fit автопарка как сейчас (один раз). Регион пишется в `writeLastRegion` по `region-change-end` (троттлинг). Кнопка «Весь автопарк» рядом с «Обновить»/«Где я» — fit всех точек. Выход из аккаунта (`signOut` клиентской стороной / `/login` загрузка) — `clearLastRegions()`.
- [ ] **Step 3:** `npm run test:run` → PASS. Commit `feat(kepgeo): карта как у почты — приглушённая, без POI, открывается на мне`.

### Task 4: Своя позиция — плагин в приложении, браузер, вопрос при входе

**Files:**
- Create: `src/lib/maps/my-location.ts` (+ тест)
- Modify: `src/lib/native/bridge.ts` (+ `watchNative`), `src/components/kepgeo/live-map.tsx` (своя метка в приложении), `src/components/kepgeo/kepgeo-screen.tsx` (подписка при видимом экране), `src/components/ui/point-map.tsx` и/или `src/components/incidents/accident-place.tsx` (позиция через `getMyPosition`)

**Interfaces:**
- Consumes: Task 3 `entryCamera`, `locateAt`; bridge `hasNativePlugin`, `callNative`.
- Produces:
  - `watchNative(plugin: string, method: string, options: object, cb: (data: unknown, err?: unknown) => void): Promise<() => void>` — через `Capacitor.Plugins[plugin][method](options, cb)` (колбэк-метод), возвращает отписку (`clearWatch` с id).
  - `getMyPosition(): Promise<{lat:number;lon:number;accuracy:number} | null>` — приложение с плагином `Geolocation`: `checkPermissions` → `requestPermissions` при `prompt` → `getCurrentPosition`; браузер: Permissions API `prompt` и не спрашивали в этой вкладке (`sessionStorage kw-geo-asked`) → `navigator.geolocation.getCurrentPosition`; `denied` → null без вопроса.
  - `useMyLocation(active: boolean): {lat;lon;accuracy} | null` — следит, пока `active` (экран видим); в приложении — `watchNative("Geolocation","watchPosition",…)`, в браузере — `navigator.geolocation.watchPosition`.
  - В приложении (плагин есть) — своя метка «я» (синяя точка) аннотацией; в браузере — `showsUserLocation` как сейчас.

- [ ] **Step 1: Тесты** (подставные `navigator`, мост): плагин есть, `granted` → позиция без запроса; `prompt` → один `requestPermissions`; `denied` → null, ни одного запроса; браузер `prompt` второй раз в той же вкладке → без вопроса; плагина нет в приложении → браузерная ветка; `useMyLocation(false)` — подписки нет, переход в false — отписка.
- [ ] **Step 2:** FAIL → реализовать; KEPgeo при входе зовёт `getMyPosition()` и передаёт в камеру (Task 3); «Где я» использует тот же путь.
- [ ] **Step 3:** `npm run test:run` → PASS. Commit `feat(kepgeo): своя позиция сразу при входе`.

### Task 5: Живой маршрут и экран без лишних перерисовок; сервер страницы волной

**Files:**
- Modify: `src/app/api/kepgeo/live/route.ts`, `src/components/kepgeo/kepgeo-screen.tsx`, `src/app/(app)/kepgeo/page.tsx`, `src/lib/telematics/positions-query.ts` (если нужно разделить чтение позиций и подпись фото)
- Test: тест маршрута (рядом с существующими тестами kepgeo), тест чистой функции решения о refresh

**Interfaces — Produces:**
- Ответ `GET /api/kepgeo/live`: `{ stamp, syncedAt, orgId, scope, points: MapPoint[] (без подписанных ссылок, с путём фото), status: KepgeoStatus, compositionSig: string }`.
- `needsFullRefresh(prev: { compositionSig: string; photosExpireAt: number | null }, next: { compositionSig: string }, now: number): boolean` — сменился состав или до истечения ссылок фото < 10 мин.
- Метки: позиции из ответа + фото-ссылки из последнего рендера страницы.
- Часы раз в 5 с — отдельный маленький компонент подписи «обновлено …».
- Панели (`EventsPanel`, `HistoryPanel`, `JournalPanel`, `LocksPanel`, `ReportsPanel`, `VehicleSheet`, `ZonesPanel`) — `next/dynamic`.
- `page.tsx`: `kepgeoEnabledFor` — в той же волне, что остальные; `scopePositions` — без лишней ступени, если RPC и выборку можно вести параллельно.

- [ ] **Step 1: Тесты:** маршрут возвращает `orgId`/`scope`/`points`/`status`/`compositionSig`, без подписанных ссылок; 401 без сессии, 403 без права (как сейчас); `needsFullRefresh` — та же подпись и фото свежие → false; подпись другая → true; фото истекают через 9 мин → true.
- [ ] **Step 2:** FAIL → реализовать; опрос больше не зовёт `router.refresh()` при смене одних позиций.
- [ ] **Step 3:** Проверить вес ответа на сиде с 60+ машинами (`console.log` длины JSON, убрать); `npm run test:run` → PASS. Commit `perf(kepgeo): опрос обновляет метки, без перерисовки страницы`.

### Task 6: Живая карта между вкладками

**Files:** по документу спайка (Task 1); тест — рядом с хостом.

**Interfaces:**
- Consumes: Task 1 (механизм и интерфейс хоста), Task 3 (опции, камера), Task 5 (ответ с `orgId`/`scope`).
- Produces: хост карты в `(app)` оболочке; KEPgeo «забирает» карту на входе и «отдаёт» на выходе; правило освобождения.

- [ ] **Step 1: Тесты:** уход и возврат < 15 мин — тот же экземпляр карты (счётчик `new mapkit.Map` = 1); 15 мин без возврата → освобождена; ответ живого маршрута с другим `orgId` или `scope` → освобождена и пересоздана; 401/403 → освобождена + `router.refresh()`; в скрытом виде не идут опрос и часы; выход из аккаунта → освобождена; состояние шторки/выбранной машины не переносится.
- [ ] **Step 2:** FAIL → реализовать; на возврате — старые метки сразу, пометка «обновляется», затем один запрос живого маршрута.
- [ ] **Step 3:** Локально `qa:mobile` (Task 9) — возврат в KEPgeo ≤ 300 мс до карты. Commit `perf(kepgeo): карта живёт между вкладками`.

### Task 7: Оболочка 1.0 (3) — плагин геоданных и текст разрешения

**Files:** `mobile/package.json` (+ `@capacitor/geolocation` под Capacitor 8), `mobile/ios/App/App/Info.plist`, `mobile/ios/App/App/*.lproj/InfoPlist.strings` (6 локалей), `mobile/ios/App/App.xcodeproj/project.pbxproj` (`CURRENT_PROJECT_VERSION = 3`), `mobile/README.md`

- [ ] **Step 1:** Установить плагин, `npx cap sync ios` — без ошибок; JS-имя плагина записать в отчёт (ожидается `Geolocation`).
- [ ] **Step 2:** `NSLocationWhenInUseUsageDescription` (en) и 6 `InfoPlist.strings`: смысл «показать твоё местоположение на карте KEPgeo и записать место аварии»; de — «Mitteilungen» не путать, термины по глоссарию.
- [ ] **Step 3:** `xcodebuild … -sdk iphonesimulator … CODE_SIGNING_ALLOWED=NO build` → `BUILD SUCCEEDED`. Commit `feat(mobile): 1.0 (3) — геоданные через плагин`.

### Task 8: Переходы — скелетоны разделов, волны на сервере, вес холодного старта

**Files:** `src/app/(app)/<раздел>/loading.tsx` для разделов нижнего меню без своего; страницы с найденными ступенями; при необходимости `src/app/(app)/layout.tsx` (только перестройка волны, без новых `await`)

- [ ] **Step 1:** `npm run qa:timing` локально против прод-сборки (сид, `eval@kepwise.local`) — таблица TTFB по разделам нижнего меню и оболочке; найти ступени (последовательные `await` с независимыми запросами).
- [ ] **Step 2:** Каждую ступень свести в волну; тест/сторож, если есть шаблон; цифра до/после в отчёте.
- [ ] **Step 3:** Свой `loading.tsx` (скелетон раздела, как `PageSkeleton`, но по форме экрана) у разделов меню без него.
- [ ] **Step 4:** HTML холодного старта `/fleet` 862 КБ — выяснить состав (RSC оболочки, инлайн-данные), урезать очевидное без изменения поведения; цифра до/после.
- [ ] **Step 5:** `npm run test:run`, `npm run build` → PASS. Commit(ы) `perf(nav): …`.

### Task 9: Замер карты в `qa:mobile`

**Files:** `scripts/qa-mobile.mjs`

- [ ] **Step 1:** Переход в `/kepgeo` готов, когда есть `[data-kw-map-ready="1"]` (Task 3); отдельная строка «возврат в KEPgeo» (уйти в `/employees`, вернуться) — от тапа до `[data-kw-map-ready]`.
- [ ] **Step 2:** Прогон локально против прод-сборки (`LOGIN=eval@kepwise.local:kepwise-demo`) после Task 3 и после Task 6 — цифры в отчёт. Commit `chore(qa): qa:mobile меряет карту KEPgeo`.

### Task 10: Справочник, Datenschutz, «Что нового»

**Files:** `src/lib/assistant/app-guide.ts` (KEPgeo), `src/app/datenschutz/page.tsx`, `CHANGELOG.md` + скилл `whats-new`, `mobile/README.md`

- [ ] **Step 1:** app-guide: открывается на мне (всегда), вопрос про геоданные при первом входе, «Весь автопарк», нет чужих точек, карта не перестраивается при возврате 15 мин, своя позиция не уходит на сервер.
- [ ] **Step 2:** Datenschutz: своя позиция на устройстве для карты, на сервер не передаётся.
- [ ] **Step 3:** «Что нового» (minor) — 6 локалей.
- [ ] **Step 4:** `npm run test:run` → PASS. Commit.

### Task 11: Выпуск

- [ ] `integration-seams` → финальное ревью → `/ship` → `/prod-check` → владелец: Archive 1.0 (3) → TestFlight → проверка на iPhone (вход в KEPgeo, точка «я», возврат на вкладку, «Весь автопарк», карта аварии не изменилась) → Speed Insights «после».

### Task 3b: Метки машин — белое стекло в светлой теме (запрос владельца 16.10)

**Files:** `src/app/globals.css` (`.kg-marker*`), при необходимости класс темы на контейнере в `src/components/kepgeo/live-map.tsx`

- [ ] **Step 1:** Светлая тема: фон метки — стекло как у `.app-header` (`color-mix(in srgb, var(--card) ~70%, transparent)`, `backdrop-filter: blur(..) saturate(..)`, рамка `--foreground` ~14 %, мягкая тень), текст номера тёмный; кольцо, пунктир «неизвестно», стрелка курса — по-прежнему `--kg` (цвет состояния). Метка с фото и плашка номера — тем же стеклом. Тёмная тема — без изменений.
- [ ] **Step 2:** Контраст номера ≥ 4.5:1 на светлом стекле; выбранная метка (`data-on`) отличима.
- [ ] **Step 3:** Визуально: светлая и тёмная тема, метка с номером, с фото, едущая, «нет данных», выбранная — скриншоты в отчёт (удалить после). Commit `style(kepgeo): метки — белое стекло в светлой теме`.
