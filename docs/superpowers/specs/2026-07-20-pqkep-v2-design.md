# PQ-KEP v2 — «центр готовности к преквалификации»

Дата: 2026-07-20. Статус: дизайн одобрен пользователем (отчёт = обложка B + сводка/таблицы C;
экран = S1 «Центр готовности»; скоуп = вся анкета + удобство владельца).
Макеты: артефакт «PQ-KEP: варианты отчёта и экрана» (claude.ai/code/artifact/44965147-fe0f-4fdc-9d4d-1933dad6e1be).

## 1. Цель и позиционирование

KEPwise готовит **полный пакет данных** для преквалификации PQ KEP (pq-kep.de) и держит фирму
в состоянии «готова к проверке»: цифры анкеты собраны автоматически, справки под контролем сроков,
проблемы видны заранее. **KEPwise ничего не подаёт в PQ-KEP** — владелец переносит данные в портал
и подписывает сам (официальный бланк Eigenerklärungen + справки третьих органов заменить нельзя).

Источник структуры: официальные документы PQ KEP (скачаны и прочитаны 2026-07-20):
- Eigenerklärungen **3.1.2_111_v15.1 (20.12.2025)** — стамм-данные, матрица персонала, Nachunternehmer, Fahrzeuge;
- Eigenerklärung Umsätze **3.1.2_112** — обороты;
- Grundlagen **v7.2 (28.05.2025)** — список 10 Nachweise и циклы обновления;
- правовая база: Paketboten-Schutz-Gesetz / § 28e Abs. 3g SGB IV; § 2a SchwarzArbG (Ausweismitführung).

Форма переиздаётся ежегодно → **годы в отчёте вычисляются от текущего года** (N-2, N-1, N),
версия структуры указывается в подвале отчёта («Struktur: 3.1.2_111_v15.1»). Суммы сборов
PQ-Stelle в продукте не показываем (меняются).

## 2. Что уже есть (переиспользуем)

- Модуль `compliance`, роут `/pqkep`, `src/lib/pqkep/{calc,query}.ts` (`isUnderThreshold` N1+M1 ≤3,5т;
  `ausweisValid` null = бессрочный GLS), xlsx-экспорт `/api/pqkep/export` (ExcelJS, `src/lib/export/workbook.ts`).
- Паттерн печатного отчёта: `src/lib/report/damage-report-html.ts` + роут с `?download=1` —
  самодостаточный HTML, печать в PDF браузером.
- Лента напоминаний `src/lib/reminders/query.ts` (+`personal.ts`), Ausweis-просрочка уже в ней.
- `employees.employment_type` (full/part/mini/unknown), `employed_since`, архивация;
  `employee_documents` (ausweis = курьерский пропуск GLS/DPD, не Personalausweis).
- `vehicles.vehicle_class` N1/N2/N3/M1/other → «bis/ab 3,5 t» (истории по годам НЕ нужно:
  анкета спрашивает только текущее количество ТС).

## 3. Решения по продукту

### 3.1 PDF-отчёт (композиция «B-обложка + C»)

Роут `src/app/(app)/pqkep/report/route.ts` (GET, гард `compliance`, `?download=1`),
билдер `src/lib/report/pqkep-report-html.ts` — чистая функция data → self-contained HTML
(инлайн-стили, `@media print`, `.noprint`-кнопки). Страницы:

1. **Обложка** (тёмная, бренд KEPwise): «PQ-KEP Bereitschaftsbericht», фирма, Auftraggeber,
   Stichtag, кольцо готовности + 4 статус-чипа.
2. **Ampel-сводка**: плитки (готовность %, справки offen, водители без Ausweis);
   таблица 10 Nachweise (статус-точка, цикл, дата/срок); блок «Sofort handeln»
   (водители без Ausweis, отсутствующие справки); заметка § 2a с покрытием уведомлений.
3. **Datenblatt-страницы — зеркало анкеты** (порядок и подписи как в бланке):
   Informationen zum Unternehmen + Ansprechpartner + Auftraggeber; матрица
   «jahresdurchschnittlich beschäftigte Personen» 7 категорий × (N-2, N-1, aktuell N) × (gesamt/KEP);
   Nachunternehmer (Name, Anschrift, Umsatz N-1, Umsatz N); Fahrzeuge (bis/ab 3,5 t);
   Gesamtumsatz netto / davon KEP (N-2, N-1, 01.01.N–Stichtag).

