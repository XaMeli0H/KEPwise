# Marktzugang Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Перевести модуль `/pqkep` с добровольной анкеты PQ-KEP на требования Postgesetz (§§ 4–6) — реестр Anbieterverzeichnis Bundesnetzagentur, — удалив всё, чего закон не требует, и дав загружать, просматривать и скачивать любое число копий каждого документа.

**Architecture:** Модуль переименовывается `pqkep` → `marktzugang` (маршруты, папки, таблицы `pq_*` → `ma_*`, i18n-ключи `pq*` → `ma*`). Ядро — чистая логика в `src/lib/marktzugang/` без I/O с колокейт-тестами: маршруты освобождения § 6 Abs. 4, статусы справок, численность занятых, индекс готовности. Данные читаются через `query.ts`, пишутся через server actions с гардом `requireComplianceAccess()`. Реестр документов остаётся append-подобным: каждая загрузка — новая строка, свежайшая показывается сверху, прежние копии — в истории, у каждой копии просмотр и скачивание по подписанной ссылке.

**Tech Stack:** Next.js App Router (server components + server actions), Supabase (Postgres + RLS + Storage), TypeScript, Vitest, Tailwind.

**Spec:** `docs/superpowers/specs/2026-08-30-marktzugang-design.md`

## Global Constraints

- **Мультиарендность.** Каждая прикладная таблица имеет `organization_id uuid references organizations`. Запросов без привязки к организации не бывает.
- **Защита в два слоя.** RLS через хелперы `current_user_is_active_member(org_id)`, `current_user_has_module(org_id, 'compliance')`, `current_user_can_edit_module(org_id, 'compliance')` — И гард в server action (`requireComplianceAccess()`).
- **i18n — паритет 6 локалей** (`de, ru, ro, en, tr, pl`). Новый ключ добавляется во все шесть: `npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`. Проверяет `src/lib/i18n/messages.test.ts`. Строки не хардкодить, локаль выводить через `resolveLocale(session.profile?.locale)`.
- **Юридические термины во всех локалях остаются по-немецки:** `Anbieterverzeichnis`, `Bundesnetzagentur`, `Stammnummer`, `Gewerbeanmeldung`, `Schuldnerverzeichnis`, `Führungszeugnis`, `Gemeindesteueramt`, `Zuverlässigkeitsnachweis`, `Güterkraftverkehrslizenz`. Их предъявляют ведомству.
- **`updated_at`** — только через триггер `set_updated_at()`, не вручную.
- **Миграции не редактируем задним числом.** После новой миграции — `npm run db:reset`.
- **Миграцию в облако применяет пользователь** сам через SQL Editor Supabase Dashboard, до пуша зависимого кода. Отдать полным текстом + запрос-проверку.
- **Коммит/пуш — только когда пользователь попросил.** Сообщение коммита заканчивать строкой `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`. Автор — `XaMeli0H <dizertot@gmail.com>`.
- **Циклы обновления справок, помеченные «конвенция KEPwise»** (12 мес для `schuldnerverzeichnis`/`finanzamt`/`gemeindesteueramt`, 3 мес для `fuehrungszeugnis`), законом не заданы. В UI не подавать их как требование закона.
- **Освобождение по § 6 Abs. 4 S. 2 не подтверждено официально.** В UI формулировка вида «маршрут по § 6 Abs. 4 S. 2 — уточнить у BNetzA», а не утверждение факта.

---

### Task 1: Миграция 076 и типы

Схема БД: дроп анкетных таблиц, пересоздание enum типов справок под § 6, поля регистрации BNetzA, переименование `pq_*` → `ma_*`.

**Files:**
- Create: `supabase/migrations/20260830120000_076_marktzugang.sql`
- Modify: `src/types/database.ts`

**Interfaces:**
- Consumes: ничего (первая задача).
- Produces: тип `MaDocumentType` (9 значений), константа `MA_DOCUMENT_TYPES: MaDocumentType[]`, тип `MaRegistrationStatus`, интерфейсы `MaDocument` (с полем `file_name: string`) и `MaCompanyProfile` (с шестью полями `bnetza_*`). Таблицы `ma_company_profiles`, `ma_subcontractors`, `ma_documents`.

- [ ] **Step 1: Написать миграцию**

Создать `supabase/migrations/20260830120000_076_marktzugang.sql` целиком:

```sql
-- supabase/migrations/20260830120000_076_marktzugang.sql
-- Перевод модуля PQ-KEP на требования Postgesetz (§§ 4–6): реестр Anbieterverzeichnis
-- Bundesnetzagentur вместо добровольной анкеты PQ-KEP.
-- Спека: docs/superpowers/specs/2026-08-30-marktzugang-design.md
-- Бэкап сознательно не снимается — решение пользователя от 30.08.2026: ценных данных
-- в удаляемых таблицах и в документах шести уходящих типов нет.

-- 1) Таблицы, существовавшие только ради анкеты PQ-KEP.
drop table if exists public.pq_subcontractor_revenues;
drop table if exists public.pq_revenues;
drop table if exists public.pq_headcount_overrides;

-- 2) Разрез gesamt/KEP нужен был только анкете.
alter table public.employees drop column if exists is_kep;

-- 3) Записи шести типов справок, которых § 6 PostG не требует.
--    Файлы в бакете 'documents' НЕ удаляем: сканы остаются физически доступны.
delete from public.pq_documents
where doc_type in ('handelsregister', 'ihk', 'krankenkasse', 'bg_verkehr', 'gzr', 'eigenerklaerungen');

-- 4) Новый enum типов справок. Значения из enum в Postgres не удаляются,
--    поэтому тип пересоздаётся, а не переименовывается.
create type public.ma_document_type as enum (
  'gewerbeanmeldung',           -- § 6 Abs. 2 S. 1 Nr. 1 · Empfangsbescheinigung § 15 Abs. 1 GewO
  'schuldnerverzeichnis',       -- § 6 Abs. 2 S. 1 Nr. 2 · aktuelle Auskunft
  'finanzamt',                  -- § 6 Abs. 2 S. 1 Nr. 3 · Bescheinigung in Steuersachen (Finanzamt)
  'gemeindesteueramt',          -- § 6 Abs. 2 S. 1 Nr. 3 · то же от Gemeindesteueramt
  'erklaerung_strafverfahren',  -- § 6 Abs. 2 S. 1 Nr. 4 · Erklärung über anhängige Verfahren
  'fuehrungszeugnis',           -- § 6 Abs. 3 · Führungszeugnis für Behörden, § 30 Abs. 5 BZRG
  'gueterkraft_lizenz',         -- § 6 Abs. 4 S. 1 · GüKG-Erlaubnis / EU-Gemeinschaftslizenz
  'zuverlaessigkeitsnachweis',  -- § 6 Abs. 4 S. 2 · akkreditierte Stelle, не старше 12 месяцев
  'bnetza'                      -- Eingangsbestätigung / Eintragungsbescheid Bundesnetzagentur
);

alter table public.pq_documents
  alter column doc_type type public.ma_document_type
  using doc_type::text::public.ma_document_type;

drop type public.pq_document_type;

-- 5) Имя исходного файла: в пути оно санитизировано (кириллица и умляуты → "_"),
--    а скачивать пользователь должен под человеческим именем.
alter table public.pq_documents add column file_name text not null default '';

-- 6) Статус регистрации в Anbieterverzeichnis (§ 4 PostG).
create type public.ma_registration_status as enum (
  'not_submitted',  -- заявление не подано; работа как поставщика почтовых услуг запрещена
  'submitted',      -- подано, ещё не принято к рассмотрению
  'provisional',    -- принято к рассмотрению → vorläufige Berechtigung
  'registered',     -- внесены в реестр
  'rejected'        -- отказано
);

alter table public.pq_company_profiles
  add column bnetza_status public.ma_registration_status not null default 'not_submitted',
  add column bnetza_applied_on date,
  add column bnetza_stammnummer text not null default '',
  add column bnetza_registered_on date,
  add column bnetza_provisional_until date,
  add column bnetza_note text not null default '',
  drop column pq_status,
  drop column pq_number,
  drop column pq_listed_since;

-- 7) Переименование pq_* → ma_*. Данные остаются на месте. Имена индексов и
--    триггеров сохраняются старыми — на поведение это не влияет.
alter table public.pq_company_profiles rename to ma_company_profiles;
alter table public.pq_subcontractors rename to ma_subcontractors;
alter table public.pq_documents rename to ma_documents;

alter policy "pq profiles select" on public.ma_company_profiles rename to "ma profiles select";
alter policy "pq profiles write" on public.ma_company_profiles rename to "ma profiles write";
alter policy "pq subcontractors select" on public.ma_subcontractors rename to "ma subcontractors select";
alter policy "pq subcontractors write" on public.ma_subcontractors rename to "ma subcontractors write";
alter policy "pq documents select" on public.ma_documents rename to "ma documents select";
alter policy "pq documents write" on public.ma_documents rename to "ma documents write";
```

RLS уже включён на всех трёх таблицах (migration 070) и переезжает вместе с ними. Политики `employees select for compliance`, `vehicles select for compliance`, `employee documents select for compliance` не трогаем — они дают модулю `compliance` право читать сотрудников, парк и документы сотрудников.

- [ ] **Step 2: Прогнать migration-guard**

Запустить сабагента `migration-guard` на файл миграции — он проверяет мультиарендность, RLS и append-only историю. Устранить всё, что он найдёт.

- [ ] **Step 3: Применить локально**

Run: `npm run db:reset`
Expected: миграции применяются без ошибок, последней — 076.

- [ ] **Step 4: Проверить схему запросом**

Run:
```bash
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -c "select to_regclass('public.ma_documents') as ma_docs, to_regclass('public.pq_documents') as pq_docs, (select count(*) from pg_enum e join pg_type t on t.oid=e.enumtypid where t.typname='ma_document_type') as doc_types, (select count(*) from information_schema.columns where table_name='ma_company_profiles' and column_name like 'bnetza%') as bnetza_cols;"
```
Expected: `ma_docs = ma_documents`, `pq_docs = NULL`, `doc_types = 9`, `bnetza_cols = 6`.

- [ ] **Step 5: Обновить типы**

В `src/types/database.ts`:

```ts
export type MaDocumentType =
  | "gewerbeanmeldung"
  | "schuldnerverzeichnis"
  | "finanzamt"
  | "gemeindesteueramt"
  | "erklaerung_strafverfahren"
  | "fuehrungszeugnis"
  | "gueterkraft_lizenz"
  | "zuverlaessigkeitsnachweis"
  | "bnetza";

export const MA_DOCUMENT_TYPES: MaDocumentType[] = [
  "bnetza",
  "gewerbeanmeldung",
  "schuldnerverzeichnis",
  "finanzamt",
  "gemeindesteueramt",
  "erklaerung_strafverfahren",
  "fuehrungszeugnis",
  "gueterkraft_lizenz",
  "zuverlaessigkeitsnachweis",
];

export type MaRegistrationStatus =
  | "not_submitted"
  | "submitted"
  | "provisional"
  | "registered"
  | "rejected";

export interface MaDocument {
  id: string;
  organization_id: string;
  doc_type: MaDocumentType;
  label: string;
  issued_on: string;
  valid_until: string | null;
  file_path: string | null;
  file_name: string;
  note: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}
```

Порядок в `MA_DOCUMENT_TYPES` задаёт порядок карточек на странице: `bnetza` первым (это главный документ), дальше пакет § 6 Abs. 2–3, в конце два маршрута освобождения.

В `MaCompanyProfile` (переименовать из `PqCompanyProfile`): удалить `pq_status`, `pq_number`, `pq_listed_since`; добавить `bnetza_status: MaRegistrationStatus`, `bnetza_applied_on: string | null`, `bnetza_stammnummer: string`, `bnetza_registered_on: string | null`, `bnetza_provisional_until: string | null`, `bnetza_note: string`.

