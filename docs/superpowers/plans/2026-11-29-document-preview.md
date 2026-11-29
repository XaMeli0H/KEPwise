# Просмотр документов на телефоне и фото сотрудника крупно — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** На телефоне и планшете «открыть файл» показывает файл на весь экран внутри KEPwise с «Поделиться» (в приложении 1.0.2+ — системный QuickLook, иначе — свой просмотрщик сайта); фото сотрудника открывается крупно; ПК и выгрузки без изменений.

**Architecture:** Один путь «открыть» в `src/lib/download/client.ts` (`openFile`/`openSigned` → `presentFile`) выбирает: плагин оболочки `FilePreview` → просмотрщик сайта (портал, pdf.js по требованию) → прежний `deliverFile`. Перехватчик `NativeLinks` направляет ссылки на файлы в этот путь в приложении и на телефоне/планшете. В оболочке iOS — новый плагин QuickLook и замок Face ID в своём окне.

**Tech Stack:** Next.js 16.4 (App Router, Turbopack), React 19, TypeScript, Vitest + Testing Library (jsdom), pdfjs-dist 4.10.38 (legacy), Capacitor 8 / Swift (QuickLook, UIKit), XCUITest-прогонщик `mobile/uitests`.

**Spec:** `docs/superpowers/specs/2026-11-28-document-preview-design.md` (решения владельца №104–106).

## Global Constraints

- ПК (не приложение и не телефон/планшет по `isMobileDevice`/`isPadDevice`) — поведение ВСЕХ мест § 6.1 спека как сегодня: вкладка, скачивание, `PhotoViewer` у `ScanLink`, окно у закрытого документа Marktzugang.
- Выгрузки и печать (§ 6.1 «Выгрузить») не трогаем.
- `pdfjs-dist` остаётся ровно `4.10.38`; в браузере — `pdfjs-dist/legacy/build/pdf.mjs` и воркер той же сборки; `isEvalSupported: false`; данные — байтами; скрипты, аннотации, слой текста выключены.
- Типы просмотрщика сайта: `application/pdf`, `image/jpeg`, `image/png`, `image/webp`, `image/gif` (по расширению: pdf, jpg, jpeg, png, webp, gif).
- Имена документов: `exportFileName` — «Что – Предмет – Фирма.ext», разделитель « – », фирма — `fileCompanyLabel(session)`, без даты; «Что» — по-немецки при любом языке (решение №105).
- Новые строки интерфейса — только через `npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`; текста между тегами JSX мимо словаря нет (`npm run lint`).
- `(app)/layout.tsx`: хост просмотра — клиентский, без запросов и `await`.
- Никаких миграций, новых прав, маршрутов, server actions.
- iOS: цель развёртывания прежняя (iOS 15), без сторонних нативных зависимостей; версия 1.0.2, сборка 8; плагин JS-именем `FilePreview`.
- Сборка и тесты Xcode — с префиксом `CFFIXED_USER_HOME` и путями `.outpost-xcode` (правила сессии); `xcodebuild test` не работает — только `build-for-testing` + инструмент `xcode_test`.
- Коммиты — местно в `feat/doc-preview`, по задаче (решение владельца №107); коммитить списком файлов задачи, не `git add -A` (в корне лежат чужие неотслеживаемые файлы). Сообщение заканчивается строкой `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Отправка в GitHub — только по слову владельца.
- Временные файлы (снимки, сценарии, тестовая страница, копии бандла) — вне репозитория, в `$TMPDIR` или `.outpost-xcode/`, и убираются после проверки.

## Review Focus

1. **«Назад» при открытом просмотре** (свайп от края в приложении, кнопка «назад» Android) — закрывает просмотр, страница и адрес под ним те же. Тест — Task 6.
2. **Два быстрых нажатия «открыть»** (тот же или другой файл) и «открыть» во время долгой выгрузки — показан один просмотр, последнего файла; прежний запрос отменён; выгрузка не прервана и её плашка своя. Тест — Task 3.
2а. **Ушёл, пока файл грузился** (✕, «назад», другая страница, выход из аккаунта) — запрос отменён, файл не всплывает поверх чужой карточки и не уходит в «Поделиться» на странице входа. Тесты — Task 3, Task 6.
3. **Не вышло показать** (PDF с паролем/битый, pdf.js не загрузился, картинка не читается) — в просмотре текст и кнопки «Поделиться»/«Скачать», никогда пустой экран. Тест — Task 5.
4. **ПК не изменился**: перехватчик ничего не трогает, `openSigned` = `downloadSigned`, `ScanLink`-PDF скачивается, закрытый документ — окном. Тесты — Task 3, 7, 8.
5. **Замок Face ID при показанном после него просмотре и «Выйти»** — документ под крышкой, после «Выйти» просмотра нет. Сценарий — Task 12.
   Плюс: `#page=N` больше числа страниц — открывается последняя (Task 5); огромная страница PDF не превышает предел холста (Task 4).

---

## Карта файлов

| Файл | Ответственность |
|---|---|
| `src/lib/viewer/kind.ts` (новый) | тип просмотра по MIME и имени, страница из `#page=N` |
| `src/lib/viewer/zoom.ts` (новый) | чистая математика увеличения: щипок, двойное касание, сдвиг |
| `src/lib/viewer/where.ts` (новый) | «телефон/планшет», «нужен просмотр на странице» |
| `src/lib/viewer/store.ts` (новый) | состояние просмотра и учёт хоста |
| `src/lib/viewer/pdf.ts` (новый) | загрузка pdf.js по требованию, отрисовка страницы в картинку |
| `src/lib/export/file-name.ts` | вариант без даты (у документа без даты выдачи) |
| `src/lib/export/doc-file-name.ts` (новый) | немецкие «Что» видов документов, имя документа |
| `src/lib/download/client.ts` | `openFile`, `openSigned`, `presentFile`, «Поделиться»/«Скачать» для просмотра, плагин `FilePreview`, имя без префикса |
| `src/components/viewer/file-viewer.tsx`, `zoom-pane.tsx`, `pdf-pane.tsx` (новые) | экран просмотра |
| `src/components/viewer/file-viewer-host.tsx` (новый) | подписка, история, ленивый импорт экрана |
| `src/app/(app)/layout.tsx` | монтирование хоста |
| `src/components/native/native-links.tsx` | перехват на телефоне/планшете, имя, страница |
| `src/components/ui/doc-facts.tsx`, `personnel/documents-section.tsx`, `fleet/vehicle-documents-section.tsx`, страницы сотрудника и машины | понятные имена |
| `insurance/policy-files.tsx`, `incidents/fine-files.tsx`, `briefings/scan-link.tsx`, `chat/chat-screen.tsx`, `workshop/equipment-files.tsx`, `workshop/invoice-link.tsx`, `marktzugang/restricted-open.tsx` | места «открыть» кодом |
| `src/components/ui/photo-img.tsx`, `src/components/ui/photo-viewer.tsx`, `src/components/personnel/employee-photo-zoom.tsx` (новый), страница сотрудника | фото крупно; «назад» и увеличение в `PhotoViewer` |
| `mobile/ios/App/App/FilePreview.swift` (новый), `MainViewController.swift`, `BiometricLogin.swift`, `App.xcodeproj/project.pbxproj` | QuickLook, замок в своём окне, сборка 8 |
| `mobile/uitests/KWUITests/Runner.swift` | аргументы запуска в шаге `launch` |
| `src/lib/assistant/app-guide.ts`, `mobile/README.md`, `mobile/RELEASE.md`, `mobile/appstore/…`, `docs/OPEN.md` | знание ассистента и документы |

