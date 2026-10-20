# Face ID в iOS-приложении — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** В приложении KEPwise на iPhone — вход без пароля по Face ID и нативный замок при открытии; на сайте ничего не меняется.

**Architecture:** Свой Capacitor-плагин `BiometricLogin` (Swift: Keychain под `.biometryCurrentSet`, LocalAuthentication, нативная крышка-замок) в оболочке `mobile/`; веб через `src/lib/native/bridge.ts` сохраняет/читает данные на экране входа, включает флаг замка после входа и показывает раздел в Профиле. Источник правды — Keychain и флаг плагина, не `localStorage`.

**Tech Stack:** Swift 5.9 / Capacitor 8.5.3 (`CAPBridgedPlugin`, `registerPluginInstance`), Next.js 16, vitest + testing-library.

**Spec:** `docs/superpowers/specs/2026-10-20-face-id-app-lock-design.md`

## Global Constraints

- Всё нативное — только при `isNativeApp() && hasNativePlugin("BiometricLogin")`; вне приложения компоненты возвращают `null`.
- Keychain: `kSecClassGenericPassword`, service `de.kepwise.app.login`, `SecAccessControl(.biometryCurrentSet)` + `kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly`. Никакого запасного кода-пароля.
- Замок: `LOCK_AFTER = 300` секунд, одно число в Swift.
- Версия оболочки: `MARKETING_VERSION = 1.0`, `CURRENT_PROJECT_VERSION = 5` в обеих конфигурациях.
- Второй фактор Face ID не заменяет: экран `/login/2fa` не меняется.
- Новые ключи i18n — только через `npm run i18n:add`; тексты крышки — `Localizable.strings` × 6 локалей (de, en, ru, ro, tr, pl).
- `localStorage` хранит только `kw-faceid:pending`.
- Коммиты по явному списку файлов; сообщение заканчивается `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`.

## Review Focus

1. «Demo ansehen» не пишет в Keychain (Task 4: тест перехвата по `submitter`; Task 1: `save` отказывает пустым).
2. `/login?error=generic` не запускает Face ID сам и ничего не стирает (Task 2 тест `shouldAutoStart`/`afterLoginError`).
3. Опечатка при первом входе (`pending`) — тихое стирание, без текста «Face ID выключен» (Task 2/4).
4. Переустановка: Keychain жив, `localStorage` пуст → кнопка есть, после входа флаг замка снова включён (Task 5 тест `pending → setLock`).
5. «Выйти» с крышки при незагруженном вебе — `/login?signout=1` завершает сессию (Task 4 тест `NativeLockSignedOut`).

---

### Task 1: Нативный плагин, крышка, Info.plist, сборка 1.0 (5)

**Files:**
- Create: `mobile/ios/App/App/BiometricLogin.swift`
- Create: `mobile/ios/App/App/{de,en,ru,ro,tr,pl}.lproj/Localizable.strings`
- Modify: `mobile/ios/App/App/MainViewController.swift`, `mobile/ios/App/App/SceneDelegate.swift`, `mobile/ios/App/App/Info.plist`, `mobile/ios/App/App/*.lproj/InfoPlist.strings` (6), `mobile/ios/App/App.xcodeproj/project.pbxproj`, `mobile/www/offline.html`, `mobile/README.md`, `mobile/RELEASE.md`