Удалить типы `PqDocumentType`, `PQ_DOCUMENT_TYPES`, `PqDocument`, `PqStatus`, `PqCompanyProfile`, а также типы оборотов и переопределений численности, если они там объявлены. Из `Employee` удалить `is_kep`.

Run: `grep -n "PqDocument\|PqStatus\|PqCompanyProfile\|is_kep\|PQ_DOCUMENT_TYPES" src/types/database.ts`
Expected: пусто.

- [ ] **Step 6: Коммит**

```bash
git add supabase/migrations/20260830120000_076_marktzugang.sql src/types/database.ts
git commit -m "feat(marktzugang): миграция 076 — схема под \u00a7\u00a7 4-6 PostG

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

На этом шаге сборка ещё сломана: остальной код ссылается на удалённые типы. Это ожидаемо, чинится задачами 3–11.

---

### Task 2: i18n — ключи под новую модель

Ключи заводятся раньше UI, иначе задачи 8–11 не соберутся.

**Files:**
- Modify: `src/lib/i18n/messages.ts`
- Test: `src/lib/i18n/messages.test.ts` (существующий тест паритета, не переписывать)

**Interfaces:**
- Consumes: ничего.
- Produces: ключи `ma*` для всех шести локалей — их используют задачи 3, 8, 9, 10, 11, 12.

- [ ] **Step 1: Удалить ключи мёртвых сущностей**

Удалить из всех шести локалей: `pqRevenueTitle`, `pqRevenueTotal`, `pqRevenueKep`, `pqSubRevenueYear`, `pqTaskRevenue`, `pqHeadcountTitle`, `pqOverrideHint`, `pqComputedValue`, `pqGesamtCol`, `pqKepCol`, `pqIsKep`, `pqStatusLabel`, `pqStatusNone`, `pqStatusInProgress`, `pqStatusListed`, `pqNumberLabel`, `pqListedSince`, `pqDocHandelsregister`, `pqDocIhk`, `pqDocKrankenkasse`, `pqDocBgVerkehr`, `pqDocGzr`, `pqDocEigenerklaerungen`, `pqDocKkLabel`, `pqCycleQuarterly`, `pqDataTitle`, `pqDataLink`.

- [ ] **Step 2: Переименовать оставшиеся ключи `pq*` → `ma*`**

Механически, во всех шести локалях и во всех местах использования:

```bash
grep -rl "\bpq[A-Z]" src/ | xargs sed -i '' -E 's/\bpq([A-Z][A-Za-z]*)/ma\1/g'
```

Проверить, что замена не задела ничего постороннего (например, `pqkep`-пути — они в нижнем регистре и под шаблон не попадают):

Run: `grep -rn "\bpq[A-Z]" src/ | head`
Expected: пусто.

- [ ] **Step 3: Добавить новые ключи**

```bash
npm run i18n:add -- maDocSchuldnerverzeichnis "Auszug aus dem Schuldnerverzeichnis" "Выписка из Schuldnerverzeichnis" "Extras din Schuldnerverzeichnis" "Schuldnerverzeichnis extract" "Schuldnerverzeichnis kaydı" "Wyciąg ze Schuldnerverzeichnis"
npm run i18n:add -- maDocGemeindesteueramt "Bescheinigung in Steuersachen (Gemeindesteueramt)" "Справка по налогам (Gemeindesteueramt)" "Certificat fiscal (Gemeindesteueramt)" "Tax certificate (Gemeindesteueramt)" "Vergi belgesi (Gemeindesteueramt)" "Zaświadczenie podatkowe (Gemeindesteueramt)"
npm run i18n:add -- maDocErklaerungStrafverfahren "Erklärung über Straf- und Ermittlungsverfahren" "Заявление об уголовных и следственных производствах" "Declarație privind procedurile penale" "Declaration on criminal proceedings" "Ceza soruşturmaları beyanı" "Oświadczenie o postępowaniach karnych"
npm run i18n:add -- maDocFuehrungszeugnis "Führungszeugnis (Behörde)" "Führungszeugnis для ведомства" "Führungszeugnis pentru autoritate" "Führungszeugnis for authorities" "Führungszeugnis (resmi kurum)" "Führungszeugnis dla urzędu"
npm run i18n:add -- maDocZuverlaessigkeit "Zuverlässigkeitsnachweis (akkreditierte Stelle)" "Zuverlässigkeitsnachweis аккредитованной инстанции" "Zuverlässigkeitsnachweis de la organism acreditat" "Zuverlässigkeitsnachweis from accredited body" "Akredite kurumdan Zuverlässigkeitsnachweis" "Zuverlässigkeitsnachweis od akredytowanej jednostki"
npm run i18n:add -- maRegTitle "Registrierung im Anbieterverzeichnis" "Регистрация в Anbieterverzeichnis" "Înregistrare în Anbieterverzeichnis" "Anbieterverzeichnis registration" "Anbieterverzeichnis kaydı" "Rejestracja w Anbieterverzeichnis"
npm run i18n:add -- maRegStatusLabel "Status des Antrags" "Статус заявления" "Statusul cererii" "Application status" "Başvuru durumu" "Status wniosku"
npm run i18n:add -- maRegStNotSubmitted "Nicht gestellt" "Не подано" "Nedepusă" "Not submitted" "Gönderilmedi" "Niezłożony"
npm run i18n:add -- maRegStSubmitted "Gestellt" "Подано" "Depusă" "Submitted" "Gönderildi" "Złożony"
npm run i18n:add -- maRegStProvisional "Vorläufig berechtigt" "Временное разрешение" "Autorizare provizorie" "Provisionally authorised" "Geçici yetki" "Uprawnienie tymczasowe"
npm run i18n:add -- maRegStRegistered "Eingetragen" "Внесены в реестр" "Înregistrat" "Registered" "Kayıtlı" "Wpisany do rejestru"
npm run i18n:add -- maRegStRejected "Abgelehnt" "Отказано" "Respinsă" "Rejected" "Reddedildi" "Odrzucony"
npm run i18n:add -- maAppliedOn "Antrag gestellt am" "Дата подачи заявления" "Data depunerii" "Application date" "Başvuru tarihi" "Data złożenia wniosku"
npm run i18n:add -- maStammnummer "Stammnummer" "Stammnummer" "Stammnummer" "Stammnummer" "Stammnummer" "Stammnummer"
npm run i18n:add -- maRegisteredOn "Eingetragen seit" "Внесены с" "Înregistrat din" "Registered since" "Kayıt tarihi" "Wpisany od"
npm run i18n:add -- maProvisionalUntil "Vorläufig berechtigt bis" "Временное разрешение до" "Autorizare provizorie până la" "Provisionally authorised until" "Geçici yetki bitişi" "Uprawnienie tymczasowe do"
npm run i18n:add -- maRegNote "Notiz zum Antrag" "Заметка по заявлению" "Notă privind cererea" "Application note" "Başvuru notu" "Notatka do wniosku"
npm run i18n:add -- maTaskNotSubmitted "Antrag auf Eintragung nicht gestellt" "Заявление на внесение в реестр не подано" "Cererea de înregistrare nu a fost depusă" "Registration application not submitted" "Kayıt başvurusu yapılmadı" "Wniosek o wpis nie został złożony"
npm run i18n:add -- maTaskRejected "Antrag abgelehnt — Postdienstleistungen unzulässig" "Заявление отклонено — работа запрещена" "Cerere respinsă — activitatea nu este permisă" "Application rejected — service provision not permitted" "Başvuru reddedildi — hizmet verilemez" "Wniosek odrzucony — działalność niedozwolona"
npm run i18n:add -- maTaskProvisional "Vorläufige Berechtigung läuft ab" "Истекает временное разрешение" "Expiră autorizarea provizorie" "Provisional authorisation expiring" "Geçici yetki sona eriyor" "Wygasa uprawnienie tymczasowe"
npm run i18n:add -- maFineWarning "Ohne Eintragung sind Postdienstleistungen unzulässig — Bußgeld bis 500.000 €" "Без записи в реестре работа запрещена — штраф до 500 000 €" "Fără înregistrare activitatea este interzisă — amendă până la 500.000 €" "Without registration postal services are not permitted — fine up to €500,000" "Kayıt olmadan hizmet verilemez — 500.000 € para cezası" "Bez wpisu działalność jest niedozwolona — kara do 500 000 €"
npm run i18n:add -- maExemptionNone "Vollständiger Nachweispakt nach § 6 Abs. 2 und 3" "Полный пакет справок по § 6 Abs. 2 и 3" "Pachet complet de documente conform § 6 Abs. 2 și 3" "Full document package under § 6 Abs. 2 and 3" "§ 6 Abs. 2 ve 3 uyarınca tam belge paketi" "Pełny pakiet dokumentów wg § 6 Abs. 2 i 3"
npm run i18n:add -- maExemptionGueterkraft "Befreiung über Güterkraftverkehrslizenz (§ 6 Abs. 4 S. 1)" "Освобождение по Güterkraftverkehrslizenz (§ 6 Abs. 4 S. 1)" "Scutire prin Güterkraftverkehrslizenz (§ 6 Abs. 4 S. 1)" "Exemption via Güterkraftverkehrslizenz (§ 6 Abs. 4 S. 1)" "Güterkraftverkehrslizenz ile muafiyet (§ 6 Abs. 4 S. 1)" "Zwolnienie przez Güterkraftverkehrslizenz (§ 6 Abs. 4 S. 1)"
npm run i18n:add -- maExemptionZuverlaessigkeit "Befreiung über Zuverlässigkeitsnachweis (§ 6 Abs. 4 S. 2)" "Освобождение по Zuverlässigkeitsnachweis (§ 6 Abs. 4 S. 2)" "Scutire prin Zuverlässigkeitsnachweis (§ 6 Abs. 4 S. 2)" "Exemption via Zuverlässigkeitsnachweis (§ 6 Abs. 4 S. 2)" "Zuverlässigkeitsnachweis ile muafiyet (§ 6 Abs. 4 S. 2)" "Zwolnienie przez Zuverlässigkeitsnachweis (§ 6 Abs. 4 S. 2)"
npm run i18n:add -- maExemptionHint "Anerkennung durch die Bundesnetzagentur vorab klären" "Признание Bundesnetzagentur уточнить заранее" "Clarificați în prealabil recunoașterea de către Bundesnetzagentur" "Confirm acceptance with the Bundesnetzagentur beforehand" "Bundesnetzagentur tarafından kabulünü önceden teyit edin" "Uznanie przez Bundesnetzagentur ustalić z wyprzedzeniem"
npm run i18n:add -- maDocDownload "Herunterladen" "Скачать" "Descarcă" "Download" "İndir" "Pobierz"
npm run i18n:add -- maDocCopies "Kopien" "Копии" "Copii" "Copies" "Kopyalar" "Kopie"
npm run i18n:add -- maSubcontractorsLink "Nachunternehmer" "Субподрядчики" "Subcontractanți" "Subcontractors" "Alt yükleniciler" "Podwykonawcy"
npm run i18n:add -- maCycleQuarterly "alle 3 Monate" "каждые 3 месяца" "la fiecare 3 luni" "every 3 months" "her 3 ayda bir" "co 3 miesiące"
npm run i18n:add -- maCycleConvention "Erinnerungsintervall von KEPwise, keine gesetzliche Frist" "Интервал напоминаний KEPwise, не срок по закону" "Interval de reamintire KEPwise, nu termen legal" "KEPwise reminder interval, not a legal deadline" "KEPwise hatırlatma aralığı, yasal süre değil" "Interwał przypomnień KEPwise, nie termin ustawowy"
npm run i18n:add -- maReportTitle "Angaben nach § 6 PostG" "Сведения по § 6 PostG" "Date conform § 6 PostG" "Details under § 6 PostG" "§ 6 PostG kapsamındaki bilgiler" "Dane wg § 6 PostG"
npm run i18n:add -- maReportHint "Ausfüllhilfe für das Antragsformular der Bundesnetzagentur — kein einzureichendes Dokument" "Шпаргалка для формы Bundesnetzagentur — не подаваемый документ" "Ajutor la completarea formularului Bundesnetzagentur — nu este document de depus" "Filling aid for the Bundesnetzagentur form — not a document to submit" "Bundesnetzagentur formu için doldurma yardımı — sunulacak belge değil" "Pomoc przy wypełnianiu formularza Bundesnetzagentur — nie jest dokumentem do złożenia"
npm run i18n:add -- maVehiclesSection "Betriebsmittel: Fahrzeuge (§ 6 Abs. 2 S. 2)" "Транспортные средства (§ 6 Abs. 2 S. 2)" "Mijloace de producție: vehicule (§ 6 Abs. 2 S. 2)" "Production means: vehicles (§ 6 Abs. 2 S. 2)" "İşletme araçları (§ 6 Abs. 2 S. 2)" "Środki produkcji: pojazdy (§ 6 Abs. 2 S. 2)"
npm run i18n:add -- maStaffSection "Beschäftigte und Arbeitsbedingungen (§ 6 Abs. 2 S. 2)" "Занятые и условия трудовых договоров (§ 6 Abs. 2 S. 2)" "Angajați și condiții de muncă (§ 6 Abs. 2 S. 2)" "Staff and working conditions (§ 6 Abs. 2 S. 2)" "Çalışanlar ve çalışma koşulları (§ 6 Abs. 2 S. 2)" "Zatrudnieni i warunki pracy (§ 6 Abs. 2 S. 2)"
```

- [ ] **Step 4: Проверить паритет**

Run: `npm run test:run -- src/lib/i18n/messages.test.ts`
Expected: PASS — во всех шести локалях одинаковый набор ключей.

- [ ] **Step 5: Коммит**

```bash
git add src/lib/i18n/messages.ts src/
git commit -m "feat(marktzugang): i18n-ключи под \u00a7 6 PostG во всех 6 локалях

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 3: Правила справок — `nachweise.ts`