---

### Task 1: Чистые помощники просмотра — тип, страница, увеличение

**Files:**
- Create: `src/lib/viewer/kind.ts`, `src/lib/viewer/kind.test.ts`, `src/lib/viewer/zoom.ts`, `src/lib/viewer/zoom.test.ts`

**Interfaces:**
- Produces:
  - `type ViewerKind = "pdf" | "image"`
  - `viewerKindOfType(type: string | null | undefined): ViewerKind | null` — по MIME без параметров (`"application/pdf; x=1"` → `"pdf"`)
  - `viewerKindOfName(name: string | null | undefined): ViewerKind | null` — по расширению, без учёта регистра
  - `pageFromHash(href: string): number | null` — `#page=N`, целое ≥ 1, иначе `null`
  - `type Zoom = { scale: number; x: number; y: number }`, `type Box = { width: number; height: number }`, `const ZOOM_MIN = 1`, `ZOOM_MAX = 4`, `ZOOM_TAP = 2.5`, `IDENTITY: Zoom`
  - `zoomBy(z: Zoom, factor: number, focal: { x: number; y: number }, view: Box, content: Box): Zoom`
  - `toggleZoom(z: Zoom, focal: { x: number; y: number }, view: Box, content: Box): Zoom`
  - `panBy(z: Zoom, dx: number, dy: number, view: Box, content: Box): Zoom`

- [ ] **Step 1: Write failing tests** — `kind.test.ts`: `viewerKindOfType("application/pdf")==="pdf"`, `("image/jpeg")==="image"`, `("image/heic")===null`, `("application/vnd.ms-powerpoint")===null`, `(null)===null`; `viewerKindOfName("Scan.PDF")==="pdf"`, `("foto.jpeg")==="image"`, `("deck.pptx")===null`, `("noext")===null`; `pageFromHash("https://x/a.pdf?t=1#page=3")===3`, `("…#page=0")===null`, `("…#page=abc")===null`, `("…")===null`. `zoom.test.ts`: `zoomBy(IDENTITY, 10, …).scale===4`; `zoomBy({scale:2,…}, 0.1, …)` → `IDENTITY`; точка под пальцем остаётся на месте (`focal` до и после совпадает в координатах содержимого, точность 1e-6); `toggleZoom(IDENTITY, focal)` → `scale===2.5`, `toggleZoom({scale:2.5…})` → `IDENTITY`; `panBy` не выводит край содержимого внутрь окна (при `scale 2`, окно 400×800, содержимое 400×800: `x ∈ [-400, 0]`, `y ∈ [-800, 0]`); при `scale 1` и содержимом выше окна `panBy` двигает только `y`.
- [ ] **Step 2: Run** `npx vitest run src/lib/viewer/kind.test.ts src/lib/viewer/zoom.test.ts` — FAIL (модулей нет).
- [ ] **Step 3: Implement** оба модуля (чистые, без DOM).
- [ ] **Step 4: Run** те же тесты — PASS.
- [ ] **Step 5: Commit**: `feat(viewer): тип файла, страница из адреса и математика увеличения`.

### Task 2: Где показывать и состояние просмотра

**Files:**
- Create: `src/lib/viewer/where.ts`, `src/lib/viewer/where.test.ts`, `src/lib/viewer/store.ts`, `src/lib/viewer/store.test.ts`

**Interfaces:**
- Consumes: `isMobileDevice`, `isPadDevice` (`src/lib/layout/desktop.ts`), `isNativeApp` (`src/lib/native/bridge.ts`), `ViewerKind` (Task 1).
- Produces:
  - `isPhoneOrTablet(): boolean` — `navigator.userAgentData?.mobile` (true → `"?1"`, false → `"?0"`, нет → `null`) в `isMobileDevice`, иначе `isPadDevice(navigator.userAgent, navigator.maxTouchPoints)`
  - `wantsInPageViewer(): boolean` — `isNativeApp() || isPhoneOrTablet()`
  - `type ViewerState =`
    `| { kind: "closed" }`
    `| { kind: "loading"; seq: number; name: string }`
    `| { kind: "open"; seq: number; name: string; file: File; viewer: ViewerKind; page: number | null }`
    `| { kind: "error"; seq: number; name: string; key: string; refresh: boolean }`
  - `beginViewer(name: string): { seq: number; signal: AbortSignal } | null` — `null`, если хоста нет; новое начало отменяет прежнее (`abort()` его сигнала) — побеждает последнее
  - `showFile(seq: number, file: File, viewer: ViewerKind, page: number | null): boolean`, `showError(seq: number, key: string, refresh?: boolean): boolean` — `false` и ничего не меняют, если `seq` уже не текущий (отменён или заменён)
  - `cancelViewer(): void` — отменяет запрос текущего и закрывает; `closeViewer(seq?: number): void`
  - `getViewerState(): ViewerState`, `subscribeViewer(l: () => void): () => void`, `registerViewerHost(): () => void` (размонтирование последнего хоста = `cancelViewer()`)

