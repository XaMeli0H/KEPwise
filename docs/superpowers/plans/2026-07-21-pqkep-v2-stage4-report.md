# PQ-KEP v2 · Этап 4 «Отчёт PDF + перестройка Excel» — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** «PQ-KEP Bereitschaftsbericht» — самодостаточный печатный HTML-отчёт (обложка KEPwise → Ampel-статус → Datenblatt-страницы, зеркалящие анкету Eigenerklärungen v15.1) по роуту `/pqkep/report` (+`?download=1`), и перестройка Excel-экспорта по секциям анкеты.

**Architecture:** Паттерн «печатного отчёта» проекта: чистый билдер data→HTML (`src/lib/report/damage-report-html.ts` — образец: инлайн-стили, `@media print`, `.noprint`-кнопки) + route-хэндлер (`src/app/(app)/fleet/[id]/damage/report/[reportId]/route.ts` — образец отдачи, здесь БЕЗ снапшотов/SHA). **Дизайн-эталон — `docs/superpowers/specs/assets/pqkep-report-mockup.html`** (утверждённый пользователем макет: страницы 1–5 постранично, CSS, легенда синее=авто/жёлтое=вручную): билдер обязан воспроизводить его вёрстку и стили максимально близко, адаптируя под реальные данные и печать (страницы = `page-break-after`, A4). Язык отчёта — **немецкий всегда** (в билдере немецкие строки-константы; сверить конвенцию с damage-report-html и следовать ей). § 2a-заметка на стр. 2 в этом этапе НЕ рендерится (появится этапом 5). Данные — существующие query-функции, без новых таблиц/миграций.

**Tech Stack:** RSC route handlers, ExcelJS (`src/lib/export/workbook.ts`: `buildWorkbook`, `xlsxResponse`), `computeReadiness`/`nachweisStatus`/хелперы из `src/lib/pqkep/*`.

**Конвенции:** локальные коммиты БЕЗ push; трейлер `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`; i18n через `npm run i18n:add`; проверки `npx tsc --noEmit && npm run lint && npm run test:run`.

---

### Task 1: Сборщик данных отчёта + чистый билдер HTML (с тестами)

**Files:**
- Create: `src/lib/report/pqkep-report-html.ts` (чистый: data → HTML-строка, без I/O)
- Create: `src/lib/report/pqkep-report-data.ts` (I/O-композер: orgId → PqReportData)
- Test: `src/lib/report/pqkep-report-html.test.ts`

- [ ] **Step 1: Тип данных и композер.** `PqReportData`:

```ts
export type PqReportData = {
  generatedAt: string; // YYYY-MM-DD (Stichtag)
  orgName: string;
  profile: PqCompanyProfile | null;
  readiness: Readiness; // computeReadiness — как на /pqkep (собрать тем же кодом)
  nachweise: {
    docType: PqDocumentType;
    status: NachweisStatus;
    label: string; // '' для одиночных
    issuedOn: string | null;
    validUntil: string | null; // nachweisValidUntil
  }[]; // по одному на (тип,label); порядок PQ_DOCUMENT_TYPES
  driversMissing: { name: string; reason: "missing" | "expired" }[];
  summary: PqKepSummary;
  yearData: PqYearData;
};
```
`getPqReportData(orgId)` в `pqkep-report-data.ts`: `Promise.all(getPqKepSummary, getPqYearData, getPqNachweise, getPqProfile)` + имя организации из сессии/организации (передать orgName параметром из роута — проще: компонуй в роуте `session.organization.name`); сборка `ReadinessInput` — ВЫНЕСИ уже существующую сборку из `src/app/(app)/pqkep/page.tsx` в общий хелпер (например `buildReadinessInput(...)` в `src/lib/pqkep/readiness.ts` — чистая функция; страница и отчёт обязаны считать одинаково; page.tsx перевести на хелпер).