Переезд `src/lib/pqkep/nachweise.ts` → `src/lib/marktzugang/nachweise.ts` с новым набором типов, циклами по § 6 и удалением label-логики (она существовала только ради нескольких Krankenkassen).

**Files:**
- Create: `src/lib/marktzugang/nachweise.ts`
- Create: `src/lib/marktzugang/nachweise.test.ts`
- Delete: `src/lib/pqkep/nachweise.ts`, `src/lib/pqkep/nachweise.test.ts`

**Interfaces:**
- Consumes: `MaDocumentType`, `MA_DOCUMENT_TYPES`, `VehicleClass` из Task 1.
- Produces: `NachweisCycle`, `NachweisStatus`, `NACHWEIS_RULES`, `addMonthsClamped(dateIso, months)`, `nachweisValidUntil(doc)`, `nachweisStatus(latest, today, required)`, `isGueterkraftRequired(activeClasses)`, `MA_DOC_NAME_KEY`, `latestByType(docs)`. Их используют задачи 4, 7, 8, 10, 12, 13.

- [ ] **Step 1: Написать падающий тест**

Создать `src/lib/marktzugang/nachweise.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import {
  MA_DOC_NAME_KEY,
  NACHWEIS_RULES,
  addMonthsClamped,
  latestByType,
  nachweisStatus,
  nachweisValidUntil,
} from "./nachweise";
import { MA_DOCUMENT_TYPES } from "@/types/database";

describe("addMonthsClamped", () => {
  it("клампит день к последнему дню месяца", () => {
    expect(addMonthsClamped("2025-11-30", 3)).toBe("2026-02-28");
    expect(addMonthsClamped("2024-11-30", 3)).toBe("2025-02-28");
  });
  it("переносит через год", () => {
    expect(addMonthsClamped("2026-08-30", 12)).toBe("2027-08-30");
  });
});

describe("NACHWEIS_RULES", () => {
  it("покрывает все девять типов", () => {
    expect(Object.keys(NACHWEIS_RULES).sort()).toEqual([...MA_DOCUMENT_TYPES].sort());
    expect(Object.keys(MA_DOC_NAME_KEY).sort()).toEqual([...MA_DOCUMENT_TYPES].sort());
  });
  it("Zuverlässigkeitsnachweis живёт ровно 12 месяцев — § 6 Abs. 4 S. 2", () => {
    expect(NACHWEIS_RULES.zuverlaessigkeitsnachweis.cycle).toBe("yearly");
  });
  it("Führungszeugnis обновляется каждые 3 месяца", () => {
    expect(NACHWEIS_RULES.fuehrungszeugnis.cycle).toBe("quarterly");
  });
});

describe("nachweisValidUntil", () => {
  it("yearly = issued + 12 мес", () => {
    expect(
      nachweisValidUntil({ doc_type: "finanzamt", issued_on: "2026-01-15", valid_until: null }),
    ).toBe("2027-01-15");
  });
  it("until_expiry берёт дату из документа", () => {
    expect(
      nachweisValidUntil({ doc_type: "gueterkraft_lizenz", issued_on: "2020-01-01", valid_until: "2030-06-01" }),
    ).toBe("2030-06-01");
  });
  it("on_change срока не имеет", () => {
    expect(
      nachweisValidUntil({ doc_type: "gewerbeanmeldung", issued_on: "2020-01-01", valid_until: null }),
    ).toBeNull();
  });
});

describe("nachweisStatus", () => {
  const doc = { doc_type: "finanzamt" as const, issued_on: "2026-01-15", valid_until: null };
  it("не требуется → not_required, даже если документа нет", () => {
    expect(nachweisStatus(null, "2026-08-30", false)).toBe("not_required");
  });
  it("нет документа и он нужен → missing", () => {
    expect(nachweisStatus(null, "2026-08-30", true)).toBe("missing");
  });
  it("действует → ok", () => {
    expect(nachweisStatus(doc, "2026-08-30", true)).toBe("ok");
  });
  it("за 30 дней до конца → expiring", () => {
    expect(nachweisStatus(doc, "2027-01-01", true)).toBe("expiring");
  });
  it("после конца → expired", () => {
    expect(nachweisStatus(doc, "2027-02-01", true)).toBe("expired");
  });
});

describe("latestByType", () => {
  it("берёт первое вхождение типа — вход отсортирован issued_on desc", () => {
    const docs = [
      { id: "new", doc_type: "finanzamt" as const },
      { id: "old", doc_type: "finanzamt" as const },
      { id: "b", doc_type: "bnetza" as const },
    ];
    const map = latestByType(docs);
    expect(map.get("finanzamt")?.id).toBe("new");
    expect(map.get("bnetza")?.id).toBe("b");
    expect(map.size).toBe(2);
  });
});
```

- [ ] **Step 2: Убедиться, что тест падает**

Run: `npm run test:run -- src/lib/marktzugang/nachweise.test.ts`
Expected: FAIL — `Failed to resolve import "./nachweise"`.

- [ ] **Step 3: Написать модуль**

Создать `src/lib/marktzugang/nachweise.ts`:

```ts
// src/lib/marktzugang/nachweise.ts — правила обновления справок § 6 PostG. No I/O.
import type { MaDocumentType, VehicleClass } from "@/types/database";

export type NachweisCycle = "quarterly" | "yearly" | "on_change" | "until_expiry";
export type NachweisStatus = "ok" | "expiring" | "expired" | "missing" | "not_required";

// Record<MaDocumentType, …> — компилятор требует все девять типов: новый тип без
// строки здесь = ошибка сборки, а не TypeError на проде при первой загрузке.
// Циклы 12 мес у schuldnerverzeichnis/finanzamt/gemeindesteueramt и 3 мес у
// fuehrungszeugnis — конвенция KEPwise (закон срока не задаёт), см. maCycleConvention.
// Ровно 12 месяцев у zuverlaessigkeitsnachweis — прямо из § 6 Abs. 4 S. 2.
export const NACHWEIS_RULES: Record<MaDocumentType, { cycle: NachweisCycle; warnDays: number }> = {
  bnetza: { cycle: "on_change", warnDays: 30 },
  gewerbeanmeldung: { cycle: "on_change", warnDays: 30 },
  schuldnerverzeichnis: { cycle: "yearly", warnDays: 30 },
  finanzamt: { cycle: "yearly", warnDays: 30 },
  gemeindesteueramt: { cycle: "yearly", warnDays: 30 },
  erklaerung_strafverfahren: { cycle: "on_change", warnDays: 30 },
  fuehrungszeugnis: { cycle: "quarterly", warnDays: 14 },
  gueterkraft_lizenz: { cycle: "until_expiry", warnDays: 60 },
  zuverlaessigkeitsnachweis: { cycle: "yearly", warnDays: 60 },
};

/** issued + months, день клампится к последнему дню месяца (30.11 + 3 мес = 28/29.02). */
export function addMonthsClamped(dateIso: string, months: number): string {
  const [y, m, d] = dateIso.split("-").map(Number);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = total % 12; // 0-11
  const lastDay = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  const nd = Math.min(d, lastDay);
  return `${ny}-${String(nm + 1).padStart(2, "0")}-${String(nd).padStart(2, "0")}`;
}

type NachweisDoc = { doc_type: MaDocumentType; issued_on: string; valid_until: string | null };

/** Дата, до которой справка действительна; null = срока нет (on_change / неизвестен). */
export function nachweisValidUntil(doc: NachweisDoc): string | null {
  const rule = NACHWEIS_RULES[doc.doc_type];
  switch (rule.cycle) {
    case "quarterly":
      return addMonthsClamped(doc.issued_on, 3);
    case "yearly":
      return addMonthsClamped(doc.issued_on, 12);
    case "until_expiry":
      return doc.valid_until;
    case "on_change":
      return null;
  }
}

function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 86_400_000);
}

export function nachweisStatus(
  latest: NachweisDoc | null,
  today: string,
  required: boolean,
): NachweisStatus {
  if (!required) return "not_required";
  if (!latest) return "missing";
  const until = nachweisValidUntil(latest);
  if (until === null) return "ok";
  const days = daysBetween(today, until);
  if (days < 0) return "expired";
  if (days <= NACHWEIS_RULES[latest.doc_type].warnDays) return "expiring";
  return "ok";
}

/** Güterkraftverkehrslizenz нужна фирме, если в активном парке есть авто >3,5 т (N2/N3). */
export function isGueterkraftRequired(activeClasses: VehicleClass[]): boolean {
  return activeClasses.some((c) => c === "N2" || c === "N3");
}

/** Имя справки → i18n-ключ. Единый источник для reminders, карточки и отчёта. */
export const MA_DOC_NAME_KEY: Record<MaDocumentType, string> = {
  bnetza: "maDocBnetza",
  gewerbeanmeldung: "maDocGewerbeanmeldung",
  schuldnerverzeichnis: "maDocSchuldnerverzeichnis",
  finanzamt: "maDocFinanzamt",
  gemeindesteueramt: "maDocGemeindesteueramt",
  erklaerung_strafverfahren: "maDocErklaerungStrafverfahren",
  fuehrungszeugnis: "maDocFuehrungszeugnis",
  gueterkraft_lizenz: "maDocGueterkraft",
  zuverlaessigkeitsnachweis: "maDocZuverlaessigkeit",
};

/**
 * Свежайшая запись каждого типа. Вход обязан быть отсортирован
 * issued_on desc, created_at desc — функция берёт первое вхождение на тип.
 * Прежние копии остаются в исходном списке и показываются как история.
 */
export function latestByType<T extends { doc_type: MaDocumentType }>(docs: T[]): Map<MaDocumentType, T> {
  const latest = new Map<MaDocumentType, T>();
  for (const d of docs) {
    if (!latest.has(d.doc_type)) latest.set(d.doc_type, d);
  }
  return latest;
}
```