- [ ] **Step 1: Write failing tests** — `where.test.ts` (заглушки `navigator`, `Capacitor`): iPhone UA → `true`; Android `Mobile` → `true`; Android без `Mobile` → `true` (планшет); iPadOS «Macintosh» + `maxTouchPoints 5` → `true`; Mac «Macintosh» + `maxTouchPoints 0` → `false`; Windows Chrome с `userAgentData.mobile=false` → `false`; ПК + `Capacitor.isNativePlatform()=true` → `wantsInPageViewer()===true`. `store.test.ts`: без хоста `beginViewer("a.pdf")===null`, состояние `closed`; с хостом — `loading` с именем; второй `beginViewer` → сигнал первого `aborted`, `showFile(первый seq, …)===false`, состояние не тронуто; `showFile(текущий seq, …)` → `open`; `showError` → `error` с `key` и `refresh`; `cancelViewer()` → сигнал `aborted`, `closed`; размонтирование хоста при `loading` → `aborted` и `closed`; подписчик зовётся на каждое изменение.
- [ ] **Step 2: Run** `npx vitest run src/lib/viewer/where.test.ts src/lib/viewer/store.test.ts` — FAIL.
- [ ] **Step 3: Implement** оба модуля; `store.ts` — по образцу состояния в `client.ts` (`set`/`listeners`), счётчик хостов.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit**: `feat(viewer): где показывать просмотр и его состояние`.

### Task 3: Путь «открыть» в загрузчике

**Files:**
- Modify: `src/lib/download/client.ts`
- Test: `src/lib/download/client.test.ts`

**Interfaces:**
- Consumes: Task 1 (`viewerKindOfType`), Task 2 (`wantsInPageViewer`, `beginViewer`, `showFile`, `showError`, `closeViewer`), `hasNativePlugin`, `callNative`.
- Produces:
  - `openFile(url: string, opts?: { name?: string; page?: number | null }): Promise<boolean>` — вне `wantsInPageViewer()` ровно `downloadFile(url, { name })`; хоста нет (`beginViewer` → `null`) — тоже `downloadFile`
  - `openSigned(url: string, name: string | undefined, startedAt?: number, opts?: { page?: number | null }): Promise<boolean>` — вне `wantsInPageViewer()` или без хоста ровно `downloadSigned(url, name, startedAt)`
  - на телефоне/в приложении: `beginViewer(name)` → запрос с его `signal` (плашки выгрузок и их защиту НЕ трогает) → ошибка → `showError(seq, key, refresh)` → успех → `presentFile(file, { page, seq })`; отменённый запрос молчит
  - `presentFile(file: File, opts: { page?: number | null; seq: number }): Promise<void>` — порядок § 6.2 спека: плагин `FilePreview` (просмотр сайта закрывается, когда плагин показал файл); отказ → `showFile`, если тип по силам сайту, иначе `closeViewer(seq)` + `shareNative`; тип сайта → `showFile`; иначе `closeViewer(seq)` + `deliverFile`
  - коды ошибок: ответ Storage (адрес `/storage/v1/object/`) 400/401/403 → `viewerLinkExpired` с `refresh: true`; прочее — как `errorKey` сейчас
  - `shareFile(file: File): Promise<void>` (приложение — нативное меню, иначе `navigator.share`), `saveFile(file: File): void` (`a[download]`), `canShareFile(file: File): boolean`, `canSaveFile(): boolean` (не приложение и не iOS-ярлык «Домой»)
  - Внутри: общий `fetchToFile(url, { name, signal })` для `downloadFile` и `openFile` (ответ-JSON `{ url, fileName }`); `previewNative(file): Promise<boolean>` — Filesystem в `CACHE` (путь как у `shareNative`) → `callNative("FilePreview", "open", { uri, title: file.name })`
  - `shareNative` удаляет свой файл (`Filesystem.deleteFile`, `CACHE`), когда меню закрылось (успех или отмена); `sweepNativeDownloads(): Promise<void>` — `Filesystem.rmdir({ path: "downloads", directory: "CACHE", recursive: true })`, ошибки молча (папки нет); зовётся один раз из `NativeLinks` при монтировании в приложении (Task 7)
  - `withExtension(name, type)`: расширение есть, только если оно из известных (`EXT_BY_TYPE` + `jpeg`, `heic`, `heif`, `doc`, `ppt`, `pptx`, `xls`); известное, но чужое для типа (`.heic` у `image/jpeg`) — заменяется; иначе дописывается
  - `nameFromUrl` срезает префикс `/^\d{10,}-[0-9a-f]{8}-/`

- [ ] **Step 1: Write failing tests** (в `client.test.ts`, новые `describe`):
  - «ПК: openSigned скачивает как downloadSigned» — `fetch` отдаёт PDF, `a.click` вызван, `getDownloadState()` всё время `idle`, `beginViewer` не звался.
  - «приложение с FilePreview: файл в кэш и в системный просмотр» — `nativePromise` получил `("Filesystem","writeFile",…)`, затем `("FilePreview","open",{ uri, title: "Sotrudniki.pdf" })`; `Share` не звался; просмотр сайта `closed`.
  - «FilePreview отказал, PDF → просмотрщик сайта»; «… отказал, .pptx → Share».
  - «ссылка на страницу 3 в приложении с FilePreview → просмотрщик сайта» — `open` с `page 3`, `FilePreview` не звался.
  - «приложение без FilePreview, PDF → просмотрщик сайта»; «… .pptx → Share, как сейчас».
  - «телефон в браузере, картинка → просмотрщик сайта; хоста нет → downloadFile (как сейчас)».
  - «два быстрых openFile — первый запрос отменён (`signal.aborted`), показан второй файл».
  - «openFile во время долгой выгрузки — выгрузка продолжает `busy`, просмотр открылся, плашка выгрузки не тронута».
  - «cancelViewer во время запроса — `presentFile` не звался, `Share` не звался».
  - «Storage ответил 400 → `error` с `viewerLinkExpired`, `refresh: true`»; «403 от `/api` → `dlErrNoRight`».
  - «shareNative удаляет файл после меню»; «sweepNativeDownloads зовёт rmdir и молчит при ошибке».
  - `withExtension("Anhörungsbogen 12.03.2026", "application/pdf") === "Anhörungsbogen 12.03.2026.pdf"`; `("IMG_0123.HEIC", "image/jpeg") === "IMG_0123.jpg"`; `("Scan.pdf", "application/pdf") === "Scan.pdf"`; `("foto.jpeg", "image/jpeg") === "foto.jpeg"`.
  - «имя по адресу без технического префикса» — `https://x.supabase.co/storage/v1/object/sign/documents/org/employee-docs/e/1732712345678-ab12cd34-scan.pdf?token=1` → `File.name === "scan.pdf"`.