**Interfaces:**
- Produces плагин `BiometricLogin` (jsName) с методами и ответами по спеку § 3.1: `available() → { available, kind }`, `has() → { stored }`, `save({ account, secret }) → { ok }` / reject `invalid|failed`, `read({ reason }) → { account, secret }` / reject `cancelled|notFound|lockout|unavailable|failed`, `clear() → { ok }`, `setLock({ enabled }) → { ok }`, `getLock() → { enabled }`, `unlock() → { ok }`; событие `lockSignOut` (без данных). Коды ошибок — строка в `code` ответа `call.reject(message, code)`.
- `LockCover` — `UIView` поверх `window` (статический `LockCover.shared`): `show(verifying: Bool)`, `hide()`, кнопки «Повторить» (`verify()` снова) и «Выйти» (`hide()`, флаг off, `notifyListeners("lockSignOut")`, `webView.load(URL("https://kepwise.de/login?signout=1"))`).
- Логика времени: `UserDefaults` ключи `kw.lock` (Bool) и в памяти `resignedAt: Date?`; `viewDidLoad` → если `kw.lock` → `show(verifying: true)` + `verify()`; `sceneWillResignActive` → если `kw.lock` → `show(verifying: false)`, `resignedAt = now`; `sceneDidBecomeActive` → если крышка стоит: `now - resignedAt >= 300` → `verify()`, иначе `hide()`.
- `verify()` = `LAContext().evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: NSLocalizedString("lock_reason"))`; успех → `hide()`; `.biometryLockout` → подпись `lock_lockout`; `.biometryNotAvailable`/`.biometryNotEnrolled` → `hide()` + `kw.lock = false`; иначе подпись `lock_retry` + кнопки.

- [ ] **Step 1: Написать `BiometricLogin.swift`** — класс `BiometricLoginPlugin: CAPPlugin, CAPBridgedPlugin` (`identifier = "BiometricLoginPlugin"`, `jsName = "BiometricLogin"`, `pluginMethods` = 8 `CAPPluginMethod(name:…, returnType: CAPPluginReturnPromise)`), `LockCover` и помощники Keychain (`SecItemAdd`/`SecItemCopyMatching`/`SecItemDelete`; `has()` — запрос с `kSecUseAuthenticationUI: kSecUseAuthenticationUIFail`, `errSecInteractionNotAllowed` → `stored: true`, `errSecItemNotFound` → `false`). При `read` код `errSecUserCanceled` → `cancelled`, `errSecAuthFailed` → `failed`, `errSecItemNotFound` → `notFound` (и `clear()`), `LAError.biometryLockout` → `lockout`.
- [ ] **Step 2: `MainViewController.capacitorDidLoad()`** — `bridge?.registerPluginInstance(BiometricLoginPlugin())`; в `viewDidLoad` (после `super`) — проверка `kw.lock` и `LockCover.shared.show(verifying: true)` + `verify()` до загрузки страницы. `SceneDelegate` — `sceneWillResignActive`/`sceneDidBecomeActive` по интерфейсу выше.
- [ ] **Step 3: Тексты** — `Localizable.strings` × 6: `lock_title` («KEPwise закрыт»), `lock_reason` («Разблокировать KEPwise»), `lock_retry` («Не удалось подтвердить. Повторить?»), `lock_lockout` («Face ID заблокирован: разблокируй телефон кодом и нажми „Повторить“»), `lock_retry_button` («Повторить»), `lock_signout_button` («Выйти»). `InfoPlist.strings` × 6: `NSFaceIDUsageDescription` («KEPwise использует Face ID для входа и разблокировки приложения»). `Info.plist`: ключ `NSFaceIDUsageDescription` с английским текстом.
- [ ] **Step 4: `project.pbxproj`** — `PBXBuildFile` + `PBXFileReference` для `BiometricLogin.swift` (id `4B5E1A002F00000000000401/402`), в группу `App` и в `Sources`; `PBXVariantGroup` `Localizable.strings` (id `4B5E1A002F00000000000501`, дети `…0510–0515`, build file `…0502`) в группу и в `Resources`; `CURRENT_PROJECT_VERSION = 5` в обеих конфигурациях (строки 330 и 352).
- [ ] **Step 5: `www/offline.html`** — `unlock()` **НЕ** зовёт (правка 20.10 после проверки безопасности, спек § 3.2: авиарежим под крышкой → offline-страница → `unlock()` снял бы замок без Face ID). Нативный `unlock()` принимает вызов только со страницы `/login` kepwise.de, остальным — `forbidden`.
- [ ] **Step 6: Сборка** — `cd mobile && npm ci && npx cap sync ios && xcodebuild -project ios/App/App.xcodeproj -scheme App -sdk iphonesimulator -configuration Debug CODE_SIGNING_ALLOWED=NO build 2>&1 | tail -5` — ожидается `** BUILD SUCCEEDED **`. Если `xcodebuild` в автоматическом режиме недоступен — записать это в отчёт задачи, не выдумывать результат.
- [ ] **Step 7: Документы оболочки** — `README.md`: строка про `BiometricLogin.swift` в «Что внутри»; `RELEASE.md`: версия 1.0 (5), в § 1 пункт «Face ID: `NSFaceIDUsageDescription` в plist и 6 strings», в § 2 проверки по спеку § 8.
- [ ] **Step 8: Commit** — `feat(mobile): плагин BiometricLogin — Face ID вход, нативный замок, сборка 1.0 (5)`.