Функции `latestByTypeAndLabel` и `worstNachweisStatus` не переносятся: они сводили несколько Krankenkassen в один статус, а `krankenkasse` удалён — теперь на тип всегда одна свежайшая запись.

- [ ] **Step 4: Убедиться, что тест проходит**

Run: `npm run test:run -- src/lib/marktzugang/nachweise.test.ts`
Expected: PASS.

- [ ] **Step 5: Удалить старый модуль**

```bash
git rm src/lib/pqkep/nachweise.ts src/lib/pqkep/nachweise.test.ts
```

- [ ] **Step 6: Коммит**

```bash
git add src/lib/marktzugang/nachweise.ts src/lib/marktzugang/nachweise.test.ts
git commit -m "feat(marktzugang): правила справок по \u00a7 6 PostG

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 4: Маршруты освобождения § 6 Abs. 4 — `exemptions.ts`

Ядро новой логики: закон даёт два способа не сдавать пакет справок.

**Files:**
- Create: `src/lib/marktzugang/exemptions.ts`
- Create: `src/lib/marktzugang/exemptions.test.ts`

**Interfaces:**
- Consumes: `addMonthsClamped` из Task 3, `MaDocumentType` из Task 1.
- Produces: `ExemptionRoute = "gueterkraft" | "zuverlaessigkeit" | "none"`, `EXEMPTIBLE_TYPES: MaDocumentType[]`, `exemptionRoute(docs, today): ExemptionRoute`, `isDocRequired(docType, route, opts): boolean`, `EXEMPTION_LABEL_KEY: Record<ExemptionRoute, string>`. Используют задачи 7, 8, 10, 12.

- [ ] **Step 1: Написать падающий тест**

Создать `src/lib/marktzugang/exemptions.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { EXEMPTIBLE_TYPES, exemptionRoute, isDocRequired } from "./exemptions";

const TODAY = "2026-08-30";

describe("exemptionRoute", () => {
  it("без документов — маршрута нет", () => {
    expect(exemptionRoute([], TODAY)).toBe("none");
  });

  it("действующая Güterkraftverkehrslizenz даёт маршрут § 6 Abs. 4 S. 1", () => {
    const docs = [
      { doc_type: "gueterkraft_lizenz" as const, issued_on: "2024-01-01", valid_until: "2029-01-01" },
    ];
    expect(exemptionRoute(docs, TODAY)).toBe("gueterkraft");
  });

  it("просроченная лицензия маршрута не даёт", () => {
    const docs = [
      { doc_type: "gueterkraft_lizenz" as const, issued_on: "2019-01-01", valid_until: "2026-08-29" },
    ];
    expect(exemptionRoute(docs, TODAY)).toBe("none");
  });

  it("лицензия без даты окончания маршрута не даёт — срок обязателен", () => {
    const docs = [
      { doc_type: "gueterkraft_lizenz" as const, issued_on: "2024-01-01", valid_until: null },
    ];
    expect(exemptionRoute(docs, TODAY)).toBe("none");
  });

  it("Zuverlässigkeitsnachweis моложе 12 месяцев даёт маршрут § 6 Abs. 4 S. 2", () => {
    const docs = [
      { doc_type: "zuverlaessigkeitsnachweis" as const, issued_on: "2026-03-01", valid_until: null },
    ];
    expect(exemptionRoute(docs, TODAY)).toBe("zuverlaessigkeit");
  });

  it("Zuverlässigkeitsnachweis старше 12 месяцев не считается", () => {
    const docs = [
      { doc_type: "zuverlaessigkeitsnachweis" as const, issued_on: "2025-08-01", valid_until: null },
    ];
    expect(exemptionRoute(docs, TODAY)).toBe("none");
  });

  it("ровно 12 месяцев — ещё считается", () => {
    const docs = [
      { doc_type: "zuverlaessigkeitsnachweis" as const, issued_on: "2025-08-30", valid_until: null },
    ];
    expect(exemptionRoute(docs, TODAY)).toBe("zuverlaessigkeit");
  });

  it("лицензия важнее сертификата, если действуют оба", () => {
    const docs = [
      { doc_type: "zuverlaessigkeitsnachweis" as const, issued_on: "2026-03-01", valid_until: null },
      { doc_type: "gueterkraft_lizenz" as const, issued_on: "2024-01-01", valid_until: "2029-01-01" },
    ];
    expect(exemptionRoute(docs, TODAY)).toBe("gueterkraft");
  });
});

describe("isDocRequired", () => {
  const base = { gueterkraftRequired: false, registrationStarted: true };

  it("без маршрута нужны все шесть справок Abs. 2-3", () => {
    for (const t of EXEMPTIBLE_TYPES) {
      expect(isDocRequired(t, "none", base)).toBe(true);
    }
  });

  it("оба маршрута снимают ровно эти шесть", () => {
    for (const t of EXEMPTIBLE_TYPES) {
      expect(isDocRequired(t, "gueterkraft", base)).toBe(false);
      expect(isDocRequired(t, "zuverlaessigkeit", base)).toBe(false);
    }
  });

  it("Güterkraftverkehrslizenz обязательна только при N2/N3 в парке", () => {
    expect(isDocRequired("gueterkraft_lizenz", "none", base)).toBe(false);
    expect(isDocRequired("gueterkraft_lizenz", "none", { ...base, gueterkraftRequired: true })).toBe(true);
  });

  it("Zuverlässigkeitsnachweis — альтернатива, а не обязанность", () => {
    expect(isDocRequired("zuverlaessigkeitsnachweis", "none", base)).toBe(false);
    expect(isDocRequired("zuverlaessigkeitsnachweis", "zuverlaessigkeit", base)).toBe(false);
  });

  it("подтверждение BNetzA нужно только после подачи заявления", () => {
    expect(isDocRequired("bnetza", "none", { ...base, registrationStarted: false })).toBe(false);
    expect(isDocRequired("bnetza", "none", base)).toBe(true);
    expect(isDocRequired("bnetza", "gueterkraft", base)).toBe(true);
  });
});
```

- [ ] **Step 2: Убедиться, что тест падает**

Run: `npm run test:run -- src/lib/marktzugang/exemptions.test.ts`
Expected: FAIL — `Failed to resolve import "./exemptions"`.

- [ ] **Step 3: Написать модуль**

Создать `src/lib/marktzugang/exemptions.ts`:

```ts
// src/lib/marktzugang/exemptions.ts — маршруты освобождения § 6 Abs. 4 PostG. No I/O.
//
// Abs. 4 S. 1: Erlaubnis nach GüKG или EU-Gemeinschaftslizenz освобождает от Abs. 2 и 3.
// Abs. 4 S. 2: Zuverlässigkeitsnachweis аккредитованной по § 9 Abs. 1 инстанции,
//              не старше двенадцати месяцев, освобождает от Abs. 2 S. 1 и Abs. 3.
//
// Трактовка консервативная: оба маршрута снимают только СПРАВКИ (Abs. 2 S. 1 Nr. 1-4
// и Abs. 3). Сведения о парке и занятых (Abs. 2 S. 2) остаются обязательными при
// любом маршруте — недосбор данных опаснее пересбора, а для Abs. 1 они всё равно нужны.
import type { MaDocumentType } from "@/types/database";
import { addMonthsClamped } from "./nachweise";

export type ExemptionRoute = "gueterkraft" | "zuverlaessigkeit" | "none";

/** Ровно те справки, от которых освобождает Abs. 4: Abs. 2 S. 1 Nr. 1-4 и Abs. 3. */
export const EXEMPTIBLE_TYPES: MaDocumentType[] = [
  "gewerbeanmeldung",
  "schuldnerverzeichnis",
  "finanzamt",
  "gemeindesteueramt",
  "erklaerung_strafverfahren",
  "fuehrungszeugnis",
];

export const EXEMPTION_LABEL_KEY: Record<ExemptionRoute, string> = {
  none: "maExemptionNone",
  gueterkraft: "maExemptionGueterkraft",
  zuverlaessigkeit: "maExemptionZuverlaessigkeit",
};

export type ExemptionDoc = {
  doc_type: MaDocumentType;
  issued_on: string;
  valid_until: string | null;
};

/**
 * Действующий маршрут освобождения. Лицензия сильнее сертификата: она освобождает
 * от Abs. 2 целиком, а не только от Satz 1, и не протухает через 12 месяцев.
 * Лицензия без valid_until маршрута НЕ даёт — без даты окончания срок молча
 * отключился бы и освобождение стало бы вечным.
 */
export function exemptionRoute(docs: ExemptionDoc[], today: string): ExemptionRoute {
  const hasLicence = docs.some(
    (d) => d.doc_type === "gueterkraft_lizenz" && d.valid_until !== null && d.valid_until >= today,
  );
  if (hasLicence) return "gueterkraft";

  const hasCertificate = docs.some(
    (d) =>
      d.doc_type === "zuverlaessigkeitsnachweis" && addMonthsClamped(d.issued_on, 12) >= today,
  );
  if (hasCertificate) return "zuverlaessigkeit";

  return "none";
}

/**
 * Нужен ли документ прямо сейчас.
 * - gueterkraft_lizenz нужна, только если в активном парке есть авто >3,5 т;
 * - zuverlaessigkeitsnachweis — альтернативный маршрут, обязанностью не бывает;
 * - bnetza (подтверждение из ведомства) осмысленно требовать лишь после подачи.
 */
export function isDocRequired(
  docType: MaDocumentType,
  route: ExemptionRoute,
  opts: { gueterkraftRequired: boolean; registrationStarted: boolean },
): boolean {
  if (docType === "gueterkraft_lizenz") return opts.gueterkraftRequired;
  if (docType === "zuverlaessigkeitsnachweis") return false;
  if (docType === "bnetza") return opts.registrationStarted;
  if (route === "none") return true;
  return !EXEMPTIBLE_TYPES.includes(docType);
}
```

- [ ] **Step 4: Убедиться, что тест проходит**

Run: `npm run test:run -- src/lib/marktzugang/exemptions.test.ts`
Expected: PASS, 14 тестов.

- [ ] **Step 5: Коммит**

```bash
git add src/lib/marktzugang/exemptions.ts src/lib/marktzugang/exemptions.test.ts
git commit -m "feat(marktzugang): маршруты освобождения \u00a7 6 Abs. 4 PostG

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 5: Файлы справок — просмотр и скачивание

Требование пользователя: любое число копий каждого документа, у каждой копии — просмотр и скачивание. Копии уже работают (каждая загрузка = новая строка), не хватает скачивания под человеческим именем.

**Files:**
- Create: `src/lib/marktzugang/files.ts`
- Create: `src/lib/marktzugang/files.test.ts`

**Interfaces:**
- Consumes: ничего.
- Produces: `downloadUrl(signedUrl, fileName): string`, `displayFileName(fileName, filePath, docId): string`. Использует задача 10.

- [ ] **Step 1: Написать падающий тест**

Создать `src/lib/marktzugang/files.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { displayFileName, downloadUrl } from "./files";

describe("downloadUrl", () => {
  it("добавляет download к подписанной ссылке с query", () => {
    expect(downloadUrl("https://x.co/f?token=abc", "Führungszeugnis.pdf")).toBe(
      "https://x.co/f?token=abc&download=F%C3%BChrungszeugnis.pdf",
    );
  });
  it("ставит первый разделитель, если query нет", () => {
    expect(downloadUrl("https://x.co/f", "a.pdf")).toBe("https://x.co/f?download=a.pdf");
  });
  it("пустое имя заменяет запасным", () => {
    expect(downloadUrl("https://x.co/f", "")).toBe("https://x.co/f?download=dokument");
  });
});

describe("displayFileName", () => {
  it("предпочитает сохранённое имя", () => {
    expect(displayFileName("Справка.pdf", "org/pq/id-Spravka.pdf", "id")).toBe("Справка.pdf");
  });
  it("для старых записей снимает префикс doc_id из пути", () => {
    expect(displayFileName("", "org/pq/abc123-scan.pdf", "abc123")).toBe("scan.pdf");
  });
  it("если префикса нет — отдаёт хвост пути как есть", () => {
    expect(displayFileName("", "org/pq/scan.pdf", "abc123")).toBe("scan.pdf");
  });
  it("без файла — пустая строка", () => {
    expect(displayFileName("", null, "abc123")).toBe("");
  });
});
```

