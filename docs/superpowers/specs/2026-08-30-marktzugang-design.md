# Marktzugang — перевод модуля с PQ-KEP на требования PostG

Дата: 2026-08-30 · Ветка: `geneva` · Заменяет: `2026-07-20-pqkep-v2-design.md`

## 1. Зачем

Модуль `/pqkep` был построен под анкету **PQ-KEP** — добровольную преквалификацию,
которую GLS/DPD требуют по договору. Государственное требование при этом закрыто не
было: по новому **Postgesetz** (PostModG, в силе с 19.07.2024) каждый поставщик почтовых
услуг, **включая субподрядчиков**, обязан быть внесён в реестр Bundesnetzagentur
(**Anbieterverzeichnis**).

§ 4 PostG: *«Postdienstleistungen dürfen nur von Anbietern erbracht werden, die in das
Anbieterverzeichnis eingetragen sind.»* Нарушение — Ordnungswidrigkeit, штраф до
**500 000 €**.

Сроки (по состоянию на дату спеки — уже прошли):

| Дата | Что |
|---|---|
| 20.07.2026 | крайний срок подачи заявления |
| 18.08.2026 | конец переходного периода для заявленных по прежнему § 36 PostG |
| 31.03.2027 | до этой даты можно работать без записи в реестре, если заявка подана и принята к рассмотрению (*vorläufige Berechtigung*) |

Решение: модуль переводится на требования закона. Всё, чего закон не требует, удаляется.

## 2. Правовая база — что именно требует § 6 PostG

Это ядро спеки: вся логика модуля выводится отсюда, а не из бланка PQ-KEP.

**Abs. 1 — сведения (данные, не документы):**
персональные данные представителей; наименование, Rechtsform и представители юрлица;
вид и область деятельности; **сведения о заказчиках**.

**Abs. 2 Satz 1 — четыре документа:**
1. Empfangsbescheinigung der Gewerbeanmeldung nach § 15 Abs. 1 GewO
2. актуальная выписка из Schuldnerverzeichnis
3. Bescheinigung in Steuersachen **des Finanzamtes und des Gemeindesteueramtes** (две разные справки)
4. Erklärung über anhängige Straf- und Ermittlungsverfahren

**Abs. 2 Satz 2 — сведения (данные, не документы):**
о производственных средствах, особенно **транспортных средствах**; о **числе занятых
и условиях трудовых договоров**.

**Abs. 3 — документ:**
Führungszeugnis zur Vorlage bei einer Behörde nach § 30 Abs. 5 BZRG.

**Abs. 4 — два маршрута освобождения:**
- **Satz 1:** Erlaubnis nach GüKG либо EU-Gemeinschaftslizenz → освобождает от Abs. 2 и Abs. 3.
- **Satz 2:** *«Absatz 2 Satz 1 und Absatz 3 gelten nicht für Antragsteller, die … über einen
  Zuverlässigkeitsnachweis einer akkreditierten Stelle nach § 9 Absatz 1 verfügen, der nicht
  älter ist als zwölf Monate.»*

Про Abs. 4 Satz 2 важно: PQ-KEP по своим Grundlagen проводится только органами,
аккредитованными DAkkS по DIN EN ISO/IEC 17065. То есть PQ-сертификат почти наверняка и
есть тот самый Zuverlässigkeitsnachweis, заменяющий весь пакет справок. Поэтому он
остаётся в модуле — но как **документ, названный законом**, а не как отдельный PQ-статус.
Формальное подтверждение (что сертификат конкретной PQ-Stelle засчитывается BNetzA по
§ 9 Abs. 1) — открытый вопрос, см. раздел 13.

**Отдельно от PostG:** счётчик Ausweis и журнал письменных уведомлений — это
**§ 2a SchwarzArbG**, самостоятельный закон. Остаётся в модуле без изменений.

**Также из PostG:** поставщик, привлекающий субподрядчиков, обязан регулярно проверять
их Zuverlässigkeit. Список субподрядчиков остаётся; их обороты — нет.

## 3. Решения

### 3.1 Реестр документов: 10 типов → 9