- [ ] **Step 2: Run** `npx vitest run src/lib/download/client.test.ts` — новые FAIL, старые PASS.
- [ ] **Step 3: Implement** в `client.ts`; `deliverFile`, `downloadFile`, `downloadSigned` для существующих вызовов ведут себя как раньше.
- [ ] **Step 4: Run** — все PASS.
- [ ] **Step 5: Commit**: `feat(download): путь «открыть» — системный просмотр, просмотрщик сайта, прежний путь`.

### Task 4: PDF по требованию

**Files:**
- Create: `src/lib/viewer/pdf.ts`, `src/lib/viewer/pdf.test.ts`

**Interfaces:**
- Produces:
  - `renderWidth(cssWidth: number, dpr: number, pageW: number, pageH: number): number` — цель `cssWidth × dpr × 2`, не больше 4096 и так, чтобы `w × h ≤ 16_777_216` (`h = w × pageH / pageW`)
  - `type PdfDoc = { pageCount: number; pageSize(n: number): Promise<{ width: number; height: number }>; renderPage(n: number, pixelWidth: number): Promise<Blob>; destroy(): Promise<void> }`
  - `openPdf(bytes: ArrayBuffer): Promise<PdfDoc>` — динамический `import("pdfjs-dist/legacy/build/pdf.mjs")`; воркер один на вкладку: `new Worker(new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url), { type: "module" })` → `GlobalWorkerOptions.workerPort`; `getDocument({ data, isEvalSupported: false, enableXfa: false })`; страница → холст → `toBlob("image/jpeg", 0.9)` → холст обнуляется (`width = height = 0`)

- [ ] **Step 1: Write failing tests** — `renderWidth(390, 3, 595, 842) === 2340`; `renderWidth(1366, 2, 595, 842)` ≤ 4096 и `w*h ≤ 16_777_216`; очень высокая страница `renderWidth(390, 3, 595, 20000)` — площадь в пределе. `openPdf` с `vi.mock("pdfjs-dist/legacy/build/pdf.mjs")`: `getDocument` получил `isEvalSupported: false` и байты; `pageCount` = `numPages`; `destroy` вызывает `loadingTask.destroy`.
- [ ] **Step 2: Run** `npx vitest run src/lib/viewer/pdf.test.ts` — FAIL.
- [ ] **Step 3: Implement** `pdf.ts` (холст создаётся через `document.createElement("canvas")`; в тестах подменяется).
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Проверка сборки** `npm run build` — без ошибок; в `.next/static` есть отдельный чанк воркера pdf.js; основной чанк оболочки страниц не вырос (сравнить размер `.next/static/chunks/app/(app)/layout-*.js` до и после — разница только на хост из Task 6, pdf.js в нём нет).
- [ ] **Step 6: Commit**: `feat(viewer): pdf.js по требованию — страница в картинку в пределах холста iOS`.

### Task 5: Экран просмотра

**Files:**
- Create: `src/components/viewer/file-viewer.tsx`, `src/components/viewer/zoom-pane.tsx`, `src/components/viewer/pdf-pane.tsx`, `src/components/viewer/file-viewer.test.tsx`
- Modify: `src/lib/i18n/messages.ts` (через `npm run i18n:add`)

**Interfaces:**
- Consumes: Task 1 (`zoomBy`, `toggleZoom`, `panBy`), Task 2 (`ViewerState`), Task 3 (`shareFile`, `saveFile`, `canShareFile`, `canSaveFile`), Task 4 (`openPdf`, `renderWidth`), ключи `photoClose`, `rptPageOf`.
- Produces: `FileViewer(props: { state: Exclude<ViewerState, { kind: "closed" }>; onClose: () => void; onRefresh: () => void }): JSX.Element` (портал в `document.body`, `role="dialog"`, `aria-modal`, `aria-label` = имя файла, слой `z-[96]`, на время показа `inert` на `.app-root` — как `ModalInert`); `ZoomPane` — общий, им же пользуется `PhotoViewer` (Task 9): `ZoomPane(props: { children: ReactNode; contentSize: Box | null; onZoomSettled?: (scale: number) => void }): JSX.Element` (`touch-action: none` внутри — страница под ним не масштабируется).

- [ ] **Step 1: Ключи** (6 языков):
  ```bash
  npm run i18n:add -- viewerShare "Teilen" "Поделиться" "Distribuie" "Share" "Paylaş" "Udostępnij"
  npm run i18n:add -- viewerDownload "Herunterladen" "Скачать" "Descarcă" "Download" "İndir" "Pobierz"
  npm run i18n:add -- viewerCantShow "Die Datei lässt sich hier nicht anzeigen." "Не получилось показать файл." "Fișierul nu poate fi afișat aici." "The file can't be shown here." "Dosya burada gösterilemiyor." "Nie udało się wyświetlić pliku."
  npm run i18n:add -- viewerLoading "Wird geöffnet…" "Открываю…" "Se deschide…" "Opening…" "Açılıyor…" "Otwieranie…"
  npm run i18n:add -- viewerLinkExpired "Der Link zur Datei ist abgelaufen. Bitte Seite neu laden." "Ссылка на файл устарела — обнови страницу." "Linkul către fișier a expirat. Reîncarcă pagina." "The link to the file has expired. Please reload the page." "Dosya bağlantısının süresi doldu. Sayfayı yenile." "Link do pliku wygasł. Odśwież stronę."
  npm run i18n:add -- viewerRefresh "Neu laden" "Обновить" "Reîncarcă" "Reload" "Yenile" "Odśwież"
  ```
- [ ] **Step 2: Write failing tests** (`file-viewer.test.tsx`, `openPdf` и функции Task 3 подменены):
  - `loading` → имя файла, «Открываю…», ✕ зовёт `onClose`;
  - `error` с `viewerLinkExpired`, `refresh: true` → текст и «Обновить» → `onRefresh`; `error` с `dlErrNoRight` → текст без «Обновить»;
  - картинка → `img` с `blob:`-адресом, имя файла в шапке; ✕ и Esc зовут `onClose`;
  - «Поделиться» есть, когда `canShareFile` → `true`, нажатие зовёт `shareFile(file)`, пока промис не решён — кнопка `aria-busy` и не нажимается; отказ — текст ошибки в самом просмотре; «Скачать» есть только при `canSaveFile()`;
  - PDF из 3 страниц → «Стр. 1 из 3», три места под страницы, отрисовывается первая;
  - `page: 2` → прокрутка к странице 2 (`scrollIntoView` подменён); `page: 99` при 3 страницах → страница 3;
  - `openPdf` реджектит → «Не получилось показать файл.» и кнопки «Поделиться»/«Скачать» по среде; пустого экрана нет;
  - `img` `onError` → тот же текст и кнопки;
  - двойное касание по картинке меняет `transform` на `scale(2.5)` и обратно;
  - пока открыт — у `.app-root` атрибут `inert`, после закрытия — нет;
  - ярлык iPhone «Домой» (`navigator.standalone = true`, UA iPhone): свайп от левого края (≤ 24 px, вправо ≥ 80 px) зовёт `onClose`; в приложении (`Capacitor`) — не зовёт (там свайп делает WebKit).