- [ ] **Step 2: Убедиться, что тест падает**

Run: `npm run test:run -- src/lib/marktzugang/files.test.ts`
Expected: FAIL — `Failed to resolve import "./files"`.

- [ ] **Step 3: Написать модуль**

Создать `src/lib/marktzugang/files.ts`:

```ts
// src/lib/marktzugang/files.ts — имена и ссылки файлов справок. No I/O.

/**
 * Supabase отдаёт подписанную ссылку, по которой PDF открывается прямо в браузере.
 * Параметр download переводит её в скачивание и задаёт имя файла.
 */
export function downloadUrl(signedUrl: string, fileName: string): string {
  const separator = signedUrl.includes("?") ? "&" : "?";
  return `${signedUrl}${separator}download=${encodeURIComponent(fileName || "dokument")}`;
}

/**
 * Имя файла для показа и скачивания. У записей до миграции 076 колонки file_name
 * нет — тогда берём хвост пути и снимаем префикс "<doc_id>-", которым
 * разводились одноимённые файлы. Кириллица и умляуты в таком имени уже
 * потеряны (путь санитизирован) — это и есть причина, по которой колонку завели.
 */
export function displayFileName(fileName: string, filePath: string | null, docId: string): string {
  if (fileName) return fileName;
  if (!filePath) return "";
  const last = filePath.slice(filePath.lastIndexOf("/") + 1);
  return last.startsWith(`${docId}-`) ? last.slice(docId.length + 1) : last;
}
```

- [ ] **Step 4: Убедиться, что тест проходит**

Run: `npm run test:run -- src/lib/marktzugang/files.test.ts`
Expected: PASS, 7 тестов.

- [ ] **Step 5: Коммит**

```bash
git add src/lib/marktzugang/files.ts src/lib/marktzugang/files.test.ts
git commit -m "feat(marktzugang): скачивание копий справок под исходным именем

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 6: Численность занятых — `headcount.ts` и `calc.ts`

§ 6 Abs. 2 S. 2 требует «Zahl der Beschäftigten», то есть текущее число, а не среднегодовое с ручными переопределениями за прошлые годы. Модуль резко упрощается.

**Files:**
- Create: `src/lib/marktzugang/headcount.ts`
- Create: `src/lib/marktzugang/headcount.test.ts`
- Create: `src/lib/marktzugang/calc.ts`
- Create: `src/lib/marktzugang/calc.test.ts`
- Delete: `src/lib/pqkep/headcount.ts`, `src/lib/pqkep/headcount.test.ts`, `src/lib/pqkep/calc.ts`, `src/lib/pqkep/calc.test.ts`

**Interfaces:**
- Consumes: `EmploymentType`, `VehicleClass` из `@/types/database`.
- Produces: `HeadcountEmployee`, `Headcounts = Record<EmploymentType, number>`, `emptyHeadcounts()`, `headcountOn(employees, today): Headcounts`, `isUnderThreshold(vehicleClass)`, `ausweisValid(expiresOn, today)`. Используют задачи 8, 12, 13.

- [ ] **Step 1: Написать падающий тест**

Создать `src/lib/marktzugang/headcount.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { emptyHeadcounts, headcountOn } from "./headcount";

const TODAY = "2026-08-30";

describe("headcountOn", () => {
  it("пустой вход даёт нули по всем категориям", () => {
    const result = headcountOn([], TODAY);
    expect(result).toEqual(emptyHeadcounts());
    expect(Object.values(result).every((n) => n === 0)).toBe(true);
  });

  it("считает работающих на дату", () => {
    const result = headcountOn(
      [
        { employment_type: "full_time", employed_since: "2020-01-01", employed_until: null, archived_at: null },
        { employment_type: "full_time", employed_since: "2026-01-01", employed_until: null, archived_at: null },
        { employment_type: "mini_job", employed_since: "2024-01-01", employed_until: null, archived_at: null },
      ],
      TODAY,
    );
    expect(result.full_time).toBe(2);
    expect(result.mini_job).toBe(1);
    expect(result.part_time).toBe(0);
  });

  it("не считает ещё не вышедших", () => {
    const result = headcountOn(
      [{ employment_type: "full_time", employed_since: "2026-09-01", employed_until: null, archived_at: null }],
      TODAY,
    );
    expect(result.full_time).toBe(0);
  });

  it("не считает уволенных", () => {
    const result = headcountOn(
      [{ employment_type: "full_time", employed_since: "2020-01-01", employed_until: "2026-08-29", archived_at: null }],
      TODAY,
    );
    expect(result.full_time).toBe(0);
  });

  it("уволенного в сам день увольнения ещё считает", () => {
    const result = headcountOn(
      [{ employment_type: "full_time", employed_since: "2020-01-01", employed_until: TODAY, archived_at: null }],
      TODAY,
    );
    expect(result.full_time).toBe(1);
  });

  it("archived_at работает как запасная дата ухода", () => {
    const result = headcountOn(
      [
        {
          employment_type: "part_time",
          employed_since: "2020-01-01",
          employed_until: null,
          archived_at: "2026-05-04T10:00:00.000Z",
        },
      ],
      TODAY,
    );
    expect(result.part_time).toBe(0);
  });

  it("employed_since = null означает «давно»", () => {
    const result = headcountOn(
      [{ employment_type: "borrowed", employed_since: null, employed_until: null, archived_at: null }],
      TODAY,
    );
    expect(result.borrowed).toBe(1);
  });
});
```

Создать `src/lib/marktzugang/calc.test.ts` — перенести содержимое `src/lib/pqkep/calc.test.ts` без изменений, поправив только путь импорта на `./calc`.

- [ ] **Step 2: Убедиться, что тесты падают**

Run: `npm run test:run -- src/lib/marktzugang/headcount.test.ts src/lib/marktzugang/calc.test.ts`
Expected: FAIL — модули не найдены.

- [ ] **Step 3: Написать модули**

Создать `src/lib/marktzugang/headcount.ts`:

```ts
// src/lib/marktzugang/headcount.ts — число занятых для § 6 Abs. 2 S. 2 PostG. No I/O.
// Закон спрашивает «Zahl der Beschäftigten und die Bedingungen der Arbeitsverträge»,
// то есть срез на дату по категориям занятости, а не среднегодовое значение.
import type { EmploymentType } from "@/types/database";

export type HeadcountEmployee = {
  employment_type: EmploymentType;
  employed_since: string | null; // YYYY-MM-DD; null = «давно»
  employed_until: string | null; // YYYY-MM-DD; null = работает
  archived_at: string | null;    // запасная дата ухода для записей без employed_until
};

export type Headcounts = Record<EmploymentType, number>;

// Record<EmploymentType, true> — компилятор требует ровно все значения enum:
// новое значение без строки здесь = ошибка сборки, а не молчаливый ноль на проде.
const CATEGORY_SET: Record<EmploymentType, true> = {
  full_time: true,
  part_time: true,
  mini_job: true,
  temporary: true,
  lent_out: true,
  borrowed: true,
  managing_director: true,
  unknown: true,
};
const CATEGORIES = Object.keys(CATEGORY_SET) as EmploymentType[];

export function emptyHeadcounts(): Headcounts {
  return Object.fromEntries(CATEGORIES.map((c) => [c, 0])) as Headcounts;
}

/** Сколько человек занято на дату, по категориям занятости. */
export function headcountOn(employees: HeadcountEmployee[], today: string): Headcounts {
  const out = emptyHeadcounts();
  for (const e of employees) {
    const start = e.employed_since ?? "0000-01-01";
    if (start > today) continue;
    const end = e.employed_until ?? (e.archived_at ? e.archived_at.slice(0, 10) : null);
    if (end !== null && end < today) continue;
    out[e.employment_type]++;
  }
  return out;
}
```

Создать `src/lib/marktzugang/calc.ts` — перенести `src/lib/pqkep/calc.ts` дословно, поправив только комментарий первой строки на `// Pure Marktzugang helpers. No I/O.` и комментарий про PQ-KEP в `isUnderThreshold` на `// Немецкие Fahrzeugklassen ≤3,5 т: N1 и M1. (N2/N3 — свыше 3,5 т.)`.

- [ ] **Step 4: Убедиться, что тесты проходят**

Run: `npm run test:run -- src/lib/marktzugang/headcount.test.ts src/lib/marktzugang/calc.test.ts`
Expected: PASS.

- [ ] **Step 5: Удалить старые модули и закоммитить**

```bash
git rm src/lib/pqkep/headcount.ts src/lib/pqkep/headcount.test.ts src/lib/pqkep/calc.ts src/lib/pqkep/calc.test.ts
git add src/lib/marktzugang/headcount.ts src/lib/marktzugang/headcount.test.ts src/lib/marktzugang/calc.ts src/lib/marktzugang/calc.test.ts
git commit -m "feat(marktzugang): число занятых на дату вместо среднегодового

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 7: Индекс готовности — `readiness.ts`

Чек-пункты пересобираются под § 6: уходит проверка оборотов, приходит статус регистрации в Anbieterverzeichnis, обязательность справок берётся из маршрута освобождения.

**Files:**
- Create: `src/lib/marktzugang/readiness.ts`
- Create: `src/lib/marktzugang/readiness.test.ts`
- Delete: `src/lib/pqkep/readiness.ts`, `src/lib/pqkep/readiness.test.ts`

**Interfaces:**
- Consumes: `latestByType`, `nachweisStatus`, `NachweisStatus` из Task 3; `exemptionRoute`, `isDocRequired`, `ExemptionRoute` из Task 4; `MA_DOCUMENT_TYPES`, `MaDocumentType`, `MaRegistrationStatus` из Task 1.
- Produces: `ReadinessInput`, `ReadinessTask`, `Readiness`, `ReadinessSourceData`, `buildReadinessInput(src, noticesCoverage): ReadinessInput`, `computeReadiness(input): Readiness`. Используют задачи 11 и 12.

- [ ] **Step 1: Написать падающий тест**

Создать `src/lib/marktzugang/readiness.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { buildReadinessInput, computeReadiness } from "./readiness";
import type { ReadinessInput } from "./readiness";
import { MA_DOCUMENT_TYPES } from "@/types/database";
import type { NachweisStatus } from "./nachweise";

const TODAY = "2026-08-30";

function allDocs(status: NachweisStatus): ReadinessInput["nachweise"] {
  return Object.fromEntries(MA_DOCUMENT_TYPES.map((t) => [t, status])) as ReadinessInput["nachweise"];
}

function input(patch: Partial<ReadinessInput> = {}): ReadinessInput {
  return {
    nachweise: allDocs("ok"),
    route: "none",
    registration: { status: "registered", provisionalUntil: null },
    driversMissingAusweis: 0,
    unknownEmployees: 0,
    profileComplete: true,
    noticesCoverage: { notified: 3, drivers: 3 },
    today: TODAY,
    ...patch,
  };
}