| Тип | Судьба | Основание |
|---|---|---|
| `gewerbeanmeldung` | остаётся | Abs. 2 S. 1 Nr. 1 |
| `finanzamt` | остаётся | Abs. 2 S. 1 Nr. 3 (часть «Finanzamt») |
| `gueterkraft_lizenz` | остаётся | Abs. 4 S. 1 |
| `bnetza` | остаётся | подтверждение из BNetzA (Eingangsbestätigung / Eintragungsbescheid) |
| `schuldnerverzeichnis` | **новый** | Abs. 2 S. 1 Nr. 2 |
| `gemeindesteueramt` | **новый** | Abs. 2 S. 1 Nr. 3 (часть «Gemeindesteueramt») |
| `erklaerung_strafverfahren` | **новый** | Abs. 2 S. 1 Nr. 4 |
| `fuehrungszeugnis` | **новый** | Abs. 3 |
| `zuverlaessigkeitsnachweis` | **новый** | Abs. 4 S. 2 — сюда кладётся PQ-сертификат |
| `handelsregister` | **удаляется** | § 6 называет только Empfangsbescheinigung der Gewerbeanmeldung; Handelsregisterauszug не упомянут |
| `ihk` | **удаляется** | нет в § 6 |
| `krankenkasse` | **удаляется** | нет в § 6 |
| `bg_verkehr` | **удаляется** | нет в § 6 |
| `gzr` (Gewerbezentralregister) | **удаляется** | § 6 Abs. 3 требует Führungszeugnis (BZR), это другой документ |
| `eigenerklaerungen` | **удаляется** | бланк PQ-KEP |

Циклы обновления (`NACHWEIS_RULES`):

| Тип | Цикл | Откуда |
|---|---|---|
| `zuverlaessigkeitsnachweis` | 12 мес | прямо из Abs. 4 S. 2 |
| `gueterkraft_lizenz` | `until_expiry` | дата в самой лицензии |
| `fuehrungszeugnis` | 3 мес | BNetzA принимает свежий Auszug; консервативная конвенция KEPwise |
| `schuldnerverzeichnis` | 12 мес | «aktuelle Auskunft» — конвенция KEPwise |
| `finanzamt`, `gemeindesteueramt` | 12 мес | конвенция KEPwise |
| `gewerbeanmeldung`, `erklaerung_strafverfahren`, `bnetza` | `on_change` | разовые |

Циклы, помеченные «конвенция KEPwise», законом не заданы — это наша периодичность
напоминаний, а не юридический срок. В UI не подавать их как требование закона.

### 3.2 Маршруты освобождения — новая чистая логика

`src/lib/marktzugang/exemptions.ts`, без I/O, с колокейт-тестами:

```
route(docs, today) → "gueterkraft" | "zuverlaessigkeit" | "none"
```

- действует `gueterkraft_lizenz` → `gueterkraft`
- действует `zuverlaessigkeitsnachweis` (issued_on + 12 мес > today) → `zuverlaessigkeit`
- иначе → `none`

Освобождаемый набор одинаков для обоих маршрутов: `gewerbeanmeldung`,
`schuldnerverzeichnis`, `finanzamt`, `gemeindesteueramt`, `erklaerung_strafverfahren`,
`fuehrungszeugnis` → статус `not_required`.

Abs. 4 S. 1 формально освобождает от всего Abs. 2, включая Satz 2. Мы трактуем
**консервативно**: сведения о парке и занятых (Satz 2) остаются обязательными при любом
маршруте. Они всё равно нужны для Abs. 1 и для внутренней пользы, а недосбор данных
опаснее пересбора.

### 3.3 Блок регистрации BNetzA

Колонки добавляются в существующий профиль фирмы (он уже 1:1 с организацией — отдельная
таблица `market_access` из исходного ТЗ была бы вторым 1:1 и дублем):

| Колонка | Тип | Смысл |
|---|---|---|
| `bnetza_status` | enum `ma_registration_status` | `not_submitted` / `submitted` / `provisional` / `registered` / `rejected` |
| `bnetza_applied_on` | date | дата подачи заявления |
| `bnetza_stammnummer` | text | номер дела BNetzA (формат `8XXXXX`) |
| `bnetza_registered_on` | date | дата внесения в реестр |
| `bnetza_provisional_until` | date | конец vorläufige Berechtigung; дефолт-подсказка `2027-03-31`, но поле редактируемое |
| `bnetza_note` | text | заметки |