### Task 2: Чистая логика и клиент моста

**Files:**
- Create: `src/lib/native/biometric.ts`, `src/lib/native/biometric.test.ts`, `src/lib/native/biometric-client.ts`

**Interfaces:**
- Produces (`biometric.ts`, без DOM):
  - `export const BIOMETRIC_PLUGIN = "BiometricLogin"; export const PENDING_KEY = "kw-faceid:pending";`
  - `export type BiometricKind = "faceId" | "touchId"; export type BiometricErrorCode = "cancelled" | "notFound" | "lockout" | "unavailable" | "failed" | "invalid";`
  - `export function checkboxDefault(f: { available: boolean; stored: boolean }): boolean` — `available && !stored`.
  - `export function shouldAutoStart(f: { stored: boolean; hasErrorParam: boolean; hasSignoutParam: boolean; alreadyTried: boolean }): boolean`.
  - `export function afterLoginError(f: { error: string | null; pending: boolean; stored: boolean }): "clear-silent" | "clear-and-tell" | "keep"` — `invalid_credentials`+`pending` → `clear-silent`; `invalid_credentials`+`stored` → `clear-and-tell`; иначе `keep`.
  - `export function biometricErrorKey(code: string | undefined): "faceIdLockout" | "faceIdFailed" | null` — `cancelled`/`notFound` → `null`.
  - `export function methodLabel(kind: BiometricKind): "Face ID" | "Touch ID"`.
- Produces (`biometric-client.ts`, браузер): `biometricAvailable(): Promise<{ available: boolean; kind: BiometricKind | null }>` (вне приложения `{ available: false, kind: null }`), `biometricStored(): Promise<boolean>`, `saveBiometric(account, secret)`, `readBiometric(reason): Promise<{ account: string; secret: string }>` (бросает `{ code }`), `clearBiometric()`, `setLock(enabled)`, `getLock(): Promise<boolean>`, `unlockCover()`, `onLockSignOut(cb): Promise<() => void>` (через `onNative`), `readPending()/setPending()/clearPending()`.

- [ ] **Step 1: Тесты** `biometric.test.ts`:
```ts
it("галочка по умолчанию — есть биометрия и нет записи", () => { expect(checkboxDefault({ available: true, stored: false })).toBe(true); expect(checkboxDefault({ available: true, stored: true })).toBe(false); expect(checkboxDefault({ available: false, stored: false })).toBe(false); });
it("автозапуск — только с записью, без ?error и ?signout, один раз", () => { expect(shouldAutoStart({ stored: true, hasErrorParam: false, hasSignoutParam: false, alreadyTried: false })).toBe(true); for (const f of [{ stored: false }, { hasErrorParam: true }, { hasSignoutParam: true }, { alreadyTried: true }]) expect(shouldAutoStart({ stored: true, hasErrorParam: false, hasSignoutParam: false, alreadyTried: false, ...f })).toBe(false); });
it("ошибка входа: pending — тихо, запись — с объяснением, прочие — ничего", () => { expect(afterLoginError({ error: "invalid_credentials", pending: true, stored: true })).toBe("clear-silent"); expect(afterLoginError({ error: "invalid_credentials", pending: false, stored: true })).toBe("clear-and-tell"); expect(afterLoginError({ error: "generic", pending: true, stored: true })).toBe("keep"); expect(afterLoginError({ error: null, pending: false, stored: false })).toBe("keep"); });
it("коды плагина → ключи", () => { expect(biometricErrorKey("lockout")).toBe("faceIdLockout"); expect(biometricErrorKey("failed")).toBe("faceIdFailed"); expect(biometricErrorKey("cancelled")).toBeNull(); });
```
- [ ] **Step 2:** FAIL → реализовать оба файла → `npx vitest run src/lib/native` PASS.
- [ ] **Step 3: Commit** — `feat(native): правила Face ID и клиент плагина BiometricLogin`.