describe("computeReadiness", () => {
  it("всё в порядке — 100 %, задач нет", () => {
    const r = computeReadiness(input());
    expect(r.percent).toBe(100);
    expect(r.tasks).toEqual([]);
  });

  it("не поданное заявление — красная задача", () => {
    const r = computeReadiness(input({ registration: { status: "not_submitted", provisionalUntil: null } }));
    const task = r.tasks.find((t) => t.key === "registration");
    expect(task?.severity).toBe("red");
    expect(task?.labelKey).toBe("maTaskNotSubmitted");
    expect(r.percent).toBeLessThan(100);
  });

  it("отказ — тоже красная задача", () => {
    const r = computeReadiness(input({ registration: { status: "rejected", provisionalUntil: null } }));
    expect(r.tasks.find((t) => t.key === "registration")?.labelKey).toBe("maTaskRejected");
  });

  it("истекающее временное разрешение — жёлтая задача", () => {
    const r = computeReadiness(
      input({ registration: { status: "provisional", provisionalUntil: "2026-10-01" } }),
    );
    const task = r.tasks.find((t) => t.key === "registration");
    expect(task?.severity).toBe("yellow");
    expect(task?.labelKey).toBe("maTaskProvisional");
  });

  it("истёкшее временное разрешение — красная задача", () => {
    const r = computeReadiness(
      input({ registration: { status: "provisional", provisionalUntil: "2026-08-01" } }),
    );
    expect(r.tasks.find((t) => t.key === "registration")?.severity).toBe("red");
  });

  it("временное разрешение с запасом больше 90 дней задачи не создаёт", () => {
    const r = computeReadiness(
      input({ registration: { status: "provisional", provisionalUntil: "2027-03-31" } }),
    );
    expect(r.tasks.find((t) => t.key === "registration")).toBeUndefined();
  });

  it("not_required засчитывается как пройденный пункт", () => {
    const r = computeReadiness(input({ nachweise: allDocs("not_required") }));
    expect(r.percent).toBe(100);
  });

  it("красные задачи идут первыми", () => {
    const r = computeReadiness(
      input({
        nachweise: { ...allDocs("ok"), finanzamt: "expired" },
        unknownEmployees: 2,
      }),
    );
    expect(r.tasks[0].severity).toBe("red");
  });

  it("водители без Ausweis — красное (§ 2a SchwarzArbG)", () => {
    const r = computeReadiness(input({ driversMissingAusweis: 2 }));
    const task = r.tasks.find((t) => t.key === "ausweis");
    expect(task?.severity).toBe("red");
    expect(task?.count).toBe(2);
  });
});

describe("buildReadinessInput", () => {
  it("маршрут освобождения гасит шесть справок Abs. 2-3", () => {
    const result = buildReadinessInput(
      {
        summary: { drivers: { missing: [] } },
        unknownCount: 0,
        nachweiseData: {
          documents: [
            { doc_type: "gueterkraft_lizenz", issued_on: "2024-01-01", valid_until: "2029-01-01" },
          ],
          gueterkraftRequired: true,
        },
        profile: {
          legal_form: "GmbH",
          street: "Hauptstr. 1",
          postal_code: "50667",
          city: "Köln",
          contact_name: "M. Ivanov",
          clients: ["GLS"],
          bnetza_status: "registered",
          bnetza_provisional_until: null,
        },
        today: TODAY,
      },
      { notified: 0, drivers: 0 },
    );
    expect(result.route).toBe("gueterkraft");
    expect(result.nachweise.finanzamt).toBe("not_required");
    expect(result.nachweise.fuehrungszeugnis).toBe("not_required");
    expect(result.nachweise.gueterkraft_lizenz).toBe("ok");
  });

  it("без профиля считает его незаполненным и заявление неподанным", () => {
    const result = buildReadinessInput(
      {
        summary: { drivers: { missing: [] } },
        unknownCount: 0,
        nachweiseData: { documents: [], gueterkraftRequired: false },
        profile: null,
        today: TODAY,
      },
      { notified: 0, drivers: 0 },
    );
    expect(result.profileComplete).toBe(false);
    expect(result.registration.status).toBe("not_submitted");
    expect(result.route).toBe("none");
  });
});
```

- [ ] **Step 2: Убедиться, что тест падает**

Run: `npm run test:run -- src/lib/marktzugang/readiness.test.ts`
Expected: FAIL — модуль не найден.

- [ ] **Step 3: Написать модуль**

Создать `src/lib/marktzugang/readiness.ts`. Ключевые отличия от прежнего файла:

```ts
export type ReadinessInput = {
  /** Статус свежайшей записи каждого типа с учётом маршрута освобождения. */
  nachweise: Record<MaDocumentType, NachweisStatus>;
  route: ExemptionRoute;
  registration: { status: MaRegistrationStatus; provisionalUntil: string | null };
  driversMissingAusweis: number;
  unknownEmployees: number;
  profileComplete: boolean;
  noticesCoverage: { notified: number; drivers: number };
  today: string;
};

export type ReadinessSourceData = {
  summary: { drivers: { missing: unknown[] } };
  unknownCount: number;
  nachweiseData: {
    /** Все записи организации, свежие первыми (issued_on desc, created_at desc). */
    documents: { doc_type: MaDocumentType; issued_on: string; valid_until: string | null }[];
    gueterkraftRequired: boolean;
  };
  profile: {
    legal_form: string;
    street: string;
    postal_code: string;
    city: string;
    contact_name: string;
    clients: string[];
    bnetza_status: MaRegistrationStatus;
    bnetza_provisional_until: string | null;
  } | null;
  today: string;
};
```

`buildReadinessInput` собирает `route = exemptionRoute(nachweiseData.documents, today)`, затем для каждого типа из `MA_DOCUMENT_TYPES` берёт свежайшую запись через `latestByType` и считает
`nachweisStatus(latest ?? null, today, isDocRequired(docType, route, { gueterkraftRequired, registrationStarted }))`, где `registrationStarted = profile !== null && profile.bnetza_status !== "not_submitted"`. Если профиля нет — `registration = { status: "not_submitted", provisionalUntil: null }`.

`computeReadiness` сохраняет прежние чек-пункты (справки, Ausweis, уведомления § 2a, некатегоризированные сотрудники, полнота профиля), убирает пункт оборотов и добавляет:

```ts
  // Регистрация в Anbieterverzeichnis — главный пункт: без записи в реестре
  // оказание почтовых услуг запрещено (§ 4 PostG), штраф до 500 000 €.
  total++;
  const { status, provisionalUntil } = input.registration;
  const daysLeft =
    provisionalUntil === null
      ? null
      : Math.round((Date.parse(provisionalUntil) - Date.parse(input.today)) / 86_400_000);
  if (status === "not_submitted") {
    tasks.push({ key: "registration", severity: "red", labelKey: "maTaskNotSubmitted", href: "/marktzugang/profile" });
  } else if (status === "rejected") {
    tasks.push({ key: "registration", severity: "red", labelKey: "maTaskRejected", href: "/marktzugang/profile" });
  } else if (daysLeft !== null && daysLeft <= 90) {
    tasks.push({
      key: "registration",
      severity: daysLeft < 0 ? "red" : "yellow",
      labelKey: "maTaskProvisional",
      count: daysLeft,
      href: "/marktzugang/profile",
    });
  } else {
    passed++;
  }
```

Все `href` прежних задач переписать с `/pqkep*` на `/marktzugang*`; задача `unknown-employees` ведёт на `/employees`, так как страницы `/pqkep/data` больше нет. Ключи задач: `maTaskDocExpiring`, `maTaskDocExpired`, `maTaskDocMissing`, `maTaskAusweis`, `maTaskNotices`, `maTaskUnknown`, `maTaskProfile` (переименованы в Task 2).

- [ ] **Step 4: Убедиться, что тест проходит**

Run: `npm run test:run -- src/lib/marktzugang/readiness.test.ts`
Expected: PASS, 11 тестов.

- [ ] **Step 5: Удалить старый модуль и закоммитить**

```bash
git rm src/lib/pqkep/readiness.ts src/lib/pqkep/readiness.test.ts
git add src/lib/marktzugang/readiness.ts src/lib/marktzugang/readiness.test.ts
git commit -m "feat(marktzugang): индекс готовности по \u00a7 6 PostG со статусом реестра

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 8: Чтение данных — `query.ts`

**Files:**
- Create: `src/lib/marktzugang/query.ts`
- Delete: `src/lib/pqkep/query.ts`

**Interfaces:**
- Consumes: `headcountOn` (Task 6), `isGueterkraftRequired`, `latestByType` (Task 3), `createClient` из `@/lib/supabase/server`.
- Produces: `getMarktzugangSummary(orgId)`, `getMaProfile(orgId): Promise<MaCompanyProfile | null>`, `getMaHeadcount(orgId, today)`, `getAusweisNoticeCoverage(orgId)`, `getMaNachweise(orgId): Promise<{ documents: MaDocument[]; gueterkraftRequired: boolean }>`, `getMaSubcontractors(orgId)`. Используют задачи 10, 11, 12, 13.

- [ ] **Step 1: Перенести файл и переписать запросы**

```bash
git mv src/lib/pqkep/query.ts src/lib/marktzugang/query.ts
```

Изменения внутри:
- `from("pq_documents")` → `from("ma_documents")`, добавить `file_name` в `select`; сортировка остаётся `issued_on desc, created_at desc` — от неё зависит `latestByType` и список копий.
- `from("pq_company_profiles")` → `from("ma_company_profiles")`; `select` включает шесть полей `bnetza_*` и больше не включает `pq_status`, `pq_number`, `pq_listed_since`.
- `from("pq_subcontractors")` → `from("ma_subcontractors")`; запрос оборотов субподрядчиков удалить целиком.
- `getPqYearData` удалить: обороты и переопределения численности больше не существуют. Вместо него `getMaHeadcount(orgId, today)` — читает сотрудников (`employment_type, employed_since, employed_until, archived_at`, без `is_kep`) и возвращает `{ counts: Headcounts; unknownCount: number }`, где `unknownCount` — число активных с `employment_type = "unknown"`.
- `getPqKepSummary` → `getMarktzugangSummary`, остальные экспорты по схеме `getPq*` → `getMa*`.
- Импорты `@/lib/pqkep/*` → `@/lib/marktzugang/*`.

- [ ] **Step 2: Проверить типы**

Run: `npx tsc --noEmit`
Expected: ошибок в `src/lib/marktzugang/query.ts` нет. Ошибки в ещё не переписанных `actions/pqkep.ts` и страницах на этом шаге ожидаемы.

- [ ] **Step 3: Коммит**

```bash
git add src/lib/marktzugang/query.ts
git commit -m "feat(marktzugang): запросы к ma_* вместо pq_*

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 9: Server actions — `marktzugang.ts`

**Files:**
- Create: `src/lib/actions/marktzugang.ts`
- Delete: `src/lib/actions/pqkep.ts`

**Interfaces:**
- Consumes: `MA_DOCUMENT_TYPES`, `MaDocumentType`, `MaRegistrationStatus` (Task 1), `STORAGE_BUCKETS`, `recordAuditEvent`.
- Produces: `saveMaProfile(input)`, `saveMaRegistration(input)`, `addMaDocument(formData)`, `deleteMaDocument({ id })`, `addMaSubcontractor(formData)`, `archiveMaSubcontractor({ id })`. Используют задачи 10 и 11.

- [ ] **Step 1: Перенести файл**

```bash
git mv src/lib/actions/pqkep.ts src/lib/actions/marktzugang.ts
```

- [ ] **Step 2: Переписать**

- Гард `requireComplianceAccess()` оставить как есть: `getSessionContext()` + `hasModuleAccess(session, "compliance")` с bypass для роли `admin`.
- Удалить экшены оборотов, оборотов субподрядчиков и переопределений численности.
- Все `from("pq_*")` → `from("ma_*")`; `entityType: "pq_document"` → `"ma_document"`.
- В `addMaDocument`: валидация `MA_DOCUMENT_TYPES.includes(docType)`; после успешной загрузки писать в строку не только `file_path`, но и `file_name: file.name` (исходное имя, до санитизации — оно нужно для скачивания). Порядок «валидируем файл → insert → upload → update» сохранить: он не оставляет записей без файла при отказе по размеру.
- Поле `label` в форме больше не заполняется (тип `krankenkasse` удалён), но колонка остаётся — при insert передавать `label: ""`.
- Новый экшен:

```ts
export async function saveMaRegistration(input: {
  bnetza_status: MaRegistrationStatus;
  bnetza_applied_on: string | null;
  bnetza_stammnummer: string;
  bnetza_registered_on: string | null;
  bnetza_provisional_until: string | null;
  bnetza_note: string;
}) {
  const session = await requireComplianceAccess();
  assertCanWrite(session);
  const supabase = await createClient();
  const orgId = session.organization!.id;

  // upsert по organization_id: профиль 1:1 с организацией, строки может ещё не быть.
  // organization_id ПОСЛЕ спреда: аргументы server action приходят с клиента,
  // подсунутый input.organization_id не должен перекрыть пин организации.
  // .select("id") подтверждает, что запись реально прошла — RLS-промах отдаёт
  // ноль строк без ошибки (грабли «тихий отказ»).
  const { data, error } = await supabase
    .from("ma_company_profiles")
    .upsert({ ...input, organization_id: orgId }, { onConflict: "organization_id" })
    .select("id");
  if (error) throw new Error(error.message);
  if (!data?.length) throw new Error("registration_save_denied");

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "ma_registration",
    entityId: orgId,
    action: "updated",
    payload: { status: input.bnetza_status, stammnummer: input.bnetza_stammnummer },
  });
  revalidatePath("/marktzugang");
  revalidatePath("/marktzugang/profile");
  revalidatePath("/reminders");
}
```

- Все `revalidatePath("/pqkep…")` → `/marktzugang…`.

- [ ] **Step 3: Прогнать security-guard**

Запустить сабагента `security-guard` на `src/lib/actions/marktzugang.ts`. Он проверяет гарды, привязку к организации и права модуля. Устранить найденное.

- [ ] **Step 4: Коммит**

```bash
git add src/lib/actions/marktzugang.ts
git commit -m "feat(marktzugang): server actions, статус регистрации BNetzA

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 10: Карточка справки и страница документов