Удаляются: `pq_status`, `pq_number`, `pq_listed_since` — PQ-статус теперь выражен
документом `zuverlaessigkeitsnachweis` с его датой выдачи.

Полей `license_type` / `license_number` / `license_expiry_date` из исходного ТЗ **не будет**:
GüKG-Erlaubnis и EU-Gemeinschaftslizenz — не «лицензия доступа к рынку», а маршрут
освобождения по Abs. 4 S. 1, и он живёт как документ со своим сроком в общем реестре.
Отдельный алерт «за 60 дней до license_expiry_date» тоже не нужен — механика статусов
`expiring`/`expired` в реестре уже это делает.

### 3.4 Что удаляется

**Таблицы:** `pq_revenues`, `pq_subcontractor_revenues`, `pq_headcount_overrides`.
**Колонка:** `employees.is_kep` (разрез gesamt/KEP — только для анкеты PQ).
**Строки:** записи `pq_documents` шести удаляемых типов.
**Код (~1100 строк):** `src/lib/report/pqkep-report-html.ts` и `-data.ts` (печатный
PQ-отчёт), `src/app/api/pqkep/export/route.ts` (Excel-бланк анкеты), среднегодовой расчёт
численности с переопределениями в `headcount.ts`, секции оборотов на странице данных.

**Остаётся:** субподрядчики (без оборотов), счётчик Ausweis и журнал уведомлений
§ 2a SchwarzArbG, парк по классам M1/N1/N2/N3, численность по категориям занятости,
весь механизм загрузки документов.

Побочные упрощения от удаления `krankenkasse` (единственный тип, у которого могло быть
несколько записей одновременно — по одной на кассу): колонка `ma_documents.label` и
парная логика `latestByTypeAndLabel` / `worstNachweisStatus` больше ни для чего не нужны.
Колонку оставляем (пустая строка по умолчанию, дропать ради этого прод — не стоит), а
логику схлопываем до «свежайшая запись типа». В `documents/page.tsx` пропадают проп
`showLabel` и `bg_verkehr` из `UNTIL_EXPIRY_TYPES` — там остаётся один
`gueterkraft_lizenz`.

Значения `employment_type` (`temporary`, `lent_out`, `borrowed`, `managing_director`)
**не трогаем**: Postgres не умеет удалять значения из enum без пересоздания типа, они
используются HR-модулем и осмысленны для «Bedingungen der Arbeitsverträge» (Abs. 2 S. 2).

### 3.5 Переименование

`/pqkep` → `/marktzugang`; `src/lib/pqkep` → `src/lib/marktzugang`;
`src/components/pqkep` → `src/components/marktzugang`; таблицы `pq_*` → `ma_*`;
i18n-ключи `pq*` → `ma*` (механически, паритет ловит `messages.test.ts`).

Enum `pq_document_type` → `ma_document_type` — не через `alter type … rename`, а
пересозданием (раздел 4, шаг 4): из enum в Postgres нельзя удалить значения, а шесть
типов уходят. Конечное состояние то же, способ другой.

Пути в Supabase Storage (`<org_id>/pq/…`) **не меняются**: пользователю не видны, RLS
авторизует по первому сегменту (`org_id`), а перенос файлов — лишний риск потерять ссылки.
Имена индексов и триггеров после `alter table … rename` остаются старыми — на поведение
не влияет, в миграции об этом стоит комментарий.

## 4. Миграция 076

Номер **076**: 075 занят телематикой в ветке `structure-misha`. При слиянии веток сверить.

Порядок:

1. **Бэкап (делает пользователь до миграции)** — `select` в CSV из SQL Editor:
   `pq_revenues`, `pq_subcontractor_revenues`, `pq_headcount_overrides`,
   `employees(id, is_kep)`, и `pq_documents` шести удаляемых типов **вместе с `file_path`**.
2. Дроп трёх таблиц и колонки `employees.is_kep`.
3. Удаление строк `pq_documents` шести типов. **Файлы в бакете `documents` не удаляем** —
   останутся сиротами; так сканы физически восстановимы по сохранённым `file_path`.
   Плата за хранение пренебрежимо мала, отдельный уборщик — не сейчас.