- [ ] **Step 2: Билдер.** `renderPqKepReportHtml(data: PqReportData): string`. Структура и CSS — из эталона `docs/superpowers/specs/assets/pqkep-report-mockup.html` (страницы «Стр. 1–5»), адаптация:
  - обёртки `.plabel`/`.wrap`/телефоны из макета НЕ переносить — только сами `.paper`-страницы; `.paper` вместо `aspect-ratio` получает `min-height: 277mm; width: 210mm; page-break-after: always` + экранный масштаб (`max-width: 100%`) — сверься, как damage-report-html решает экран-vs-печать, и повтори;
  - обложка: кольцо готовности — conic-gradient с реальным `readiness.percent`; 4 чипа: Fuhrpark (`summary.vehicles.total` erfasst), Personal (`summary.employees.total` kategorisiert; если есть unknown — жёлтый чип «N ohne Kategorie»), Nachweise (`ok+not_required` von 10 aktuell; жёлтый/зелёный), Fahrer ohne Ausweis (красный при >0, зелёный «alle Ausweise gültig» при 0);
  - стр. 2 Statusübersicht: плитки (percent / offene Nachweise / Fahrer ohne Ausweis), таблица 10 Nachweise (имя нем. константой — те же названия, что в макете; цикл; статус: дата ✓ / «fällig in N Tagen» / «abgelaufen» / «fehlt — besorgen» / «nicht nötig»), блок «Sofort handeln» из `readiness.tasks` red+yellow (нем. формулировки как в макете) + пофамильно driversMissing; § 2a-заметку НЕ рендерить (этап 5);
  - стр. 3 Datenblatt Unternehmen: поля из `profile` (пустые — прочерк «—»); Auftraggeber = clients.join(", "); Niederlassungen списком или «keine»;
  - стр. 4 Personal-матрица: 7 строк анкеты × years × gesamt/KEP из `yearData.headcounts` (значения с переопределением — класс `manual`, авторасчёт — `auto`; определяется по `yearData.overrides`), + строка «nicht kategorisiert: N» под таблицей при unknown>0; Fahrzeuge bis/ab 3,5t из summary;
  - стр. 5 NU + Umsatz: субподрядчики с оборотами (годы N-1/N), Umsatz-таблица (`euro`-формат `1.234.567 €` — немецкая группировка: `new Intl.NumberFormat("de-DE")`), легенда, подвал;
  - подвал каждой страницы: «Erstellt mit KEPwise am <дата> · Die Einreichung bei pq-kep.de erfolgt durch das Unternehmen · Seite N/5»; на стр. 3-5 приписка «Struktur: Eigenerklärungen 3.1.2_111_v15.1»;
  - экранная панель `.noprint` сверху: кнопки «Drucken / PDF» (`window.print()`) и «Schließen» (`history.back()`) — по образцу damage-report-html.

- [ ] **Step 3: Тесты билдера** (фикстурные данные, проверки на подстроки):

```ts
// src/lib/report/pqkep-report-html.test.ts — smoke-тесты содержимого
// (полный рендер глазами проверяется в Task 3; здесь — что ничего не потерялось).
```
Кейсы: (1) все 5 страниц (`Seite 1/5`…`Seite 5/5`); (2) имя организации и Stichtag на обложке; (3) все 10 немецких названий Nachweise; (4) все 7 строк категорий анкеты (Vollzeitkräfte … Geschäftsführer ausführend tätig); (5) «bis 3,5 Tonnen»/«ab 3,5 Tonnen» с числами из фикстуры; (6) суммы в немецком формате (например `1.120.000 €`); (7) пустой профиль → страница рендерится, поля «—», без исключений; (8) percent из фикстуры присутствует; (9) НЕТ упоминания «§ 2a» (до этапа 5); (10) driversMissing попадают пофамильно.

- [ ] **Step 4:** тесты зелёные; tsc/lint/test:run. **Step 5: Commit** — `feat(pqkep): билдер печатного отчёта Bereitschaftsbericht (данные + HTML + тесты)`.

---

### Task 2: Роут `/pqkep/report` + кнопка на главной + i18n

**Files:**
- Create: `src/app/(app)/pqkep/report/route.ts`
- Modify: `src/app/(app)/pqkep/page.tsx` (кнопка «Отчёт PDF» рядом с Excel)
- i18n: `npm run i18n:add -- pqReportPdf "Bericht (PDF)" "Отчёт (PDF)" "Raport (PDF)" "Report (PDF)" "Rapor (PDF)" "Raport (PDF)"`