Здесь закрывается требование «любое число копий, просмотр и скачивание каждой».

**Files:**
- Create: `src/components/marktzugang/nachweis-card.tsx`
- Create: `src/app/(app)/marktzugang/documents/page.tsx`
- Delete: `src/components/pqkep/nachweis-card.tsx`, `src/app/(app)/pqkep/documents/page.tsx`

**Interfaces:**
- Consumes: `NACHWEIS_RULES`, `MA_DOC_NAME_KEY`, `nachweisStatus`, `nachweisValidUntil` (Task 3); `downloadUrl`, `displayFileName` (Task 5); `addMaDocument`, `deleteMaDocument` (Task 9); `getMaNachweise` (Task 8); `exemptionRoute`, `isDocRequired`, `EXEMPTION_LABEL_KEY` (Task 4).
- Produces: компонент `NachweisCard` со свойствами `{ locale, docType, entries, required, routeLabelKey, today, signedUrls, showValidUntil, canEdit, isAdmin }`.

- [ ] **Step 1: Перенести компонент**

```bash
git mv src/components/pqkep/nachweis-card.tsx src/components/marktzugang/nachweis-card.tsx
```

- [ ] **Step 2: Переписать карточку**

- Убрать `latestByTypeAndLabel` / `worstNachweisStatus` / проп `showLabel` / поле ввода `label`: на тип теперь одна свежайшая запись, остальные — копии.
- `const [latest, ...copies] = entries;` — `entries` уже отсортированы свежими вперёд.
- `CYCLE_KEY.quarterly` → `"maCycleQuarterly"`, остальные ключи циклов — `ma*`.
- Под названием цикла для типов с «конвенционным» сроком (`schuldnerverzeichnis`, `finanzamt`, `gemeindesteueramt`, `fuehrungszeugnis`) показывать подпись `t(locale, "maCycleConvention")` мелким шрифтом — чтобы срок не читался как требование закона.
- Для статуса `not_required` показывать, каким маршрутом снят: `t(locale, routeLabelKey)`.
- Ссылки на файл вынести в общий фрагмент и использовать И для свежей записи, И для каждой копии в истории:

```tsx
function FileLinks({ doc, url, locale }: { doc: MaDocument; url: string | null; locale: Locale }) {
  if (!url) return null;
  const name = displayFileName(doc.file_name, doc.file_path, doc.id);
  return (
    <span className="flex shrink-0 items-center gap-3">
      <a href={url} target="_blank" rel="noreferrer" className="text-xs font-medium text-accent hover:underline">
        {t(locale, "maDocOpenFile")}
      </a>
      {/* download= в подписанной ссылке переводит просмотр в скачивание
          под исходным именем; в пути имя санитизировано (см. files.ts). */}
      <a href={downloadUrl(url, name)} className="text-xs font-medium text-accent hover:underline">
        {t(locale, "maDocDownload")}
      </a>
    </span>
  );
}
```

- Заголовок блока копий: `{t(locale, "maDocCopies")} ({copies.length})`, внутри у каждой копии — дата, имя файла, `FileLinks` и (для admin) кнопка удаления. Блок остаётся `<details>`, но раскрывается по клику и показывает ВСЕ копии без ограничения по числу.
- Форма загрузки не меняется по составу полей, кроме удалённого `label`; `accept="application/pdf,image/*"` оставить.

- [ ] **Step 3: Переписать страницу документов**

```bash
git mv "src/app/(app)/pqkep/documents/page.tsx" "src/app/(app)/marktzugang/documents/page.tsx"
```

Внутри: `getMaNachweise`, обход по `MA_DOCUMENT_TYPES`, вычисление маршрута
`const route = exemptionRoute(documents, today)` и обязательности
`isDocRequired(docType, route, { gueterkraftRequired, registrationStarted })`, где
`registrationStarted` берётся из профиля. `UNTIL_EXPIRY_TYPES` сводится к
`["gueterkraft_lizenz"]`. Редирект неавторизованных и проверка
`isAdmin(session) || hasModuleAccess(session, "compliance")` — без изменений, но
`redirect("/fleet")` остаётся прежним.

Сверху страницы — плашка с текущим маршрутом: `t(locale, EXEMPTION_LABEL_KEY[route])`, и при
маршрутах `gueterkraft`/`zuverlaessigkeit` дополнительно `t(locale, "maExemptionHint")`
(признание ведомством не подтверждено).

- [ ] **Step 4: Проверить сборку**

Run: `npm run build`
Expected: сборка проходит либо падает только на ещё не переписанных файлах из Task 11–12.

- [ ] **Step 5: Коммит**

```bash
git add src/components/marktzugang src/app/\(app\)/marktzugang
git commit -m "feat(marktzugang): реестр справок — копии, просмотр и скачивание

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 11: Обзор, профиль, субподрядчики, меню

**Files:**
- Create: `src/app/(app)/marktzugang/page.tsx`, `.../profile/page.tsx`, `.../subcontractors/page.tsx`, `.../loading.tsx`
- Create: `src/components/marktzugang/readiness-ring.tsx`
- Modify: `src/components/layout/app-shell.tsx:34`, `:143`
- Delete: `src/app/(app)/pqkep/` целиком, `src/components/pqkep/readiness-ring.tsx`

**Interfaces:**
- Consumes: `buildReadinessInput`, `computeReadiness` (Task 7); `getMarktzugangSummary`, `getMaProfile`, `getMaHeadcount`, `getMaNachweise`, `getAusweisNoticeCoverage`, `getMaSubcontractors` (Task 8); `saveMaProfile`, `saveMaRegistration`, `addMaSubcontractor`, `archiveMaSubcontractor` (Task 9).
- Produces: маршруты `/marktzugang`, `/marktzugang/profile`, `/marktzugang/subcontractors`.

- [ ] **Step 1: Перенести страницы**

```bash
git mv "src/app/(app)/pqkep/page.tsx" "src/app/(app)/marktzugang/page.tsx"
git mv "src/app/(app)/pqkep/loading.tsx" "src/app/(app)/marktzugang/loading.tsx"
git mv "src/app/(app)/pqkep/profile/page.tsx" "src/app/(app)/marktzugang/profile/page.tsx"
git mv "src/app/(app)/pqkep/data/page.tsx" "src/app/(app)/marktzugang/subcontractors/page.tsx"
git mv src/components/pqkep/readiness-ring.tsx src/components/marktzugang/readiness-ring.tsx
```

- [ ] **Step 2: Страница обзора `/marktzugang`**

Сверху — блок регистрации (главное на экране): бейдж статуса, Stammnummer, дата подачи, дата внесения, срок vorläufige Berechtigung. Цвета бейджа: `not_submitted` и `rejected` — `bg-danger/15 text-danger`; `submitted` и `provisional` — `bg-warning/15 text-warning`; `registered` — `bg-success/15 text-success`.

При `bnetza_status === "not_submitted"` под бейджем — предупреждение `t(locale, "maFineWarning")` в красной плашке.

Ниже — кольцо готовности и «Требует действий» как раньше, затем «Разделы» со ссылками на `/marktzugang/profile`, `/marktzugang/documents`, `/marktzugang/subcontractors`, `/marktzugang/report`, и компактная строка сотрудников/водителей. Убрать блок оборотов и ссылку на удалённую `/pqkep/data`.

- [ ] **Step 3: Страница профиля**

Оставить Stammdaten (§ 6 Abs. 1): Rechtsform, HR, адрес, филиалы, Auftraggeber, контакт. Секцию PQ-статуса (`pq_status` / `pq_number` / `pq_listed_since`) заменить на секцию «Registrierung im Anbieterverzeichnis» с полями `bnetza_status` (`<Select>` на пять значений), `bnetza_applied_on`, `bnetza_stammnummer`, `bnetza_registered_on`, `bnetza_provisional_until`, `bnetza_note`, сохраняемыми через `saveMaRegistration`.

У поля `bnetza_provisional_until` — подсказка, что по общему правилу это 31.03.2027, но дата берётся из уведомления ведомства, поэтому поле редактируемое.

- [ ] **Step 4: Страница субподрядчиков**

Из бывшей `data/page.tsx` оставить ТОЛЬКО секцию `pqSubcontractorsTitle` (после Task 2 — `maSubcontractorsTitle`): список, форма добавления, архивирование. Удалить секции численности и оборотов вместе с полями `sub-<id>-<year>`. Предупреждение о некатегоризированных сотрудниках (`maUnknownWarning`) оставить, ссылка ведёт на `/employees`.

- [ ] **Step 5: Меню**

В `src/components/layout/app-shell.tsx`: в списке маршрутов модуля (строка 34) `"/pqkep"` → `"/marktzugang"`; в пункте меню (строка 143) `href: "/marktzugang"`, подпись `t("marktzugang")`.

Добавить ключ подписи:
```bash
npm run i18n:add -- marktzugang "Marktzugang" "Доступ на рынок" "Acces pe piață" "Market access" "Pazara erişim" "Dostęp do rynku"
```

- [ ] **Step 6: Удалить остатки старого модуля**

```bash
git rm -r "src/app/(app)/pqkep" src/components/pqkep 2>/dev/null || true
rmdir src/lib/pqkep 2>/dev/null || true
```

Run: `grep -rn "pqkep" src/ | grep -v marktzugang`
Expected: пусто, кроме файлов, переписываемых в Task 12.

- [ ] **Step 7: Проверить в браузере**

Run: `npm run dev`, открыть `/marktzugang`, `/marktzugang/profile`, `/marktzugang/documents`, `/marktzugang/subcontractors`.
Expected: страницы открываются, бейдж статуса виден, кольцо считается. Сверить порт из вывода `npm run dev` с адресом в браузере — на 3000 может висеть next-server с прошлой сессии. Сделать скриншот `/marktzugang` и `/marktzugang/documents` для подтверждения.

- [ ] **Step 8: Коммит**

```bash
git add -A src/app src/components src/lib
git commit -m "feat(marktzugang): обзор, профиль с регистрацией BNetzA, субподрядчики

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 12: Печатная шпаргалка § 6 и снос PQ-вывода