4. Пересоздание enum: значения из enum в Postgres не удаляются, поэтому
   `create type ma_document_type` с девятью значениями →
   `alter table … alter column doc_type type ma_document_type using doc_type::text::ma_document_type`
   → `drop type pq_document_type`.
5. `create type ma_registration_status`; добавление шести колонок регистрации в профиль;
   удаление `pq_status`, `pq_number`, `pq_listed_since`.
6. `alter table … rename to ma_*` для профиля, субподрядчиков, документов;
   `alter policy … rename` для их политик.
7. RLS: политики переезжают вместе с таблицами, новых объектов, кроме двух enum, нет —
   `enable row level security` уже стоит. Проверить, что после пересоздания enum и
   переименований политики на месте.

Пользователь применяет миграцию в Supabase Dashboard **до** пуша зависимого кода.
Вместе с текстом миграции отдаётся запрос-проверка (не верить «применено» на слово):

```sql
select to_regclass('public.ma_documents'),
       to_regclass('public.pq_documents'),
       (select count(*) from pg_enum e join pg_type t on t.oid=e.enumtypid
        where t.typname='ma_document_type'),
       (select count(*) from information_schema.columns
        where table_name='ma_company_profiles' and column_name like 'bnetza%');
```
Ожидание: `ma_documents` не null, `pq_documents` null, `9`, `6`.

## 5. Чистая логика (`src/lib/marktzugang/`)

| Файл | Что делает | Изменение |
|---|---|---|
| `exemptions.ts` | маршрут § 6 Abs. 4 и набор `not_required` | **новый**, с тестами |
| `nachweise.ts` | циклы, `nachweisValidUntil`, `nachweisStatus` | правка: новый список типов и циклов; `required` теперь приходит из `exemptions` |
| `readiness.ts` | индекс готовности и список задач | правка: убрать `revenueYearsFilled`, добавить статус регистрации BNetzA и маршрут освобождения |
| `headcount.ts` | численность по категориям занятости | резкое упрощение: текущий счёт для Abs. 2 S. 2 вместо среднегодового с переопределениями |
| `calc.ts` | `ausweisValid` (§ 2a SchwarzArbG) | только переезд |
| `query.ts` | чтение из БД | правка под новую схему |

Все `*.ts` в этой папке — без I/O, кроме `query.ts`. Тесты колокейтом (Vitest).

## 6. Server actions

`src/lib/actions/marktzugang.ts` (из `pqkep.ts`): гард `requireComplianceAccess()`
(`getSessionContext` + `hasModuleAccess(session, 'compliance')` с bypass для `admin`),
все записи с `organization_id`, `revalidatePath`. Удаляются экшены оборотов и
переопределений численности; добавляется сохранение полей регистрации BNetzA.
Загрузка/удаление файлов остаётся как есть.

## 7. Страницы

| Маршрут | Содержимое |
|---|---|
| `/marktzugang` | статус регистрации BNetzA (бейдж, Stammnummer, даты, алерты) + кольцо готовности по § 6 + «требует действий» |
| `/marktzugang/profile` | Stammdaten § 6 Abs. 1 (Rechtsform, адрес, филиалы, Auftraggeber, контакт) + поля регистрации |
| `/marktzugang/documents` | 9 типов, загрузка PDF/сканов, история версий, статусы; освобождённые типы гаснут как `not_required` с подписью, каким маршрутом |
| `/marktzugang/subcontractors` | список субподрядчиков (Prüfpflicht по PostG), без оборотов |
| `/marktzugang/report` | печатная шпаргалка § 6 |

Mobile-first, как везде в проекте. Подпись в меню (`app-shell.tsx`) — «Marktzugang»
с локализацией, `/marktzugang` добавляется в список маршрутов модуля.

## 8. Печатная шпаргалка § 6

`src/lib/report/marktzugang-report-html.ts`, HTML под печать (как прежний отчёт), разделы
ровно по структуре § 6, чтобы переносить в онлайн-форму BNetzA сверху вниз:

1. Abs. 1 — реквизиты фирмы, Rechtsform, представители, вид и область деятельности, заказчики
2. Abs. 2 S. 2 — транспортные средства (список с классами) и число занятых по категориям
3. Abs. 2 S. 1 + Abs. 3 — чеклист четырёх документов и Führungszeugnis с датами и статусом
4. Abs. 4 — действующий маршрут освобождения и что он снимает
5. Статус заявления, Stammnummer, даты, срок vorläufige Berechtigung

Отчёт — **шпаргалка для заполнения формы**, не подаваемый документ. Так и подписать
на странице, чтобы не создавать ложного впечатления.

## 9. Напоминания

В `src/lib/reminders/query.ts` (категория ответственности `compliance` уже есть, migration 071):

- истечение `zuverlaessigkeitsnachweis` (12 мес) и `gueterkraft_lizenz` — через общий
  механизм статусов реестра, освобождённые типы не напоминают
- `bnetza_status = 'provisional'` → напоминание о `bnetza_provisional_until`
  (по умолчанию 31.03.2027) с нарастающей срочностью
- `bnetza_status = 'not_submitted'` → постоянная красная задача: работа без записи в
  реестре запрещена, штраф до 500 000 €

## 10. i18n

Паритет 6 локалей (`de, ru, ro, en, tr, pl`) обязателен. Ключи `pq*` → `ma*`; ключи
удалённых сущностей (обороты, среднегодовая численность, PQ-статус, шесть типов справок)
удаляются из всех шести; новые добавляются через `npm run i18n:add`. Проверка —
`messages.test.ts`. Юридические термины (`Anbieterverzeichnis`, `Führungszeugnis`,
`Schuldnerverzeichnis`, `Gemeindesteueramt`, `Zuverlässigkeitsnachweis`,
`Gewerbeanmeldung`, `Güterkraftverkehrslizenz`, `Stammnummer`) во всех локалях остаются
по-немецки — их предъявляют ведомству, перевод только запутает.

## 11. Порядок работ

1. Пользователь снимает бэкап с прода (раздел 4, шаг 1) и подтверждает.
2. Миграция 076: файл в репозиторий, текст пользователю для Dashboard, затем запрос-проверка.
3. `npm run db:reset` локально, обновление `src/types/database.ts`.
4. Чистая логика с тестами: `exemptions.ts`, правки `nachweise.ts` / `readiness.ts` / `headcount.ts`.
5. Server actions, `query.ts`.
6. Страницы и компоненты, переименование папок и маршрутов.
7. Отчёт-шпаргалка; удаление PQ-отчёта и Excel-экспорта.
8. Напоминания.
9. i18n во всех шести локалях.
10. `seed-pilot.ts` — пилотные данные под новую схему.
11. Проверки: `lint`, `test:run`, `build`, реальная визуальная проверка страниц.

## 12. Вне рамок

- Автоподача заявления в BNetzA (у ведомства своя онлайн-форма; API нет).
- Хранение PQ-KEP-анкеты в любом виде — удаляется целиком.
- Перенос файлов Storage из `<org_id>/pq/` и уборка осиротевших сканов.
- Проверка Zuverlässigkeit субподрядчиков как процесс (сейчас только список).

## 13. Открытые вопросы и риски

1. **Засчитывает ли BNetzA PQ-KEP-сертификат по § 6 Abs. 4 S. 2.** Вывод сделан по
   совпадению формулировок (аккредитация DAkkS / ISO 17065 в Grundlagen PQ-KEP и
   «akkreditierte Stelle nach § 9 Abs. 1» в законе), официального подтверждения нет.
   Спросить у PQ-Stelle или BNetzA. Пока UI не должен утверждать освобождение как факт —
   формулировка вида «маршрут по § 6 Abs. 4 S. 2 — уточнить у BNetzA».
2. **Статус заявки у фирмы Миши неизвестен.** Все сроки прошли. Если заявка не подана,
   экран должен это показывать как красную задачу, а не как нейтральный бейдж.
3. **Необратимость.** Дроп трёх таблиц и строк документов на проде откатывается только из
   бэкапа шага 1. Без подтверждённого бэкапа миграцию не применять.
4. **Коллизия номеров миграций** с телематикой (075) в `structure-misha`.
5. **Трактовка Abs. 4 S. 1** взята консервативно (сведения о парке и занятых остаются
   обязательными). Если BNetzA трактует шире, мы просто собираем чуть больше нужного.
