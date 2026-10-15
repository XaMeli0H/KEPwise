# Нативные уведомления iOS — план работ

> **После выполнения (15.10):** `APNS_BUNDLE_ID` и класс `device-failure` отменены финальным ревью — тема APNs зашита константой `de.kepwise.app`, ответы Apple — список «мёртвых» (остальное только в лог). Актуально — спек § 6.3 и `qa/decisions.md`.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** приложение KEPwise для iPhone получает уведомления чата и напоминаний через APNs, тап открывает нужный экран, на иконке значок непрочитанных; браузерный web-push работает как раньше.

**Architecture:** те же строки `push_subscriptions` с `kind = 'apns'` (миграция 262); одна функция доставки на сервере ветвится по `kind` (web-push или HTTP/2 к Apple); сайт говорит с оболочкой через `window.Capacitor` без бандла Capacitor; оболочка получает плагин уведомлений и плагин значка.

**Tech Stack:** Next.js (App Router, server actions), Supabase/Postgres, vitest, `web-push`, `node:http2` + `node:crypto` (ES256 JWT без новых зависимостей), Capacitor 8.5 (`@capacitor/push-notifications`), Swift.

**Spec:** `docs/superpowers/specs/2026-10-15-native-push-ios-design.md`

## Global Constraints

- Рабочая копия `/Users/ruslan/Projects/kepwise-push`, ветка `feat/native-push`. Конвенции — `AGENTS.md`.
- Миграция — `supabase/migrations/20261015180000_262_native_push.sql`; по скиллу `new-migration`; старые миграции не править.
- Код, зависящий от 262, не пушится, пока `supabase/CLOUD.md` не говорит «Применено по: …262…» (хук и pre-push блокируют).
- Ошибки server action — `ActionError("код")`, на клиенте `errorCode(e)`.
- Даты «сегодня» — не через `toISOString().slice(0,10)`.
- Новые i18n-ключи — только `npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`; термины по `docs/i18n-glossary.md`.
- В `(app)/layout.tsx` — ни одного нового `await`.
- APNs: `apns-topic` `de.kepwise.app`; Key ID `SQ59844S66`; Team ID `JL5G3GQ6ZB`; хосты `api.push.apple.com` / `api.sandbox.push.apple.com`; JWT кеш ~50 мин; `apns-priority` 10 чат / 5 напоминания; `apns-expiration` = сейчас + 6 ч чат / 24 ч напоминания; `apns-collapse-id` = `tag`; тело `{aps:{alert:{title,body},sound:"default",badge,"thread-id":tag},url,companyId}` — открытым текстом (В1).
- Env: `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_PRIVATE_KEY`, `APNS_BUNDLE_ID`. Нет хотя бы одного → APNs выключен, одно `console.warn`.
- Ключ `.p8` не читать в выводы/логи/коммиты; `*.p8` в `.gitignore`.
- Демо-фирма: нативные действия — `assertNotDemo`, карточки нет.
- Коммиты заканчиваются `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; пуш — только по просьбе владельца / `/ship`.

## Review Focus

1. **Строки web после 262** — существующие и новые подписки браузера проходят check `push_subscriptions_kind_shape`; `push_subscribe` работает без изменений (смоук Task 1, шаг «web после 262»).
2. **Ошибка провайдера не стирает подписки** — 403/429/5xx/таймаут не трогают `failure_count` (Task 2, `classifyApnsResponse`; Task 3, тест «403 → строка цела»).
3. **«Выключить»/«Убрать» держатся** — `push_refresh_apns` по удалённой строке возвращает null и ничего не создаёт (смоук Task 1; Task 6 тест «refresh null → стереть отметку»).
4. **Без VAPID приложение всё равно получает** — `notifyChatMessage` не выходит рано, если есть APNs (Task 3 тест).
5. **Старая сборка без плагина** — режим `unsupported`, без «на экран Домой» (Task 5 тест).

---

### Task 1: Миграция 262 и её сторожа

**Files:**
- Create: `supabase/migrations/20261015180000_262_native_push.sql`
- Create: `scripts/native-push-smoke.sql` (образец — `scripts/complaints-smoke.sql`: `begin … rollback`, `set local role authenticated` + `request.jwt.claims`, последняя строка `NATIVE PUSH SMOKE OK`)
- Create: `src/lib/push/native-push-guards.test.ts` (образец — `push-guards.test.ts`)
- Modify: `qa/decisions.md` (новая запись под записью 28.09 про 203)

**Interfaces — Produces:**
- Колонки `push_subscriptions`: `kind text not null default 'web'` (check `push_subscriptions_kind_check`: `kind in ('web','apns')`), `device_token text` (32..512), `token_env text` (check in `('production','sandbox')`, без умолчания); `endpoint`/`p256dh`/`auth` — nullable; именованный check `push_subscriptions_kind_shape` (web: три поля заданы с прежними ограничениями, `device_token`/`token_env` null; apns: наоборот). Старые безымянные check'и на `endpoint`/`p256dh`/`auth` перенести внутрь `kind_shape` (найти их имена в `pg_constraint`, не угадывать).
- Unique index `push_subscriptions_device_token_key on (kind, device_token) where device_token is not null`.
- `push_subscribe_apns(p_token text, p_user_agent text) returns uuid` — security definer, `search_path = public`; токен `^[0-9a-f]{64,200}$` (lower) иначе `push_invalid`; без действующего членства — `forbidden`; upsert по `(kind, device_token)`: новая строка `token_env='production'`; существующая — `user_id`, `user_agent`, сброс `created_at/last_success_at/failure_count`, **`token_env` не трогать**; обрезка до 20 устройств человека (как в 203). Grant `authenticated`.
- `push_refresh_apns(p_id uuid, p_token text) returns uuid` — только своя (`verified_uid()`) строка `kind='apns'` с этим id; токен сменился → новый токен и `token_env='production'`; токен занят другой строкой — удалить ту, затем обновить; строки нет → `null`, ничего не создаёт. Grant `authenticated`.
- `chat_unread_badge_for(p_user uuid) returns integer` — сумма непрочитанного по фирмам без `company_chat_reads.muted`; только `service_role`. `chat_unread_badge() returns integer` = `chat_unread_badge_for(verified_uid())` — `authenticated`. Общий подсчёт: вынести тело `chat_unread_counts` в `chat_unread_counts_for(p_user uuid)` (service_role), переписать `chat_unread_counts()` поверх него — подписи и права прежней функции не менять.
- Шапка миграции — «решения и почему» (как в 203), включая В1 и запрос-проверку для SQL Editor.

- [ ] **Step 1: Сторож-тест** `native-push-guards.test.ts`: файл 262 есть; `push_subscribe_apns(text, text)`, `push_refresh_apns(uuid, text)`, `chat_unread_badge()` — `revoke … from public, anon;` + grant `authenticated`; `chat_unread_badge_for(uuid)`, `chat_unread_counts_for(uuid)` — `from public, anon, authenticated;` + grant `service_role`; в SQL есть `constraint push_subscriptions_kind_shape`; нет `grant … insert|update … on public.push_subscriptions to authenticated`; в `qa/decisions.md` есть строка с `kind = 'apns'`.
- [ ] **Step 2:** `npm run test:run -- native-push-guards` → FAIL (нет файла).
- [ ] **Step 3: Смоук** `scripts/native-push-smoke.sql`, метки: `web после 262` (push_subscribe как раньше; прямой insert web-строки с `device_token` → нарушение check); `apns новая` (env = production); `apns переход` (тот же токен у второго человека → строка у него, `token_env` прежний `sandbox` сохранён); `apns плохой токен` (`push_invalid`); `refresh удалённой` (null, строк 0); `refresh чужой` (null); `refresh смена токена`; `уволен` (триггер 203 сносит apns-строку); `значок без muted` (2 фирмы, одна muted → только вторая в сумме); `unread_counts прежний` (результат `chat_unread_counts()` не изменился).
- [ ] **Step 4: Миграция** по скиллу `new-migration`; `npm run db:reset`; смоук → `NATIVE PUSH SMOKE OK`; `npm run test:run -- native-push-guards push-guards` → PASS.
- [ ] **Step 5:** агент `migration-guard` по 262; поправить находки.
- [ ] **Step 6: Commit** `feat(push): миграция 262 — устройства APNs в push_subscriptions, значок без muted`.
- [ ] **Step 7: Владельцу** — полный текст 262 + запрос-проверка в чат (скилл `new-migration`); после ответа «применил» — `npm run qa:cloud`, `npm run qa:grants`. Задачи 2–9 можно делать параллельно с ожиданием, пушить — нет.

### Task 2: Отправитель APNs

**Files:**
- Create: `src/lib/push/apns-server.ts`, `src/lib/push/apns-rules.ts` (чистое, без `server-only`)
- Test: `src/lib/push/apns-rules.test.ts`, `src/lib/push/apns-server.test.ts`

**Interfaces — Produces:**
- `apns-rules.ts`:
  - `type ApnsVerdict = "ok" | "dead" | "retry-sandbox" | "provider" | "device-failure"`
  - `classifyApnsResponse(status: number | null, reason: string | null, env: "production" | "sandbox"): ApnsVerdict` — 200 → ok; 410 или `Unregistered` → dead; 400 `DeviceTokenNotForTopic` → dead; 400 `BadDeviceToken` → `retry-sandbox` на production, `dead` на sandbox; 403, 429, ≥500, `null` (сеть/таймаут) → provider; прочие 4xx → device-failure.
  - `buildApnsBody(p: PushPayload, badge: number | null): object` — форма из Global Constraints; `badge` null → поля нет.
  - `isApnsToken(t: unknown): boolean` — `^[0-9a-f]{64,200}$`.
- `apns-server.ts` (`import "server-only"`):
  - `apnsConfig(): { keyId; teamId; key: KeyObject; bundleId } | null` — env из Global Constraints; без них — null + одно предупреждение.
  - `sendApns(token: string, env: "production" | "sandbox", body: object, opts: { collapseId: string; priority: 5 | 10; ttlSeconds: number }): Promise<{ status: number | null; reason: string | null }>` — `node:http2`, сессия на хост переиспользуется в процессе, таймаут 10 с; JWT `{alg:ES256,kid}` / `{iss:teamId,iat}` через `crypto.sign` (`dsaEncoding: "ieee-p1363"`), кеш 50 мин.

- [ ] **Step 1: Тесты** `apns-rules.test.ts`: таблица `classifyApnsResponse` — (200,null,prod)→ok; (410,"Unregistered",prod)→dead; (400,"BadDeviceToken",prod)→retry-sandbox; (400,"BadDeviceToken",sandbox)→dead; (400,"DeviceTokenNotForTopic",prod)→dead; (403,"InvalidProviderToken",prod)→provider; (403,"ExpiredProviderToken")→provider; (429,"TooManyProviderTokenUpdates")→provider; (503,null)→provider; (null,null)→provider; (400,"PayloadTooLarge")→device-failure. `buildApnsBody`: `aps.alert.title/body`, `aps.sound==="default"`, `aps["thread-id"]===tag`, `url`, `companyId`, `badge` 3 → `aps.badge===3`, null → нет ключа. `isApnsToken`: 64 hex → true, с заглавными/пробелами/63 знака → false.
- [ ] **Step 2:** запустить → FAIL.
- [ ] **Step 3:** реализовать `apns-rules.ts`.
- [ ] **Step 4: Тест** `apns-server.test.ts`: JWT из сгенерированного в тесте ключа P-256 (`generateKeyPairSync("ec",{namedCurve:"P-256"})`) — заголовок `kid`, подпись проверяется `crypto.verify` с `ieee-p1363`; повторный вызов в пределах 50 мин даёт тот же токен (подменить `Date.now`); без env — `apnsConfig()===null`. Сеть не трогать.
- [ ] **Step 5:** реализовать `apns-server.ts`; тесты PASS.
- [ ] **Step 6: Commit** `feat(push): отправитель APNs — JWT ES256, HTTP/2, классы ответов Apple`.

### Task 3: Одна доставка на два канала

**Files:**
- Modify: `src/lib/push/send-server.ts`, `src/lib/chat/notify-server.ts:54-218`
- Test: `src/lib/chat/notify-server.test.ts`, Create `src/lib/push/send-server.test.ts`

**Interfaces:**
- Consumes: Task 1 колонки и `chat_unread_badge_for`; Task 2 `apnsConfig`, `sendApns`, `classifyApnsResponse`, `buildApnsBody`.
- Produces (`send-server.ts`):
  - `type SubRow = { id; user_id; kind: "web" | "apns"; endpoint: string | null; p256dh: string | null; auth: string | null; device_token: string | null; token_env: "production" | "sandbox" | null; failure_count: number }`
  - `const SUB_COLUMNS` — строка select с этими колонками.
  - `deliverPush(subs: SubRow[], payloadFor: (userId: string) => PushPayload, opts: { topic: string; urgency: "normal" | "high"; ttlSeconds: number; priority: 5 | 10 }): Promise<Set<string>>` — web: прежняя логика (фильтр `isPushServiceEndpoint`, только если есть VAPID); apns: только если есть `apnsConfig()`; значок — `chat_unread_badge_for` один раз на человека с apns-строками; вердикты: ok → `last_success_at`, `failure_count:0`; dead → delete; retry-sandbox → повтор на sandbox, ok → update `token_env:'sandbox'`, иначе delete; provider → только `console.error` (без токена в логе); device-failure → `failure_count+1`.
  - `sendPushToUsers` — прежняя подпись, внутри `deliverPush` (`ttlSeconds` 24 ч, `priority` 5); ранний выход — только если нет ни VAPID, ни APNs.
- `notifyChatMessage`: свой цикл заменить на `deliverPush` (`ttlSeconds` 6 ч, `urgency` high, `priority` 10); `if (!vapid) return` → «нет ни VAPID, ни APNs».

- [ ] **Step 1: Тесты** (подставная база как в `notify-server.test.ts`, подставные `web-push` и `apns-server`): чат при наличии только APNs-ключей и apns-строки — `sendApns` вызван с `priority:10`, `collapseId:"chat:<id>"`, тело с `badge` из `chat_unread_badge_for`; без VAPID web-строки не трогаются, apns уходят; ответ 410 → delete apns-строки; 403 → ни update `failure_count`, ни delete; BadDeviceToken → второй вызов с `"sandbox"`, при 200 — update `token_env:'sandbox'`; `sendPushToUsers` для напоминаний — `priority:5`, `badge` есть; web-путь — прежние тесты зелёные без правок ожиданий.
- [ ] **Step 2:** запустить → FAIL.
- [ ] **Step 3:** реализовать.
- [ ] **Step 4:** `npm run test:run -- push chat` → PASS; `npx tsc --noEmit` чисто.
- [ ] **Step 5: Commit** `refactor(push): одна доставка для чата и напоминаний, ветка APNs`.

### Task 4: Server actions и «Настройки» на сервере

**Files:**
- Modify: `src/lib/actions/push.ts`, `src/lib/chat/push-rules.ts` (`shortUserAgent`), `src/app/(app)/settings/profile/page.tsx:42-62,90-95`, `src/lib/actions/push.ts` гард `pushNotConfigured`
- Test: `src/lib/push/push-actions.test.ts` (create), `src/lib/chat/push-rules.test.ts`

**Interfaces — Produces:**
- `saveNativePushToken(token: string): Promise<{ id: string }>` — `requireUser`, `assertNotDemo`, нет `apnsConfig()` → `ActionError("pushNotConfigured")`, `!isApnsToken` → `errValueUnsupported`; rpc `push_subscribe_apns`; `rememberDevice(id)`; вернуть id.
- `refreshNativePushToken(id: string, token: string): Promise<{ id: string | null }>` — то же без ошибки на демо (демо → `{id:null}`), rpc `push_refresh_apns`; `null` → `rememberDevice(null)`.
- `removePushDevice(id)` — без изменений (подходит для apns).
- `shortUserAgent`: UA с `KEPwiseApp` → `"KEPwise App · iPhone"` (iPad → `· iPad`).
- Страница профиля: раздел виден, если есть VAPID **или** APNs; select добавляет `kind`; передаёт в секцию `nativeEnabled: boolean` (= `apnsConfig() !== null`).

- [ ] **Step 1: Тесты:** `shortUserAgent` с UA WKWebView + `KEPwiseApp` → `"KEPwise App · iPhone"`; actions (моки `createClient`, `getSessionContext`, `cookies`): демо → `saveNativePushToken` бросает `ActionError` с кодом демо-гарда; плохой токен → `errValueUnsupported`; успех → rpc `push_subscribe_apns` с `{p_token, p_user_agent}` и cookie выставлена; `refreshNativePushToken` при rpc `null` → cookie удалена, `{id:null}`.
- [ ] **Step 2:** FAIL → реализовать → PASS.
- [ ] **Step 3: Commit** `feat(push): server actions для токена приложения`.

### Task 5: Мост к оболочке и режим `native`

**Files:**
- Create: `src/lib/native/bridge.ts`, `src/lib/native/bridge.test.ts`
- Modify: `src/lib/download/client.ts:117-160` (перейти на мост), `src/lib/appearance/look.ts:131`, `src/lib/push/device.ts`, `src/lib/push/client.ts:11-25`, `src/lib/push/device.test.ts`

**Interfaces — Produces (`bridge.ts`, клиентский):**
- `isNativeApp(): boolean`
- `hasNativePlugin(name: string): boolean` — `Capacitor.isPluginAvailable?.(name)`, запасной путь — `name in Capacitor.Plugins`.
- `callNative<T>(plugin: string, method: string, options?: object): Promise<T>` — через `nativePromise`.
- `onNative(plugin: string, event: string, cb: (data: unknown) => void): Promise<() => void>` — `Capacitor.Plugins[plugin].addListener`.
- `device.ts`: `PushDeviceMode` + `"native"`; `PushDeviceFacts` + `nativeApp: boolean`, `nativePush: boolean`; в `pushDeviceMode` первой строкой: `nativeApp` → `nativePush ? "native" : "unsupported"`.

- [ ] **Step 1: Тесты** `device.test.ts`: `{nativeApp:true,nativePush:true, ua iPhone, standalone:false}` → `"native"`; `{nativeApp:true,nativePush:false}` → `"unsupported"` (не `ios-home-screen`); прежние кейсы без изменений (`nativeApp:false`). `bridge.test.ts`: без `window.Capacitor` — `isNativeApp()===false`, `hasNativePlugin("PushNotifications")===false`; с подставным `Capacitor` (`isNativePlatform:()=>true`, `isPluginAvailable`) — true; `callNative` проксирует в `nativePromise` с аргументами.
- [ ] **Step 2:** FAIL → реализовать; скачивание и статус-бар на мосту; `readPushMode` заполняет `nativeApp`/`nativePush` (`hasNativePlugin("PushNotifications")`).
- [ ] **Step 3:** `npm run test:run -- device bridge download` → PASS.
- [ ] **Step 4: Commit** `feat(native): общий мост к оболочке, режим push «native»`.

### Task 6: Нативный push на клиенте и экраны

**Files:**
- Create: `src/lib/push/native-client.ts`, `src/lib/push/native-client.test.ts`, `src/components/push/native-push-card.tsx`, `src/components/push/native-push-boot.tsx`
- Modify: `src/components/chat/chat-push.tsx:49-146`, `src/components/settings/push-settings-section.tsx`, `src/app/(app)/layout.tsx` (смонтировать `NativePushBoot` + место карточки — без `await`), `src/app/login/page.tsx` (клиентская очистка значка/отметок в приложении), `src/lib/i18n/messages.ts` (через `i18n:add`)

**Interfaces:**
- Consumes: Task 4 actions; Task 5 мост и режим; `subscribeUnread`/`readUnread` из `src/lib/chat/live-client.ts`.
- Produces (`native-client.ts`):
  - Хранилище: `localStorage` ключ `kw-native-push:<userId>` = id строки (try/catch вокруг каждого доступа).
  - `enableNativePush(userId: string): Promise<"ok" | "denied" | "error">` — из onClick: `requestPermissions` → `receive !== "granted"` → denied; `register` + ожидание события `registration` (таймаут 15 с) → `saveNativePushToken` → сохранить id.
  - `refreshNativePush(userId: string): Promise<void>` — нет сохранённого id или разрешение не `granted` → ничего; иначе `register` → `refreshNativePushToken(id, token)`; `null` → стереть отметку.
  - `disableNativePush(userId: string): Promise<void>` — `removePushDevice(id)`, стереть отметку, `unregister`.
  - `nativePushEnabledHere(userId: string): boolean`.
  - `setAppBadge(n: number): Promise<void>` — через плагин значка (выбор в Task 8; имя плагина — константа здесь).
  - `startNativePushListeners(navigate: (path: string) => void): Promise<() => void>` — `pushNotificationActionPerformed` → `sameOriginPath(notification.data.url)` (из `public/sw.js` логики — перенести чистую функцию в `src/lib/push/paths.ts` и тестировать) → `navigate`.
- `NativePushBoot` (клиентский, в layout): в режиме `native` — `refreshNativePush`, слушатели, значок от `chat_unread_badge()` при старте и при `subscribeUnread`; не в приложении — ничего не рендерит.
- `NativePushCard`: показывается в режиме `native`, не демо, `!nativePushEnabledHere`, не скрыта «Не сейчас» (тот же ключ `kw-push-card-dismissed`, 14 дней). Отказ → текст про настройки iPhone.
- Ключи i18n (de/ru/ro/en/tr/pl, тексты — по смыслу спека § 3): `pushNativeCardTitle`, `pushNativeCardBody`, `pushNativeDenied` («Настройки → KEPwise → Mitteilungen»), `pushNativeOn`, `pushNativeOff`.
- Вход: в приложении на `/login` — `setAppBadge(0)` и стереть все `kw-native-push:*`.

- [ ] **Step 1: Тесты** `native-client.test.ts` (подставной мост): `enableNativePush` — `denied` при `receive:"denied"`, `ok` и сохранённый id при `registration`; `refreshNativePush` без отметки — `register` не вызван; при ответе `{id:null}` — отметка стёрта; `disableNativePush` — `removePushDevice(id)` и `unregister`; `startNativePushListeners` — `url:"/chat?company=1"` → `navigate("/chat?company=1")`, `url:"https://evil.com/x"` → `navigate("/chat")`. `paths.test.ts`: `sameOriginPath` — те же кейсы, что в `sw-push.test.ts`.
- [ ] **Step 2:** FAIL → реализовать модуль и компоненты; ключи через `i18n:add`.
- [ ] **Step 3:** `npm run test:run` целиком → PASS (паритет, `keys-exist`, сторожа).
- [ ] **Step 4: Визуально:** dev-сервер, Playwright с подставным `window.Capacitor` (режим native) — карточка на первом экране после входа под обычным сотрудником, текст отказа, раздел «Настройки» с подписью «KEPwise App · iPhone»; скриншоты удалить после.
- [ ] **Step 5: Commit** `feat(push): включение уведомлений в приложении, тап, значок`.

### Task 7: Возврат по ссылке после входа

**Files:** Modify `src/proxy.ts:81-85`; Test — существующий тест proxy или `src/lib/auth/safe-next.test.ts`

- [ ] **Step 1: Тест:** запрос `/chat?company=abc` без сессии → редирект на `/login?next=%2Fchat%3Fcompany%3Dabc`, у `/login` нет собственного `company`; `safeNextPath("/chat?company=abc")` → `"/chat?company=abc"`.
- [ ] **Step 2:** FAIL → `loginUrl.search = ""`; `next = pathname + search` → PASS.
- [ ] **Step 3: Commit** `fix(auth): после входа — тот же адрес с параметрами`.

### Task 8: Оболочка 1.0 (2)

**Files:**
- Modify: `mobile/package.json` (+ `@capacitor/push-notifications` 8.x, + плагин значка с поддержкой Capacitor 8 — проверить на npm, предпочтительно `@capawesome/capacitor-badge`), `mobile/capacitor.config.json` (`plugins.PushNotifications.presentationOptions: ["badge","sound","banner","list"]`), `mobile/ios/App/App/AppDelegate.swift`, `mobile/ios/App/App/SceneDelegate.swift`, `mobile/ios/App/App.xcodeproj/project.pbxproj` (`CODE_SIGN_ENTITLEMENTS`, `CURRENT_PROJECT_VERSION = 2`), `mobile/README.md`, `.gitignore`
- Create: `mobile/ios/App/App/App.entitlements` (`aps-environment` = `development`; при архиве для App Store Xcode ставит production)

- [ ] **Step 1:** `cd mobile && npm i …`, `npx cap sync ios` — без ошибок; имя плагина значка записать в константу Task 6.
- [ ] **Step 2:** `AppDelegate`: `didRegisterForRemoteNotificationsWithDeviceToken` → `NotificationCenter.default.post(name: .capacitorDidRegisterForRemoteNotifications, object: deviceToken)`; `didFailToRegister…` → `.capacitorDidFailToRegisterForRemoteNotifications`.
- [ ] **Step 3:** `SceneDelegate`: `rootViewController = MainViewController()`.
- [ ] **Step 4:** `xcodebuild -project mobile/ios/App/App.xcodeproj -scheme App -sdk iphonesimulator -configuration Debug build CODE_SIGNING_ALLOWED=NO` → `BUILD SUCCEEDED`.
- [ ] **Step 5:** `.gitignore` + `*.p8`; README — раздел «Уведомления» (env, sandbox-повтор, проверка), «Дальше» без уведомлений и скачивания.
- [ ] **Step 6: Commit** `feat(mobile): 1.0 (2) — уведомления APNs, значок, свайп «назад»`.

### Task 9: Справочник ассистента, решения, «Что нового»

**Files:** `src/lib/assistant/app-guide.ts:4170-4199` (+ :99, :1196), `qa/decisions.md`, журнал и ключи — скилл `whats-new`

- [ ] **Step 1:** app-guide: в приложении уведомления включаются карточкой на первом экране; значок; отказ → настройки iPhone; «Убрать» держится; приложение без обновления — без уведомлений.
- [ ] **Step 2:** `qa/decisions.md` — классы ответов Apple, sandbox-повтор, значок без muted, В1 (если не записано в Task 1).
- [ ] **Step 3:** скилл `whats-new` — заметка «Уведомления в приложении KEPwise для iPhone».
- [ ] **Step 4:** `npm run test:run` → PASS; `npm run build` → успех.
- [ ] **Step 5: Commit** `docs(push): справочник ассистента и «Что нового» — уведомления в приложении`.

### Task 10: Выпуск (с владельцем)

- [ ] **Step 1:** агент `integration-seams` по ветке; поправить находки.
- [ ] **Step 2:** Vercel Production env: `APNS_KEY_ID=SQ59844S66`, `APNS_TEAM_ID=JL5G3GQ6ZB`, `APNS_PRIVATE_KEY` — содержимое `~/Projects/kepwise/AuthKey_SQ59844S66.p8`, Sensitive (владелец сам или Vercel MCP `create_project_env` без вывода значения); проверить наличие ключей списком имён; **удалить** `~/Projects/kepwise/AuthKey_SQ59844S66.p8` и строку `*.p8` из `.git/info/exclude` той копии не трогать.
- [ ] **Step 3:** CLOUD.md показывает 262 → `/ship` (pre-push, CI, деплой, `/prod-check`).
- [ ] **Step 4:** владелец: Xcode → Archive 1.0 (2) → TestFlight.
- [ ] **Step 5: Живая проверка** (спек § 7): чат при свёрнутом и выгруженном приложении, тап, значок, напоминание, выход/вход другого, «Выключить» после перезапуска, свайп «назад»; браузерный push на ПК не изменился.