Взамен PQ-отчёта и Excel-бланка — одна печатная страница, по которой заполняют онлайн-форму Bundesnetzagentur.

**Files:**
- Create: `src/lib/report/marktzugang-report-data.ts`
- Create: `src/lib/report/marktzugang-report-html.ts`
- Create: `src/lib/report/marktzugang-report-html.test.ts`
- Create: `src/app/(app)/marktzugang/report/route.ts`
- Delete: `src/lib/report/pqkep-report-html.ts`, `pqkep-report-html.test.ts`, `pqkep-report-data.ts`, `src/app/api/pqkep/export/route.ts`, `src/app/(app)/pqkep/report/route.ts`, `src/components/landing/pqkep-report-preview.tsx`

**Interfaces:**
- Consumes: `getMaProfile`, `getMaHeadcount`, `getMaNachweise`, `getMarktzugangSummary` (Task 8); `exemptionRoute`, `EXEMPTION_LABEL_KEY` (Task 4); `MA_DOC_NAME_KEY`, `nachweisStatus`, `nachweisValidUntil`, `latestByType` (Task 3).
- Produces: `buildMarktzugangReport(orgId, today)` → данные отчёта; `renderMarktzugangReportHtml(data, locale): string`; маршрут `GET /marktzugang/report`.

- [ ] **Step 1: Написать падающий тест рендера**

Создать `src/lib/report/marktzugang-report-html.test.ts` по образцу существующего `pqkep-report-html.test.ts` (структура ассертов та же — проверка наличия секций и экранирования). Обязательные проверки:

```ts
it("содержит все пять секций § 6", () => {
  const html = renderMarktzugangReportHtml(sample, "de");
  expect(html).toContain("§ 6 Abs. 1");
  expect(html).toContain("§ 6 Abs. 2 S. 2");
  expect(html).toContain("§ 6 Abs. 3");
  expect(html).toContain("§ 6 Abs. 4");
  expect(html).toContain("Stammnummer");
});

it("подписан как шпаргалка, а не как подаваемый документ", () => {
  const html = renderMarktzugangReportHtml(sample, "de");
  expect(html).toContain("kein einzureichendes Dokument");
});

it("экранирует пользовательский ввод", () => {
  const html = renderMarktzugangReportHtml(
    { ...sample, profile: { ...sample.profile, city: '<script>alert(1)</script>' } },
    "de",
  );
  expect(html).not.toContain("<script>alert(1)</script>");
  expect(html).toContain("&lt;script&gt;");
});
```

- [ ] **Step 2: Убедиться, что тест падает**

Run: `npm run test:run -- src/lib/report/marktzugang-report-html.test.ts`
Expected: FAIL — модуль не найден.

- [ ] **Step 3: Написать отчёт**

`marktzugang-report-data.ts` собирает данные пятью секциями, `marktzugang-report-html.ts` рендерит HTML под печать (переиспользовать стили и функцию экранирования из удаляемого `pqkep-report-html.ts` — их переносим, а не пишем заново):

1. **§ 6 Abs. 1** — Rechtsform, наименование, HR, адрес и филиалы, контактное лицо, вид и область деятельности, список Auftraggeber.
2. **§ 6 Abs. 2 S. 2 — Betriebsmittel** (`maVehiclesSection`): таблица активных машин с классами M1/N1/N2/N3 и итог по ≤3,5 т / >3,5 т.
3. **§ 6 Abs. 2 S. 2 — Beschäftigte** (`maStaffSection`): число занятых по категориям на дату отчёта.
4. **§ 6 Abs. 2 S. 1 и Abs. 3** — чеклист документов: название, дата выдачи, действует до, статус.
5. **§ 6 Abs. 4 и регистрация** — действующий маршрут освобождения и что он снимает; статус заявления, Stammnummer, дата подачи, дата внесения, срок vorläufige Berechtigung.

В шапке — `t(locale, "maReportTitle")`, под ней `t(locale, "maReportHint")` («Ausfüllhilfe … kein einzureichendes Dokument»). Дата генерации в подвале.

`src/app/(app)/marktzugang/report/route.ts` — по образцу удаляемого `pqkep/report/route.ts`: гард сессии и модуля, `new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } })`.

- [ ] **Step 4: Убедиться, что тест проходит**

Run: `npm run test:run -- src/lib/report/marktzugang-report-html.test.ts`
Expected: PASS.

- [ ] **Step 5: Удалить PQ-вывод**

```bash
git rm src/lib/report/pqkep-report-html.ts src/lib/report/pqkep-report-html.test.ts \
       src/lib/report/pqkep-report-data.ts src/components/landing/pqkep-report-preview.tsx
git rm -r src/app/api/pqkep
```

Если `pqkep-report-preview.tsx` используется на лендинге — убрать его использование из страницы лендинга вместе с файлом.

Run: `grep -rn "pqkep\|PqKep\|pq_documents\|pq_company_profiles" src/`
Expected: пусто.

- [ ] **Step 6: Коммит**

```bash
git add -A src/lib/report src/app src/components
git commit -m "feat(marktzugang): печатная шпаргалка \u00a7 6 вместо PQ-отчёта и Excel-бланка

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 13: Напоминания

**Files:**
- Modify: `src/lib/reminders/query.ts`
- Test: `src/lib/reminders/route.test.ts` (существующий, дополнить)

**Interfaces:**
- Consumes: `NACHWEIS_RULES`, `MA_DOC_NAME_KEY`, `latestByType`, `nachweisStatus`, `nachweisValidUntil`, `isGueterkraftRequired` (Task 3); `exemptionRoute`, `isDocRequired` (Task 4); `ausweisValid` (Task 6).
- Produces: элементы ленты напоминаний категории `compliance`, включая два новых по регистрации.

- [ ] **Step 1: Написать падающий тест**

Дополнить `src/lib/reminders/route.test.ts` (или создать `src/lib/reminders/marktzugang.test.ts`, если существующий тест не про это) проверками чистой части: не поданное заявление даёт элемент с ключом `maTaskNotSubmitted`, а `provisional` с датой ближе 90 дней — с ключом `maTaskProvisional`. Если логика в `query.ts` завязана на I/O, вынести расчёт срочности в чистую функцию `registrationReminder(profile, today)` в `src/lib/marktzugang/readiness.ts` и тестировать её.

- [ ] **Step 2: Убедиться, что тест падает**

Run: `npm run test:run -- src/lib/reminders`
Expected: FAIL.

- [ ] **Step 3: Обновить ленту**

- Импорты `@/lib/pqkep/*` → `@/lib/marktzugang/*`.
- Блок справок: `PQ_DOCUMENT_TYPES` → `MA_DOCUMENT_TYPES`, `latestByTypeAndLabel` → `latestByType`, обязательность через `isDocRequired(docType, route, …)` — освобождённые типы не должны напоминать о себе.
- Два новых элемента: `bnetza_status === "not_submitted"` → красный, `maTaskNotSubmitted`; `bnetza_status === "provisional"` и до `bnetza_provisional_until` ≤ 90 дней → `maTaskProvisional` (красный, если дата уже прошла).
- Ссылки элементов — на `/marktzugang*`.

- [ ] **Step 4: Убедиться, что тесты проходят**

Run: `npm run test:run -- src/lib/reminders`
Expected: PASS.

- [ ] **Step 5: Коммит**

```bash
git add src/lib/reminders
git commit -m "feat(marktzugang): напоминания о сроке регистрации и справках

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 14: Seed, полная проверка, миграция в облако

**Files:**
- Modify: `scripts/seed-pilot.ts`

**Interfaces:**
- Consumes: всё предыдущее.
- Produces: рабочий пилотный набор данных и зелёные проверки.

- [ ] **Step 1: Обновить seed**

В `scripts/seed-pilot.ts`: убрать засев `pq_revenues`, `pq_subcontractor_revenues`, `pq_headcount_overrides` и поля `is_kep` у сотрудников; переименовать таблицы на `ma_*`; в профиль организации добавить `bnetza_status: "provisional"`, `bnetza_applied_on`, `bnetza_stammnummer: "812345"`, `bnetza_provisional_until: "2027-03-31"`; засеять по одной справке каждого из девяти типов, включая `zuverlaessigkeitsnachweis` со свежей датой — чтобы на пилоте было видно оба состояния маршрута.

**Грабли:** `scripts/seed-pilot.ts` сам читает `.env.local` и перезаписывает уже экспортированные переменные — переменной окружения в командной строке базу не переключить.

Run: `npm run db:reset && npm run seed`
Expected: сид отрабатывает без ошибок.

- [ ] **Step 2: Прогнать сабагентов-проверяющих**

Запустить `i18n-parity` (паритет 6 локалей и отсутствие захардкоженных строк) и `slice-check` (полнота вертикального среза). Устранить найденное.

- [ ] **Step 3: Полная проверка**

Run: `npm run lint && npm run test:run && npm run build`
Expected: всё зелёное. Приложить вывод; при падении — чинить, а не отмечать задачу выполненной.

- [ ] **Step 4: Визуальная проверка**

Run: `npm run dev` — открыть `/marktzugang`, `/marktzugang/profile`, `/marktzugang/documents`, `/marktzugang/subcontractors`, `/marktzugang/report`, `/reminders`.

Проверить руками:
- бейдж статуса показывает все пять состояний (менять статус на странице профиля);
- загрузка PDF работает, файл появляется в свежей записи;
- вторая загрузка того же типа уводит первую в блок «Копии», обе доступны;
- «Открыть» показывает файл, «Скачать» скачивает его под исходным именем, включая имя с кириллицей или умляутами;
- при загруженной действующей Güterkraftverkehrslizenz шесть справок Abs. 2–3 гаснут как `not_required` с подписью маршрута;
- напоминание о сроке vorläufige Berechtigung видно в `/reminders`.

Сделать скриншоты `/marktzugang` и `/marktzugang/documents` (с раскрытым блоком копий). Временные png удалить после проверки.

- [ ] **Step 5: Отдать миграцию пользователю**

Выдать в чат полным текстом `supabase/migrations/20260830120000_076_marktzugang.sql` для SQL Editor в Supabase Dashboard, вместе с запросом-проверкой из Task 1 Step 4. Дождаться подтверждения И результата проверочного запроса — «применено» на слово не принимать.

Только после этого код можно пушить: миграция должна быть в облаке раньше зависимого кода.

- [ ] **Step 6: Финальный коммит**

```bash
git add -A
git commit -m "feat(marktzugang): seed и пилотные данные под \u00a7 6 PostG

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

Пуш — только по команде пользователя (`/ship`).

---

## Проверка плана на соответствие спеке

| Раздел спеки | Задачи |
|---|---|
| 2. Правовая база § 6 | 3 (циклы), 4 (маршруты), 12 (структура отчёта) |
| 3.1 Реестр 10 → 9 типов | 1 (enum), 3 (правила), 2 (названия) |
| 3.2 Маршруты освобождения | 4, применение — 7, 10, 13 |
| 3.3 Блок регистрации BNetzA | 1 (колонки), 9 (экшен), 11 (UI), 7 и 13 (задачи и напоминания) |
| 3.4 Что удаляется | 1 (таблицы, колонка, строки), 6 (среднегодовое), 11 (секции), 12 (отчёт и Excel) |
| 3.5 Переименование | 1 (таблицы), 2 (ключи), 3–13 (папки и маршруты) |
| 4. Миграция 076 | 1 |
| 5. Чистая логика | 3, 4, 5, 6, 7 |
| 6. Server actions | 9 |
| 7. Страницы | 10, 11 |
| 8. Шпаргалка § 6 | 12 |
| 9. Напоминания | 13 |
| 10. i18n | 2, плюс ключ меню в 11 |
| 11. Порядок работ | порядок задач 1 → 14 |
| Требование «копии, просмотр, скачивание» | 1 (`file_name`), 5 (ссылки), 10 (UI), 14 (проверка) |