### Task 3: Ключи i18n

**Files:** `src/lib/i18n/messages.ts` только через `npm run i18n:add`.

Ключи (смысл по-русски; `{method}` = «Face ID»/«Touch ID» без перевода): `faceIdRemember` («Входить по {method} на этом телефоне»), `faceIdLogin` («Войти по {method}»), `faceIdFailed` («{method} не сработал. Войди с паролем»), `faceIdLockout` («{method} временно заблокирован: разблокируй телефон кодом и попробуй снова»), `faceIdCleared` («Вход по {method} выключен: пароль не подошёл. Войди с паролем и поставь галочку снова»), `faceIdTitle` («{method}»), `faceIdLoginState` («Вход по {method}»), `faceIdLockState` («Замок при открытии»), `faceIdOn` («включён»), `faceIdOff` («выключен»), `faceIdEnable` («Включить»), `faceIdDisable` («Выключить»), `faceIdEnterPassword` («Введи пароль, чтобы включить {method}»), `faceIdUpdated` («{method} обновлён под новый пароль»), `faceIdOffEmailChanged` («Почта изменена — вход по {method} выключен, включи заново в Профиле»), `faceIdReason` («Войти в KEPwise»), `faceIdHint` («Только на личном телефоне. Код второго фактора {method} не заменяет»), `faceIdLockHint` («После 5 минут в фоне и при запуске приложение закрыто до {method}»).

- [ ] **Step 1:** `npm run i18n:add -- <key> …` для каждого; `npx vitest run src/lib/i18n` PASS.
- [ ] **Step 2: Commit** — `feat(i18n): ключи Face ID`.

### Task 4: Экран входа

**Files:**
- Create: `src/components/auth/biometric-login-block.tsx`, `src/components/auth/biometric-login-block.test.tsx`
- Create: `src/components/native/native-lock-signed-out.tsx` (+ тест в `native-lock-boot.test.tsx` из Task 5 или свой)
- Modify: `src/app/login/page.tsx:161-200` (блок внутри формы; `NativeLockSignedOut` рядом с `NativePushSignedOut`; `signout` в `params`)

**Interfaces:**
- Consumes: Task 2 всё; Task 3 ключи; `useTurnstileReady` — экспортировать из `login-submit.tsx`.
- Produces: `BiometricLoginBlock({ errorParam, signoutParam, locale, messages }: { errorParam: string | null; signoutParam: boolean; locale: Locale; messages: Messages })` — клиентский, рендерит `null` вне приложения; внутри: кнопка `faceIdLogin` (data-testid `faceid-login`) и галочка `faceIdRemember` (`name="faceid"`, не уходит на сервер — `onSubmit` читает `checked`); вешает `submit`-слушатель на `form.closest("form")` с проверкой `(e.submitter as HTMLButtonElement)?.formAction` не задан (`DemoSubmit` имеет `formAction`) и `submitter.type === "submit"` без `formNoValidate`.
- `NativeLockSignedOut({ signout }: { signout: boolean })` — `useEffect`: `unlockCover()`, `setLock(false)`; при `signout` — отправить форму выхода на странице (`document.querySelector('form[data-signout]')?.requestSubmit()`; форме `signOut` на строке 71 добавить `data-signout`), один раз.