- [ ] **Step 3: Run** `npx vitest run src/components/viewer/file-viewer.test.tsx` — FAIL.
- [ ] **Step 4: Implement** три компонента: шапка с учётом `env(safe-area-inset-top)`, кнопки ≥ 44 px, тёмный фон как у `PhotoViewer`; PDF — ленивые страницы (видимая и соседние, `IntersectionObserver`), картинки страниц по `renderWidth(ширина колонки, devicePixelRatio, …)`, колонка не шире 1000 px; смена ширины (поворот, Split View) — перерисовка под новую ширину с сохранением страницы и сбросом увеличения; `onZoomSettled(scale ≥ 2)` — видимая страница перерисовывается под `scale` (в пределах `renderWidth`); `blob:`-адреса отзываются при закрытии; при `scale 1` страницы листаются обычной прокруткой; блокировка прокрутки `body` на время показа (как `PhotoViewer`).
- [ ] **Step 5: Run** тест — PASS; `npm run test:run -- src/lib/i18n` — паритет и ключи PASS.
- [ ] **Step 6: Commit**: `feat(viewer): экран просмотра — фото и PDF, увеличение, «Поделиться» и «Скачать»`.

### Task 6: Хост просмотра, история «назад», подключение в оболочке

**Files:**
- Create: `src/components/viewer/file-viewer-host.tsx`, `src/components/viewer/file-viewer-host.test.tsx`
- Modify: `src/app/(app)/layout.tsx` (рядом с `<DownloadHost />`)

**Interfaces:**
- Consumes: Task 2 (`registerViewerHost`, `subscribeViewer`, `getViewerState`, `cancelViewer`, `closeViewer`), Task 5 (`FileViewer` — ленивым импортом `next/dynamic` с `ssr: false` или `React.lazy`).
- Produces: `FileViewerHost(): JSX.Element | null`.

- [ ] **Step 1: Write failing tests**: монтирование регистрирует хост (после размонтирования `beginViewer` → `null`); переход из `closed` в `loading` кладёт запись `history.pushState({ kwViewer: seq }, "", location.href)`, переход `loading` → `open` того же `seq` второй записи не кладёт; `popstate` во время `loading` → `cancelViewer()` (сигнал `aborted`), `location.href` прежний; ✕ зовёт `history.back()` (подменён), после `popstate` — `closed`; смена `usePathname()` → `cancelViewer()` без `history.back()`; закрытие кодом (`closeViewer(seq)` из `presentFile`, когда файл ушёл в системный просмотр) снимает свою запись истории (`history.back()`), но только если она сверху (`history.state?.kwViewer === seq`); «Обновить» в ошибке → `router.refresh()` и закрытие.
- [ ] **Step 2: Run** `npx vitest run src/components/viewer/file-viewer-host.test.tsx` — FAIL.
- [ ] **Step 3: Implement** хост и вставку в `(app)/layout.tsx`.
- [ ] **Step 4: Run** — PASS; `npx vitest run src/components/layout` — журнал истории и `use-leave` не сломаны.
- [ ] **Step 5: Commit**: `feat(viewer): хост в оболочке — «назад» закрывает просмотр`.

### Task 7: Перехватчик ссылок на телефоне и планшете

**Files:**
- Modify: `src/components/native/native-links.tsx`
- Test: `src/components/native/native-links.test.tsx`

**Interfaces:**
- Consumes: Task 1 (`viewerKindOfName`, `pageFromHash`), Task 2 (`isPhoneOrTablet`), Task 3 (`openFile`, `sweepNativeDownloads`).
- Produces: `interceptPlan(input: { native: boolean; phone: boolean; url: URL; origin: string; fileName: string | null }): { action: "open"; href: string; name?: string; page: number | null } | { action: "assign"; href: string } | { action: "none" }` — чистая таблица § 6.3 спека; тип для решения на телефоне — по расширению ПУТИ ссылки (последний сегмент `url.pathname`), не по `fileName`; `NativeLinks` её исполняет (`open` → `openFile(href, { name, page })`) и в приложении один раз при монтировании зовёт `sweepNativeDownloads()`.

- [ ] **Step 1: Write failing tests** — таблица `interceptPlan`: приложение — свой `/api/…?view=1` → `open` без `view`; хранилище `.pptx` → `open`; своя страница → `assign`; чужой сайт → `none`. Телефон в браузере — хранилище `.pdf` → `open`; `.jpg` → `open`; `.pptx` → `none`; без расширения → `none`; `/api/…?view=1` → `open`; своя страница → `none`; хранилище `…-scan.pdf` с `fileName "Police 2026"` (без расширения) → `open` с `name "Police 2026"`. ПК — всё `none`. `data-file-name="Führerschein – A – B.pdf"` → `name`; `#page=4` → `page 4`. Плюс тест `NativeLinks`: на телефоне (UA iPhone, без `Capacitor`) клик по ссылке хранилища на PDF — `defaultPrevented` и вызван `openFile`; на ПК — не тронут; в приложении при монтировании вызван `sweepNativeDownloads` ровно раз.
- [ ] **Step 2: Run** `npx vitest run src/components/native/native-links.test.tsx` — новые FAIL.
- [ ] **Step 3: Implement**; комментарий в шапке файла — про телефон/планшет и «решаем до скачивания» (вкладку после `await` не открыть).
- [ ] **Step 4: Run** — PASS (старые тесты приложения тоже).
- [ ] **Step 5: Commit**: `feat(native-links): файлы на телефоне и планшете — в просмотр, прочее как было`.

### Task 8: Места «открыть» — имена и кнопки