Язык документа — **немецкий всегда** (термины анкеты; для переноса в портал и показа проверяющим).
Легенда источников: синим — автоматически из KEPwise, жёлтым — ручной ввод владельца.
Подвал каждой страницы: «Vorbereitet mit KEPwise · Datenstand …» + «Die Einreichung bei
pq-kep.de erfolgt durch das Unternehmen» (юр. позиционирование).

**Excel** (`/api/pqkep/export`) перестраивается: листы = секции анкеты (Stammdaten, Personal-матрица,
Nachunternehmer, Fahrzeuge, Umsatz, Nachweise-статусы) — заголовки локализованные, значения как в PDF.

### 3.2 Экран `/pqkep` — S1 «Центр готовности»

- Главная: кольцо готовности + «N задач», блок «что горит» (красные/жёлтые задачи со ссылками),
  список секций со статусами (Данные фирмы / Персонал по годам / Транспорт / Обороты /
  Справки 8из10 / Уведомления § 2a), кнопки «Отчёт PDF» и «Excel».
- Подстраницы:
  - `/pqkep/profile` — PQ-профиль фирмы (форма, см. 4.1) + статус преквалификации;
  - `/pqkep/data` — матрица персонала по годам (авторасчёт + ручные переопределения,
    просмотр «кто посчитан»), обороты по годам, Nachunternehmer (список + обороты);
  - `/pqkep/documents` — реестр Nachweise: карточки 10 типов со статусом, циклом, датами,
    файлом (загрузка в приватный бакет), историей версий.
- Водители без Ausweis — блок на главной, ссылки в карточки сотрудников (существующий флоу).
- Mobile-first, тёмная тема как в остальном приложении.

### 3.3 Реестр справок (Nachweise) и циклы

Справочник типов и правил — чистая логика `src/lib/pqkep/nachweise.ts` (+ тесты):

| Тип (enum `pq_document_type`) | Документ | Цикл | Warn |
|---|---|---|---|
| `handelsregister` | Handelsregisterauszug | ежегодно | 30 дн |
| `gewerbeanmeldung` | Gewerbeanmeldung | при изменении | — |
| `bnetza` | Anbieterverzeichnis Bundesnetzagentur (§ 4 PostModG) | при изменении | — |
| `ihk` | IHK-Mitgliedsbescheinigung | ежегодно | 30 дн |
| `finanzamt` | Bescheinigung in Steuersachen | ежегодно | 30 дн |
| `krankenkasse` | Unbedenklichkeitsbescheinigung Krankenkasse | **каждые 3 месяца** | 14 дн |
| `bg_verkehr` | Qualifizierte UB der BG Verkehr | до конца действия (`valid_until`) | 30 дн |
| `gzr` | Auszug Gewerbezentralregister | ежегодно | 30 дн |
| `eigenerklaerungen` | Подписанные Eigenerklärungen | ежегодно | 30 дн |
| `gueterkraft_lizenz` | Güterkraftverkehrslizenz | до конца действия | 30 дн |

- Статус: `ok / expiring / expired / missing / not_required` — вычисляется, не хранится.
- `gueterkraft_lizenz` обязательна ⇔ в активном парке есть авто классов N2/N3.
- `krankenkasse`: касс может быть несколько → поле `label` (название кассы), статус по каждой.
- Старые записи не удаляются: новая запись типа замещает по свежести `issued_on`, история остаётся.

### 3.4 Персонал: категории анкеты и среднегодовая численность

- `employment_type` расширяется значениями: `temporary` (vorübergehend), `lent_out` (verliehene),
  `borrowed` (überlassene/entliehene), `managing_director` (Geschäftsführer ausführend tätig).
  Маппинг на строки анкеты 1:1; `unknown` остаётся в enum, но каждый сотрудник с `unknown`
  становится задачей в индексе готовности (в отчёт «unknown» не попадает отдельной строкой —
  сумма показывается с пометкой «не категоризировано: N» в сводке задач).