- [ ] **Step 1: Тесты** (`biometric-login-block.test.tsx`, мост замокан как в `native-push-card.test.tsx`: `nativePromise` отвечает по `method`):
```ts
it("вне приложения ничего не рендерит")
it("в приложении без записи — галочка включена, кнопки нет")
it("с записью — кнопка есть и read зовётся сам один раз, при ?error= — не зовётся")
it("submit кнопкой «Войти» с галочкой зовёт save(email, password) и ставит pending; без галочки — clear")
it("submit кнопкой с formAction (демо) save не зовёт")
it("?error=invalid_credentials и pending → clear без текста; без pending → clear и faceIdCleared")
it("read вернул данные → поля заполнены, consent отмечен, requestSubmit")
```
- [ ] **Step 2:** FAIL → реализовать → PASS.
- [ ] **Step 3:** `login/page.tsx`: `<BiometricLoginBlock …/>` между полем пароля и галочкой согласия (обернуть в `I18nProvider` с `locale`/`messagesFor(locale)` как на строке 83); `params.signout`; `<NativeLockSignedOut signout={params.signout === "1"} />` рядом с `NativePushSignedOut`.
- [ ] **Step 4:** `npx vitest run src/components/auth src/components/native`; `npx tsc --noEmit`; `npm run lint`.
- [ ] **Step 5: Commit** — `feat(auth): вход по Face ID в приложении — галочка, кнопка, автозапуск`.

### Task 5: `NativeLockBoot` в оболочке

**Files:**
- Create: `src/components/native/native-lock-boot.tsx`, `src/components/native/native-lock-boot.test.tsx`
- Modify: `src/app/(app)/layout.tsx:232` (ветка `AvvGate`) и `:347` (рядом с `NativePushBoot`)

**Interfaces:**
- Consumes: Task 2 `readPending/clearPending/setLock/onLockSignOut`; `signOut` из `@/lib/actions/auth`.
- Produces: `NativeLockBoot()` — без props; `useEffect`: если не в приложении — ничего; `readPending()` → `clearPending()` + `setLock(true)`; подписка `onLockSignOut(() => void signOut())`, отписка при размонтировании.
- Монтировать при `!isDemoEmail(session.email)` (импорт из `@/lib/demo/constants`), в обеих ветках layout.

- [ ] **Step 1: Тесты:** `pending` в `localStorage` → `nativePromise("BiometricLogin","setLock",{enabled:true})` вызван и `pending` стёрт; без `pending` — `setLock` не вызван; событие `lockSignOut` → `signOut` (замокан) вызван.
- [ ] **Step 2:** FAIL → реализовать → PASS; `npx tsc --noEmit`.
- [ ] **Step 3: Commit** — `feat(native): замок включается после входа, «Выйти» с крышки завершает сессию`.

### Task 6: Профиль и связки

**Files:**
- Create: `src/components/settings/face-id-section.tsx`, `src/components/settings/face-id-section.test.tsx`
- Modify: `src/lib/actions/auth.ts` (новая `checkOwnPassword`), `src/app/(app)/settings/profile/page.tsx:107-110` (после `#security`), `src/components/settings/change-password-form.tsx` (prop `email`), `src/components/settings/credential-field.tsx` или место, где зовётся `changeOwnEmail` (после успеха — `clearBiometric()` + `setLock(false)`), `src/components/settings/delete-account-section.tsx:53-58`

**Interfaces:**
- Produces: `checkOwnPassword(password: string): Promise<{ ok: boolean }>` — `getSessionContext()` → `verifyOwnPassword(session.email, password)` → `ok: check === "ok"` (посмотреть точные значения `PasswordCheck` в `src/lib/auth/verify-password.ts:18`).
- `FaceIdSection({ email }: { email: string })` — клиентский; `null` вне приложения или при `available: false`; состояние из `biometricStored()` и `getLock()`; кнопки `faceIdEnable` (диалог пароля → `checkOwnPassword` → `saveBiometric(email, password)` + `setLock(true)`) / `faceIdDisable` (`clearBiometric()` + `setLock(false)`); переключатель замка (`setLock`) только при `stored`.
- `ChangePasswordForm({ email })` — после успеха при `biometricStored()` → `saveBiometric(email, pw1)` и строка `faceIdUpdated`.