**Files:**
- Modify: `src/lib/export/file-name.ts` (+ тест рядом), Create: `src/lib/export/doc-file-name.ts`, `src/lib/export/doc-file-name.test.ts`
- Modify: `src/components/ui/doc-facts.tsx`, `src/components/personnel/documents-section.tsx`, `src/components/fleet/vehicle-documents-section.tsx`, `src/app/(app)/employees/[id]/page.tsx`, `src/app/(app)/fleet/[id]/page.tsx` (оба вызова `VehicleDocumentsSection`, строки ≈ 526 и ≈ 1025), `src/components/insurance/policy-files.tsx`, `src/components/incidents/fine-files.tsx`, `src/components/briefings/scan-link.tsx`, `src/components/chat/chat-screen.tsx` (`download`), `src/components/workshop/equipment-files.tsx`, `src/components/workshop/invoice-link.tsx`, `src/components/marktzugang/restricted-open.tsx`

**Interfaces:**
- Consumes: Task 2 (`wantsInPageViewer`), Task 3 (`openFile`, `openSigned`).
- Produces:
  - `ExportFileNameInput` получает вариант `{ undated: true }` — части даты нет
  - `EMPLOYEE_DOC_WHAT_DE: Record<DocumentType, string>` = `{ contract: "Arbeitsvertrag", drivers_license: "Führerschein", insurance: "Versicherung", other: "Dokument" }`
  - `VEHICLE_DOC_WHAT_DE: Record<VehicleDocumentType, string>` = `{ registration: "Zulassungsbescheinigung", accounting_control: "Buchhaltung", insurance: "Versicherung", tuv_hu: "HU-TÜV", leasing: "Leasingvertrag", warranty: "Werksgarantie", maintenance_package: "Wartungspaket", other: "Dokument" }`
  - `docWhat(kind: "employee" | "vehicle", docType: string, filePath: string): string` — немецкое «Что»; у `other` — читаемая часть имени объекта (`filePath` без префикса `‹цифры›-‹8 знаков›-` и расширения, «_» → пробел, схлопнуть пробелы), если в ней ≥ 3 латинские буквы, иначе `"Dokument"`
  - `docFileName(input: { what: string; subject: string; company: string; filePath: string; issuedOn: string | null }): string` — расширение из `filePath` в нижнем регистре; `issuedOn` есть → часть даты (`date`), нет → `undated`
  - `DocFacts` — новый проп `fileName?: string` → `data-file-name` у ссылки; `DocumentsSection` и `VehicleDocumentsSection` — пропы `fileSubject: string`, `fileCompany: string`

- [ ] **Step 1: Write failing tests** — `doc-file-name.test.ts`: `docFileName({ what: "Führerschein", subject: "Max Mustermann", company: "Sigma Spedition GmbH", filePath: "o/employee-docs/e/1732712345678-ab12cd34-F_hrerschein.PDF", issuedOn: "2019-05-12" }) === "Führerschein – Max Mustermann – Sigma Spedition GmbH – 12.05.2019.pdf"`; без `issuedOn` — без даты; слэш в предмете → дефис; `docWhat("employee", "other", "o/employee-docs/e/1732712345678-ab12cd34-Aufenthaltstitel.pdf") === "Aufenthaltstitel"`; `docWhat("employee", "other", "…-ab12cd34-_____.pdf") === "Dokument"`; `docWhat("vehicle", "tuv_hu", …) === "HU-TÜV"`; `exportFileName({ what: "X", company: "C", undated: true, ext: "pdf" }) === "X – C.pdf"`. Тест `ScanLink` (новый `scan-link.test.tsx`): на ПК PDF — `DownloadLink` (вызван `downloadFile`), фото — `PhotoViewer`; на телефоне оба — `openFile(url, { name })`. Тест `MaRestrictedOpen` (новый): на ПК — `window.open`, в приложении и на телефоне — `openSigned`. Подпись кнопки файла в чате: на ПК прежняя («Скачать»), в приложении и на телефоне — «Открыть» (после монтирования, без расхождения гидратации).
- [ ] **Step 2: Run** `npx vitest run src/lib/export src/components/briefings/scan-link.test.tsx src/components/marktzugang` — FAIL.
- [ ] **Step 3: Implement**: имена — страницы считают `fileCompany = fileCompanyLabel(session)`, `fileSubject` = `e.full_name` / номер машины, `issuedOn` — `issued_on` строки (есть и у `EmployeeDocument`, и у `VehicleDocument`); `policy-files`/`fine-files` — `data-file-name={f.title}` только когда `title` есть (расширение потом поставит тип файла; путь хранилища в атрибут не класть — в нём префикс и «_»); чат, оборудование, счёт — `downloadSigned` → `openSigned` (на ПК он и есть `downloadSigned`); подпись файла в чате — `docOpenFile` («Открыть»), если его перевод на всех 6 языках — простое «открыть», иначе новый ключ через `i18n:add`; `ScanLink` и `MaRestrictedOpen` — ветка `wantsInPageViewer()`, ПК-ветка без изменений.
- [ ] **Step 4: Run** те же тесты — PASS; `npx tsc --noEmit` — без ошибок.
- [ ] **Step 5: Commit**: `feat(viewer): все места «открыть» — понятные немецкие имена и просмотр на телефоне`.

### Task 9: Фото сотрудника крупно

**Files:**
- Modify: `src/components/ui/photo-img.tsx` (необязательный `onBroken?: () => void`), `src/components/ui/photo-viewer.tsx` (история и `ZoomPane`), `src/app/(app)/employees/[id]/page.tsx` (шапка, ≈ строка 1575)
- Create: `src/components/personnel/employee-photo-zoom.tsx`, `src/components/personnel/employee-photo-zoom.test.tsx`, `src/components/ui/photo-viewer.test.tsx`

**Interfaces:**
- Consumes: Task 5 (`ZoomPane`).
- Produces: `PhotoViewer` — те же пропы (`urls`, `startIndex`, `onClose`); при показе кладёт запись `history.pushState({ kwPhoto: true }, "", location.href)`, `popstate` → `onClose()`, ✕/Esc/чёрное поле → `history.back()`; снимок — внутри `ZoomPane`; листание стрелками и свайпом — только при увеличении 1 (при увеличении палец двигает снимок). `EmployeePhotoZoom(props: { src: string; name: string; seed: string }): JSX.Element` — кнопка (`aria-label` = `t("photoOpen")`) с `PhotoImg` `size-24 rounded-full`, нажатие → `PhotoViewer urls={[src]}`; фото не загрузилось → `InitialsAvatar` без кнопки.