- `employees.is_kep boolean not null default true` — разрез «gesamt / im Bereich KEP».
- `employees.employed_until date null` — дата увольнения. `archiveEmployee` получает опциональную
  дату увольнения (по умолчанию — дата архивации); `restoreEmployee` очищает `employed_until`.
- **Среднегодовая численность** (чистая функция + тесты): для года Y и категории —
  среднее по месяцам числа сотрудников, у которых `employed_since` ≤ конец месяца и
  (`employed_until` null или ≥ начало месяца; для сотрудников без `employed_until`,
  архивированных до появления поля, — fallback по `archived_at`). Текущий год — по месяцам
  до Stichtag. Отдельно gesamt и is_kep.
- **Переопределения** `pq_headcount_overrides` (год × категория → gesamt/kep, nullable):
  для лет до внедрения KEPwise; в UI ячейка с переопределением помечается.

### 3.5 Уведомления § 2a SchwarzArbG

- Генерация письменного уведомления работнику (Ausweismitführungspflicht) — печатная страница
  по паттерну отчёта, данные сотрудника + текст обязанности; файл-снапшот в бакет.
- Журнал `employee_ausweis_notices` — **append-only** (HGB-принцип): кто, когда, кем уведомлён, файл.
- Кнопка в карточке сотрудника (секция документов); покрытие «уведомлено X из Y водителей» —
  на `/pqkep` и в Ampel-сводке отчёта.

### 3.6 Индекс готовности

Чистая функция `computeReadiness` (calc.ts, тесты): список чек-пунктов
(каждая обязательная справка актуальна; нет водителей без действующего Ausweis; нет `unknown`
категорий; обороты текущего и прошлого года заполнены; профиль заполнен (Rechtsform, адрес,
Ansprechpartner, Auftraggeber); § 2a-покрытие 100%). Готовность = доля пройденных, задачи —
непройденные с severity (red: expired/missing/Ausweis; yellow: expiring/unknown/пробелы данных).

### 3.7 Напоминания

Новые источники в `getReminders`: справка истекает (warn по таблице циклов), справка
истекла/отсутствует (red), включая `gueterkraft_lizenz` при наличии N2/N3. Категория —
`compliance`, маршрутизация на ответственного (расширить `REMINDER_RESPONSIBILITY`,
`ResponsibilityCategory` и `RESPONSIBILITY_CATEGORIES`). Напоминания «отсутствует»
генерируются только при `pq_company_profiles.pq_status ≠ 'none'` — организация, не
подававшаяся на PQ, не получает 10 красных алертов; «истекает/истекла» по уже
загруженным справкам — всегда.
`unknown`-категории и пустые обороты в ленту НЕ идут (только на экране готовности — не шумим).

### 3.8 Права и навигация

- Баг-фикс: добавить `compliance` в `MODULES` (`src/lib/team/module-access.ts`) — сейчас доступ
  к PQ-KEP невозможно выдать не-админу.
- Гарды: страницы — `isAdmin || hasModuleAccess(session,'compliance')`; server actions —
  `requireComplianceAccess()` по образцу `requireFleetAccess`; RLS новых таблиц —
  `current_user_has_module(organization_id, 'compliance')` (модификация — admin-политики как в образцах).
- Данные сотрудников (employment_type, employed_until, is_kep) редактируются существующими
  actions модуля hr — права не меняются.

## 4. Данные (миграция, один файл `<timestamp>_NNN_pqkep_v2.sql`)

Все таблицы: `organization_id uuid references organizations`, индекс по `organization_id`,
`enable row level security`, политики через хелперы, `updated_at` — триггер `set_updated_at()`.

1. **`pq_company_profiles`** (1:1 с организацией, `organization_id unique`):
   `legal_form text`, `hr_registered boolean`, `hr_number text`, `hr_court text`,
   `street text`, `postal_code text`, `city text` (адрес фирмы — источник правды для PQ-документов),
   `homepage text`, `branches jsonb` (список {street, postal_code, city}),
   `clients text[]` (Auftraggeber), `contact_name text`, `contact_function text`,
   `contact_phone text`, `contact_email text`,
   `pq_status text check in ('none','in_progress','listed') default 'none'`,
   `pq_number text`, `pq_listed_since date`.
2. **enum `employment_type`** + `temporary`, `lent_out`, `borrowed`, `managing_director`
   (отдельные `alter type … add value`).