- [ ] **Step 1: Роут** — по образцу damage-report route (упрощённо): GET; гард `getSessionContext` + (`isAdmin || hasModuleAccess("compliance")`) → 403; `getPqReportData` → `renderPqKepReportHtml`; `?download=1` → `Content-Disposition: attachment; filename="pqkep-bericht-<дата>.html"`, иначе инлайн `text/html; charset=utf-8`. Сверь заголовки/структуру с образцом.
- [ ] **Step 2: Кнопка.** На `/pqkep` рядом с Excel: `<a href="/pqkep/report" ...>{t(locale, "pqReportPdf")}</a>` тем же стилем. i18n-ключ добавить, паритет-тест.
- [ ] **Step 3:** tsc/lint/test:run. Commit — `feat(pqkep): роут печатного отчёта + кнопка PDF`.

---

### Task 3: Визуальная проверка отчёта (обязательная, придирчивая)

- [ ] dev :3000, Playwright, `eval@kepwise.local`/`kepwise-demo`: открыть `/pqkep/report`;
  1. полностраничный скриншот — сверить ГЛАЗАМИ с эталоном `docs/superpowers/specs/assets/pqkep-report-mockup.html` (открой его рядом в браузере): обложка (тёмная, кольцо, чипы), Ampel-таблица, Datenblatt-страницы, легенда; расхождения — чинить в билдере, не «принять как есть»;
  2. print-эмуляция: `browser_evaluate` → `document.title` + CDP print preview недоступен — минимум: `matchMedia('print')` не проверить, поэтому проверь наличие `@media print` правил и `page-break-after` в исходнике ответа; плюс скриншот при ширине контейнера 210mm;
  3. `?download=1` — заголовок attachment (проверь fetch-ом);
  4. на сеяных данных: кольцо 50%, Sofort handeln — 6 red + 1 yellow, матрица с числами 2024 (12/12 переопределение — жёлтая пометка) и 2025/2026 (авто — синяя), Flink Kurier UG с оборотами, Umsatz `1.120.000 €`.
- [ ] Прибраться (артефакты, вкладки, dev). Мелкие правки — отдельным коммитом `fix(pqkep): доводка отчёта по визуальной сверке` (если были).

---

### Task 4: Перестройка Excel по секциям анкеты

**Files:**
- Modify: `src/app/api/pqkep/export/route.ts`

- [ ] **Step 1.** Вместо одного листа-простыни — листы (через `buildWorkbook`; проверь, поддерживает ли workbook.ts несколько листов — если нет, расширь хелпер БЕЗ слома пяти существующих вызовов: опциональный параметр `sheets: {name, headers, rows}[]`):
  1. «Bereitschaft» — percent, passed/total, задачи списком;
  2. «Stammdaten» — пары ключ-значение профиля;
  3. «Personal» — матрица: строки = 7 категорий (+ unknown при >0), колонки = `<год> gesamt`, `<год> KEP` ×3 года;
  4. «Fahrzeuge & Umsatz» — bis/ab 3,5t; обороты по годам (€, целые);
  5. «Nachunternehmer» — имя, адрес, обороты N-1/N;
  6. «Nachweise» — тип, label, цикл, issued_on, gültig bis, статус;
  7. «Fahrer» — существующий блок Ausweis (total/ok/missing + пофамильно).
  Заголовки листов/колонок — локализованные (существующие ключи + при необходимости 2-3 новых через i18n:add). Значения чисел — числа, не строки.
- [ ] **Step 2.** Скачать файл под eval (fetch с cookie или браузером), открыть парсером (node + exceljs в one-off скрипте в scratchpad) и проверить: 7 листов, матрица содержит переопределённое 12, Nachweise-лист содержит 10+ строк. Одноразовый скрипт удалить.
- [ ] **Step 3:** tsc/lint/test:run + commit — `feat(pqkep): Excel-экспорт по секциям анкеты (7 листов)`.

---

### Task 5: Финал этапа

- [ ] `npm run lint && npm run test:run && npm run build` — зелёные.
- [ ] Обновить `docs/ROADMAP.md`: T7/M11 — отметить «PQ-KEP v2: анкета целиком + реестр Nachweise + отчёт» (короткой строкой в существующем стиле файла).
- [ ] Commit — `docs(roadmap): PQ-KEP v2 этапы 1-4`.

## Вне этапа 4
- § 2a-блок в отчёте и readiness — этап 5 (билдер получит опциональное поле ausweisNotices и заметку на стр. 2).
- Слайд PQ-KEP на лендинге — после этапа 5 (скрины делать с готового отчёта и экрана).