- [ ] **Step 1: Write failing tests**: `photo-viewer.test.tsx` — открытие кладёт запись истории; `popstate` зовёт `onClose` и адрес прежний; ✕ зовёт `history.back()`; двойное касание → `scale(2.5)`, при увеличении свайп не листает. `employee-photo-zoom.test.tsx` — нажатие открывает диалог с `img src` тем же адресом; ✕ закрывает; после `onError` у фото — инициалы и кнопки нет.
- [ ] **Step 2: Run** `npx vitest run src/components/ui/photo-viewer.test.tsx src/components/personnel/employee-photo-zoom.test.tsx` — FAIL.
- [ ] **Step 3: Implement** `PhotoViewer`, `EmployeePhotoZoom` и замену в шапке карточки (без фото — прежние инициалы, кнопки нет).
- [ ] **Step 4: Run** — PASS; `npx vitest run src/components/ui src/components/fleet src/components/briefings` — прежние тесты мест с `PhotoViewer` (мастера передачи и замены, сканы) PASS.
- [ ] **Step 5: Commit**: `feat(personnel): фото сотрудника крупно по нажатию`.

### Task 10: Плагин `FilePreview` в оболочке iOS

**Files:**
- Create: `mobile/ios/App/App/FilePreview.swift`
- Modify: `mobile/ios/App/App/MainViewController.swift` (`capacitorDidLoad`), `mobile/ios/App/App.xcodeproj/project.pbxproj` (четыре записи, как у `BiometricLogin.swift`: `PBXBuildFile`, `PBXFileReference`, группа, Sources; ID по образцу `4B5E1A002F00000000000403`/`…404`), `mobile/ios/App/App/AppDelegate.swift` (только Step 1а)

**Interfaces:**
- Produces (JS): `FilePreview.open({ uri: string; title?: string }) → {}`; отказы `"invalid"` (не `file://` или вне Caches), `"missing"`, `"unsupported"` (`QLPreviewController.canPreview` = false).
- Swift: `@objc(FilePreviewPlugin) public class FilePreviewPlugin: CAPPlugin, CAPBridgedPlugin` (`jsName = "FilePreview"`); `static func isAllowedCacheFile(_ url: URL, caches: URL) -> Bool` — оба пути через `resolvingSymlinksInPath().standardizedFileURL`, префикс с `/` на конце.

- [ ] **Step 1: Implement**: показ `QLPreviewController` модально от `bridge?.viewController` в `DispatchQueue.main`, `resolve` после показа; источник данных — один элемент с `previewItemTitle = title ?? имя файла`; сеанс держится сильной ссылкой до `previewControllerDidDismiss`, там файл удаляется (`try? FileManager.default.removeItem`); пометки выключены (делегат не включает редактирование); регистрация `bridge?.registerPluginInstance(FilePreviewPlugin())` рядом с `BiometricLoginPlugin`.
- [ ] **Step 1а — только если владелец одобрил поворот (карточка «Поворот документа…»):** `AppDelegate.application(_:supportedInterfaceOrientationsFor:)` — на iPhone `.portrait`, пока системный просмотр не показан, и `.allButUpsideDown`, пока показан (флаг ставит `FilePreviewPlugin` при показе и снимает в `previewControllerDidDismiss`, затем `setNeedsUpdateOfSupportedInterfaceOrientations()` на iOS 16+ / `UIViewController.attemptRotationToDeviceOrientation()` раньше); iPad — как в `Info.plist`; сам `Info.plist` не меняется (запуск остаётся портретным); `MainViewController` и окно крышки на iPhone — `.portrait`.
- [ ] **Step 2: Build**:
  ```bash
  cd mobile && npm ci && npx cap sync ios && cd ..
  CFFIXED_USER_HOME='/Users/ruslan/Projects/kepwise/.outpost-xcode/home' xcodebuild -IDEPackageSupportDisableManifestSandbox=YES -project mobile/ios/App/App.xcodeproj -scheme App -configuration Debug -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' -derivedDataPath '/Users/ruslan/Projects/kepwise/.outpost-xcode/dd' -clonedSourcePackagesDirPath '/Users/ruslan/Projects/kepwise/.outpost-xcode/spm-src' -packageCachePath '/Users/ruslan/Projects/kepwise/.outpost-xcode/pkgcache' CODE_SIGNING_ALLOWED=NO CODE_SIGN_IDENTITY= CODE_SIGNING_REQUIRED=NO build
  ```
  Expected: `** BUILD SUCCEEDED **`, без новых предупреждений в `FilePreview.swift`.
  Если `cap sync` упирается в сеть (песочница пускает только registry.npmjs.org) — сказать, какой адрес нужен, и спросить владельца карточкой.
- [ ] **Step 3: Commit**: `feat(ios): FilePreview — системный просмотр файлов (QuickLook)`.

### Task 11: Замок Face ID в своём окне

**Files:**
- Modify: `mobile/ios/App/App/BiometricLogin.swift` (класс `LockCover`)

**Interfaces:**
- Produces: поведение — крышка в отдельном `UIWindow` (`windowLevel = .alert + 1`, корневой контроллер с прозрачным видом, светлая строка состояния, на iPhone — только портрет); `install()` создаёт/показывает окно в сцене окна приложения, делает его key (клавиатура, в т.ч. внешняя, и VoiceOver — только у крышки), гасит ввод в окне приложения (`endEditing(true)`), объявляет экран VoiceOver; `hide()` прячет окно и возвращает key окну приложения (`makeKey()`), после чего поле страницы снова принимает ввод; `hostWindow()` → `appWindow()` — окно сцены, не являющееся окном крышки (иначе крышка, став key, нашла бы сама себя); `signOutTapped()` и `unlock(_:)` перед `hide()` закрывают всё показанное поверх страницы (`appWindow()?.rootViewController?.dismiss(animated: false)`); успешный Face ID ничего не закрывает.

- [ ] **Step 1: Implement**; поведение размытия, проверки, «Повторить», тексты, `LOCK_AFTER`, холодный старт (`viewDidLoad` → `SceneDelegate.install()`) — прежние.
- [ ] **Step 2: Build** — команда Task 10 Step 2, `** BUILD SUCCEEDED **`.
- [ ] **Step 3: Commit**: `fix(ios): замок Face ID поверх всего — ни просмотр, ни «Поделиться» не встают над ним`.

### Task 12: Проверка оболочки в симуляторе

**Files:**
- Modify: `mobile/uitests/KWUITests/Runner.swift` (шаг `launch` принимает `args: [String]` → `app.launchArguments`), `mobile/uitests/README.md` (новое поле и способ установки через `.xctestrun`)
- Временное (вне репозитория, `.outpost-xcode/uitest-preview/`): тестовая страница, сценарии, копия бандла