3. **`employees`**: `is_kep boolean not null default true`, `employed_until date`.
4. **`pq_headcount_overrides`**: `year int`, `category employment_type`,
   `total_count int`, `kep_count int` (nullable), `unique (organization_id, year, category)`.
5. **`pq_revenues`**: `year int`, `total_cents bigint`, `kep_cents bigint`,
   `through_date date` (для текущего года), `unique (organization_id, year)`.
6. **`pq_subcontractors`**: `name text`, `address text`, `archived_at timestamptz`
   (архив вместо удаления); **`pq_subcontractor_revenues`**: `subcontractor_id fk`,
   `year int`, `amount_cents bigint`, `unique (subcontractor_id, year)`.
7. **`pq_documents`**: `doc_type pq_document_type` (enum, 10 значений из 3.3), `label text`
   (для нескольких Krankenkassen), `issued_on date not null`, `valid_until date`,
   `file_path text`, `note text`, `created_by uuid`. Записи не удаляются (замещение по свежести);
   удаление — только admin (ошибочная запись).
8. **Storage**: переиспользуем существующий приватный бакет `documents` с ключами
   `<organization_id>/pq/<uuid>-<имя файла>` — политики 008 уже авторизуют по первому
   сегменту пути, изменения storage не нужны.
9. **`employee_ausweis_notices`** (append-only): `employee_id fk`, `notified_on date not null`,
   `notified_by uuid`, `file_path text`. Без update/delete-политик.

Миграция в облако — по конвенции: полный текст пользователю в SQL Editor + проверочный запрос,
до пуша зависимого кода.

## 5. i18n

Все новые строки экранов — через `npm run i18n:add` во все 6 локалей (`de,ru,ro,en,tr,pl`),
паритет-тест обязателен. Названия Nachweise и категорий анкеты в **отчёте** — только немецкие
(юр. термины, имена собственные); в **UI** — немецкий термин + локализованное пояснение.
Локаль — `resolveLocale(session.profile?.locale)`.

## 6. Этапы (вертикальные срезы)

1. **Данные и профиль**: миграция целиком; типы `database.ts`; actions + `/pqkep/profile`,
   `/pqkep/data` (персонал-матрица с авторасчётом/override, обороты, Nachunternehmer);
   чистая логика headcount + тесты; фикс `MODULES`; seed.
2. **Реестр справок**: `/pqkep/documents`, upload в бакет, `nachweise.ts` + тесты,
   источники напоминаний.
3. **Экран S1**: редизайн `/pqkep` (кольцо, задачи, секции), `computeReadiness` + тесты.
4. **Отчёты**: `pqkep-report-html.ts` + роут PDF; перестройка Excel; визуальная проверка
   (скриншот печатной версии). Блок § 2a в Ampel-сводке на этом этапе ещё скрыт.
5. **§ 2a**: генерация уведомления, журнал, покрытие в готовности; включение блока § 2a
   в Ampel-сводку отчёта.

Каждый этап: lint + test:run + build зелёные; UI — реальная визуальная проверка.
Деплой — только по команде пользователя (`/ship`); миграция в облако — руками пользователя до пуша.

## 7. Definition of Done

Владелец открывает `/pqkep`: видит готовность и задачи; чинит задачи (загружает справку,
продлевает Ausweis, категоризирует сотрудников); жмёт «Отчёт PDF» → документ
обложка+сводка+Datenblatt со всеми цифрами анкеты; переносит цифры в портал за ~2 минуты.
Напоминания о справках приходят заранее (Krankenkasse за 14 дней, остальные за 30).
Тесты: headcount, nachweise-статусы, readiness, паритет i18n — зелёные.

## 8. Вне скоупа (осознанно)

- Автозаполнение официального PDF-бланка Eigenerklärungen (форма переиздаётся ежегодно,
  подпись всё равно ручная) — возможное развитие после обратной связи.
- Подстройка терминов под произвольного перевозчика (carrier v0.21) сверх текущего поведения.
- Автоматическая очистка по `retention_until` (общий GDPR-долг проекта, не этой фичи).
- Деклараций-обязательств (стр. 2 бланка) в продукте нет — это подписи владельца; в отчёте
  упоминается только § 2a-покрытие как факт учёта.