- [ ] **Step 1: Тесты** `face-id-section.test.tsx`: вне приложения — `null`; `available:false` — `null`; `stored:true, lock:true` — состояния «включён», `faceIdDisable` зовёт `clear` и `setLock(false)`; `stored:false` — `faceIdEnable` открывает поле пароля, при `checkOwnPassword→{ok:true}` зовётся `save(email, password)`.
- [ ] **Step 2:** FAIL → реализовать → PASS.
- [ ] **Step 3:** Связки: `profile/page.tsx` — `<section id="faceid">` сразу после `#security` внутри ветки `!demo`, передать `email={session.email}` и в `ChangePasswordForm`; `delete-account-section.tsx` — `clearBiometric()` **в** ветке `NEXT_REDIRECT` перед `throw err`; смена почты — там, где обрабатывается успех `changeOwnEmail`.
- [ ] **Step 4:** `npx vitest run src/components/settings src/lib/actions`; `npx tsc --noEmit`; `npm run lint`.
- [ ] **Step 5: Commit** — `feat(profile): раздел Face ID — включить, выключить, замок; смена пароля обновляет Keychain`.

### Task 7: Документы Face ID

**Files:** `src/app/datenschutz/page.tsx` (после абзаца с APNs, строка ~274), `mobile/appstore/review-notes.md`, `src/lib/assistant/app-guide.ts`

- [ ] **Step 1:** Datenschutz — абзац (по-немецки, в стиле страницы): данные входа для Face ID хранятся только в Keychain устройства с доступом по биометрии, на сервер не передаются, стираются при выключении в Профиле или смене почты.
- [ ] **Step 2:** `review-notes.md` — в «Native functionality» пункт `Face ID / Touch ID login (checkbox on the login screen, credentials stay in the device Keychain) and an app lock after 5 minutes in background or on cold start; Settings → Profile → Face ID. Face ID never replaces the second factor. Please enroll Face ID on the test device.`; «Демо-аккаунт» — фирма обычная, не `is_demo`.
- [ ] **Step 3:** `app-guide.ts` — абзац про Face ID по спеку § 8. `npx vitest run src/lib/assistant` PASS.
- [ ] **Step 4: Commit** — `docs(mobile): Face ID в Datenschutz, заметках для ревью и справочнике`.

### Task 8: Релиз 0.93.0 — «Что нового», CHANGELOG, полный прогон

**Files:** `CHANGELOG.md`, `src/lib/whats-new.ts`, `src/lib/i18n/messages.ts` (ключи `whatsNew1…N`, правка существующих)

- [ ] **Step 1:** Скилл `whats-new`: запись `## v0.93.0 — Жалоба в чате и Face ID в приложении (2026-10-20)`; пункты заметки: (1) «Пожаловаться» и «Скрыть сообщения этого человека» в меню сообщения — жалобу видит только поддержка KEPwise; (2) «Настройки → Профиль → Чат: скрытое» — вернуть; (3) в приложении на iPhone — вход по Face ID и замок при открытии, раздел «Face ID» в Профиле; остальные пункты — оставить самые свежие из 0.92.0/0.91.0 до 8. `WHATS_NEW_VERSION = "0.93.0"`.
- [ ] **Step 2:** `npm run test:run`, `npm run lint`, `npx tsc --noEmit`, `npm run build` — всё зелёное. `npm run qa:map`, `qa:grants`, `qa:rls`, `qa:routes`.
- [ ] **Step 3:** Агенты `integration-seams` (стыки двух планов: `messages.ts`, `profile/page.tsx`, `login/page.tsx`, `review-notes.md`, `app-guide.ts`) и `slice-check` по обоим спекам; исправить находки.
- [ ] **Step 4: Commit** — `docs(release): v0.93.0 — жалоба в чате, Face ID в приложении`.