**Interfaces:**
- Consumes: Task 10, Task 11.

- [ ] **Step 1: Тестовая страница** `preview-test.html`: кнопки «PDF» и «Фото» (пишут маленький PDF/JPEG через `Capacitor.Plugins.Filesystem.writeFile` в `CACHE` и зовут `FilePreview.open`), «Поделиться» (`Share.share` файла), режим `?delayed=5` — то же автоматически через 5 с после загрузки. Раздаётся `python3 -m http.server` на свободном порту `127.0.0.1`.
- [ ] **Step 2: Копия бандла** из `.outpost-xcode/dd/Build/Products/Debug-iphonesimulator/App.app` с `server.url = http://localhost:<порт>/preview-test.html`, `cleartext`, ATS — как в `mobile/uitests/install.sh`, но без `simctl`.
- [ ] **Step 3: Прогонщик** `xcodebuild build-for-testing` для `mobile/uitests/KWUITests.xcodeproj` (`-derivedDataPath .outpost-xcode/dd-uitests`); в `.xctestrun` дописать `UITargetAppPath` (копия бандла), `UITargetAppBundleIdentifier = de.kepwise.app` и `EnvironmentVariables` `KW_SCENARIO`, `KW_OUT`.
- [ ] **Step 4: Сценарии** и прогон `xcode_test` (iPhone, затем iPad):
  - (а) «PDF» → `waitFor` QuickLook (кнопка «Готово»/«Done»), `screenshot`, есть кнопка «Поделиться»; «Готово» → страница снова;
  - (б) запуск с `args ["-kw.lock", "YES"]` и `?delayed=5` → крышка (текст замка) → через 6 с `screenshot`: крышка видна, «Готово» QuickLook не нажимается; то же для «Поделиться»;
  - (в) в состоянии (б) — «Выйти» → QuickLook/меню закрыты (`assert absent`);
  - (г) запуск с замком, уход «Домой» и возврат раньше 5 минут → крышка снята, `tapXY` по полю ввода тестовой страницы и `type` → текст в поле (ключ вернулся окну приложения);
  - (д) если поворот одобрен: «Фото» → `rotate landscapeLeft` → снимок повёрнут; «Готово» → `frame` портретный.
  Expected: все шаги `ok`; снимки просмотрены глазами.
- [ ] **Step 5:** если установка через `.xctestrun` в этой среде не работает — записать точную ошибку, сказать владельцу прямо и перенести (а)–(в) в его проверку TestFlight (Task 13, OPEN.md).
- [ ] **Step 6:** убрать временное (`.outpost-xcode/uitest-preview/`, сервер остановлен).
- [ ] **Step 7: Commit**: `test(ios): прогонщик принимает аргументы запуска`.

### Task 13: Знание ассистента, документы, версия

**Files:**
- Modify: `src/lib/assistant/app-guide.ts` (раздел «ОТКРЫТИЕ ДОКУМЕНТОВ В ПРИЛОЖЕНИИ ДЛЯ iPHONE», строки об «Открыть» у выгрузок ≈ 2508–2516, «На Mac … файлы уходят через «Поделиться»»), `mobile/README.md` («Скачивание файлов», таблица файлов — `FilePreview.swift`), `mobile/RELEASE.md` (§ 5; версия 1.0.2 (8)), `mobile/appstore/metadata/{de,ru,ro,en,tr,pl}/release_notes.txt`, `mobile/appstore/review-notes.md`, `mobile/ios/App/App.xcodeproj/project.pbxproj` (`CURRENT_PROJECT_VERSION = 8`, обе конфигурации), `docs/OPEN.md` (вопрос 54 — состав 1.0.2 и проверки (а)–(в), если Task 12 их не прошёл; новая строка — дыра «меню "Поделиться" над замком» в 1.0.1 до выхода 1.0.2)

- [ ] **Step 1:** справочник — кто что видит (таблица § 5 спека простыми словами), «Поделиться»/«Скачать», фото крупно, имена файлов по-немецки; убрать устаревшее «уходят в меню "Поделиться"».
- [ ] **Step 2:** тексты стора 1.0.2 — одной строкой на языке файла, по-человечески («Документы открываются прямо в приложении, „Поделиться“ — кнопкой»), лимиты — `mobile/RELEASE.md` § 7.
- [ ] **Step 3: Run** `npm run test:run` — PASS (сторож справочника, паритет, глоссарий).
- [ ] **Step 4: Commit**: `docs: просмотр документов — справочник ассистента, оболочка 1.0.2 (8), открытые вопросы`.

### Task 14: Итоговая проверка

- [ ] **Step 1:** `npm run lint`, `npx tsc --noEmit`, `npm run test:run` — всё зелёное (при таймаутах на занятом Mac — повтор с `VITEST_MAX_WORKERS=4`).
- [ ] **Step 2: Прод-сборка глазами** (`npm run build && PORT=<свободный> npm run start`, вход по `local-login-without-captcha`, под обычным сотрудником и под кадровиком): во встроенном просмотре Outpost с подменой `navigator.userAgent` на iPhone (выражение на странице; не разрешено — спросить владельца карточкой): документ сотрудника PDF и фото → просмотр, «Стр. 1 из N», увеличение, «Поделиться»/«Скачать», ✕ и «назад»; имя в шапке по-немецки; запароленный PDF → «Не получилось показать файл.»; без подмены (ПК) — ссылка открывается вкладкой, как раньше; фото в шапке карточки → крупно. Снимки — глазами, после — удалить.
- [ ] **Step 3: Ревьюеры по правилам проекта** (параллельно, только чтение): `i18n-parity`, `integration-seams`, `qa-empty-states` (сотрудник без фото, документ без файла), `qa-undo-path` (закрыть просмотр), `security-guard` (перехватчик, плагин, пути кэша) → `qa-verify` по их находкам.
- [ ] **Step 4: Итоговый общий обзор двумя агентами** (самая сильная модель — рискованный код: замок Face ID и пути файлов) по всей ветке против спека; найденное — чинить, перепроверять.
- [ ] **Step 5:** итог владельцу: что сделано, что проверено и чем, что не проверено (живой iPhone и iPad, Mac в режиме «Designed for iPad», TestFlight), что ждёт его (загрузка 1.0.2 и проверка на iPhone, iPad и Mac — строкой в `docs/OPEN.md`, вопрос 54; `/ship` сайта с заметкой «Что нового» — версия выбирается в момент выпуска).
