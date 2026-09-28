# KEPwise — модуль «Marktzugang»

> Исходное ТЗ владельца продукта (Victorin), 28.09.2026, v2. Сохранено как пришло,
> без правок. Наш спек реализации под архитектуру KEPwise — отдельным файлом
> `2026-09-28-marktzugang-v2-design.md`.

Техническое задание v2 (полное) — реестр документов, AI-проверка, три списка, экспорт
Версия: 2.0 · Дата: 28.09.2026 · Автор: Victorin (Product Owner) Заменяет: KEPwise_Marktzugang_TZ_dopolnenie.md Все правовые данные перепроверены по официальным источникам 28.09.2026 (ссылки в разделе 15).

## 0. Коротко — что строим

Unternehmer (субподрядчик GLS/DPD) должен одновременно выполнять три разных набора требований. Сейчас в приложении они смешаны в один список и один прогресс-бар — это ошибка, которая даёт ложные тревоги («штраф 500 000 €» при просто незаполненном поле).

Новый модуль:

- Один реестр документов — каждый документ загружается один раз.
- AI читает каждый загруженный документ: определяет тип, извлекает данные (даты, названия, номера, количество сотрудников), сверяет с данными фирмы в приложении.
- Движок правил находит проблемы: не тот документ, просрочен, не то имя фирмы, не хватает страховой кассы, числа не сходятся и т.д.
- Три отдельных трекера: BNetzA (закон), PQ-KEP (сертификация), GLS (договор).
- Три отдельных экспорта.
- Напоминания до истечения сроков.

Приложение ничего не подаёт от имени клиента и не выдаёт юридических заключений. Оно показывает «что есть / чего нет / что выглядит подозрительно».

## 1. Правовая база (проверено 28.09.2026)

### 1.1 Bundesnetzagentur — Anbieterverzeichnis (ЗАКОН, обязательно)

Основание: § 4, § 6 PostG (новый PostG после PostModG). Регистрация обязательна с 18.07.2024.
Старые регистрации по § 36 PostG (Anzeige, «Registrierungsbestätigung … nach § 36 Postgesetz») больше НЕ действуют. Переходный период для них закончился 19.08.2026. Все обязаны подать новую заявку.
С 19.08.2026 работать без внесения в реестр можно только если BNetzA приняла заявку к рассмотрению («zur weiteren Bearbeitung angenommen») — и только до 31.03.2027. Просто «подал» — недостаточно.
Штраф: bis zu 500.000 € (§ 111 Abs. 1 Nr. 1 PostG). Это максимум, не фиксированная сумма. В UI писать только «до 500 000 €».
Подача: онлайн-форма BNetzA. Для GmbH — только через ELSTER-Unternehmenskonto; для физлиц — BundID.

Документы для заявки — вариант A (есть лицензия):
- Erlaubnis nach § 3 GüKG или EU-Gemeinschaftslizenz (VO (EG) 1072/2009) → заменяет документы варианта B.

Документы — вариант B (нет лицензии):
- Kopie der Gewerbeanmeldung (Empfangsbescheinigung)
- Selbstauskunft aus dem Schuldnerverzeichnis (vollstreckungsportal.de), актуальная
- Bescheinigung in Steuersachen — от Finanzamt И от Gemeindesteueramt (две разные бумаги)
- Erklärung über anhängige Straf- und Ermittlungsverfahren (декларация)

После подачи:
- Клиент получает Stammnummer / номер заявки.
- С этим номером каждый Geschäftsführer заказывает Führungszeugnis zur Vorlage bei einer Behörde (Belegart O) — он идёт напрямую из Bundesamt für Justiz в BNetzA. Приложение его не получает и не хранит, только отслеживает статус «заказан / не заказан».
- В форме также спрашивают данные о предприятии: транспорт (≤3,5 т / >3,5 т), сотрудники, существенные условия труда. Приложение подготавливает эти данные для копирования.

Исключение (не реализовывать без юриста): § 6 допускает Zuverlässigkeitsnachweis аккредитованного органа (не старше 12 месяцев). Может ли PQ-KEP-сертификат быть таким доказательством — не подтверждено. Пока не показывать как вариант.

### 1.2 PQ-KEP — Präqualifikation (ДОГОВОР, требуют GLS/DPD)

Частная сертификация, Zertifizierung Bau GmbH (Berlin). Основание — § 28e Abs. 3g SGB IV (освобождение заказчика от ответственности за соцвзносы субподрядчика).
Актуальный список: «Grundlagen PQ-KEP» версия 3.0.2_800_v7.4 от 12.08.2026.
Зависимость: PQ-KEP теперь требует подтверждение внесения в Anbieterverzeichnis BNetzA (или подтверждение заявки). То есть BNetzA — шаг 1, PQ-KEP — шаг 2.

| # | Документ | Периодичность |
|---|---|---|
| 1 | Bestätigung Eintrag Anbieterverzeichnis BNetzA (или Antragsbestätigung) | при изменении |
| 2 | Handelsregisterauszug | ежегодно / при изменении |
| 3 | Gewerbeanmeldung | при изменении |
| 4 | IHK-Bescheinigung (Berufsregister) | ежегодно |
| 5 | Eigenerklärungen (форма PQ-KEP, подпись GF) | ежегодно |
| 6 | Bescheinigung in Steuersachen (Finanzamt), все 4 вида налогов: USt, GewSt, LSt, KSt | ежегодно |
| 7 | qualifizierte Unbedenklichkeitsbescheinigung Berufsgenossenschaft (BG Verkehr) с Lohnsummen | до окончания срока в документе |
| 8 | Auskunft aus dem Gewerbezentralregister | ежегодно |
| 9 | Güterkraftverkehrslizenz (если есть ТС >3,5 т) | до окончания срока |
| 10 | Unbedenklichkeitsbescheinigung(en) всех Krankenkassen, где застрахованы сотрудники, с числом сотрудников (+ Minijob-Zentrale, если есть Minijobber'ы) | каждые 3 месяца; не старше 3 месяцев на момент проверки |

Eigenerklärung — обязательные данные (приложение предзаполняет):
- сотрудники по категориям: Vollzeit / Teilzeit / Minijob / befristet / Leiharbeit — за 2024, 2025, текущий 2026;
- ТС ≤3,5 т и >3,5 т;
- субподрядчики (есть/нет, кто);
- оборот общий и оборот KEP за 2024 и 2025 — обязательно (ручной ввод, в приложении этих данных нет).

Изменения данных фирмы сообщать в PQ-KEP в течение 10 рабочих дней → напоминание.

Без сотрудников: вместо справок касс — Mitgliedsbescheinigung кассы Geschäftsführer'а.

### 1.3 Требования GLS (ДОГОВОР)

Отдельный список из договора GLS (сейчас в приложении ~14 пунктов: Briefbogen, Bonitätsauskunft, Handelsregisterauszug, Gewerbezentralregister, Führungszeugnis des Frachtführers, Vorsteuerabzugsberechtigung, qualifizierte UBB BG, IHK, PQ-KEP-Zertifikat, Bescheinigung in Steuersachen, UB Krankenkassen и т.д.).

Этот список нельзя «вшивать» в код — он зависит от договора и может отличаться у DPD/Hermes. Хранить в таблице правил (раздел 3.2), редактируемой админом.
Штраф 500 000 € к списку GLS не относится. Никаких упоминаний BNetzA-штрафа в GLS-трекере.

## 2. Главные принципы (обязательно)

- Три списка — три трекера. Никакого общего процента «готовности Marktzugang».
- Документ загружается один раз, помечается тегами (BNetzA / PQ-KEP / GLS), засчитывается во все списки, где нужен.
- Цвета:
  - зелёный — документ есть, валиден;
  - жёлтый — истекает в ближайшие N дней или AI нашёл что-то подозрительное («проверить»);
  - красный — только подтверждённое: документ просрочен, или клиент сам отметил «заявку в BNetzA не подавал», или в документе явно негатив (налоговые долги, долги по взносам);
  - серый — не загружено / не заполнено. Пустое поле ≠ красный.
- Запрещённые формулировки: «недействителен», «отклонено», «вы нарушаете закон», «штраф 500 000 €» (без «до»). Используем: «не соответствует требованию X», «проверьте», «похоже, что…».
- Каждое значение, которое AI извлёк (особенно даты), клиент подтверждает одним тапом перед тем как оно попадёт в расчёт сроков.
- Правила — данные, не код. Требования меняются (PQ-KEP поменял список в августе 2026). Меняем строку в таблице, а не релиз.

## 3. Модель данных (Supabase, RLS по tenant_id на всех таблицах)

### 3.1 company_profile (данные фирмы, эталон для сверки)

```
tenant_id, legal_name, legal_form, address_street, address_zip, address_city,
hrb_number, register_court, betriebsnummer, steuernummer, ust_id,
ihk_ident_nr, bg_unternehmensnummer, pq_kep_reg_nr, bnetza_stammnummer,
geschaeftsfuehrer[] (name, birth_date — только если нужно для Führungszeugnis-трекинга),
has_vehicles_over_3_5t (bool), has_employees (bool)
```

Заполняется при онбординге + автоматически предлагается из первых распознанных документов (с подтверждением).

### 3.2 document_types (справочник правил — редактирует только админ KEPwise)

```
code                 -- 'STEUER_FA', 'STEUER_GEMEINDE', 'UB_KK', 'UBB_BG_QUAL', 'UBB_BG_SIMPLE',
                     -- 'GZR', 'SCHULDNER', 'GEWERBE', 'HRA', 'IHK', 'BNETZA_AV', 'BNETZA_36_OLD',
                     -- 'PQ_CERT', 'GUEKG', 'EU_LIZENZ', 'STRAF_ERKL', 'EIGENERKL_PQ', 'BRIEFBOGEN',
                     -- 'BONITAET', 'VORSTEUER', 'FZ_FRACHTFUEHRER', 'UB_MINIJOB', 'OTHER'
name_de, name_ro, name_ru
issuer_hint          -- «Finanzamt», «AOK/TK/…», «BG Verkehr», «Bundesamt für Justiz» …
recognition_hints    -- ключевые фразы для классификации (JSON)
max_age_days         -- напр. UB_KK=90, STEUER_FA=365, GZR=365, HRA=365, IHK=365, SCHULDNER=90*
validity_source      -- 'issue_date+max_age' | 'explicit_valid_until' | 'on_change'
multi_instance       -- true для UB_KK (по одной на каждую кассу)
is_superseded_by     -- напр. BNETZA_36_OLD → BNETZA_AV
sensitivity          -- 'normal' | 'high' (STRAF_ERKL, личные данные GF)
active_from, active_to  -- версионирование правил
```

\* SCHULDNER — «актуальная», точный срок не нормирован; ставим 90 дней как настраиваемое значение.

### 3.3 requirement_lists и list_requirements

```
requirement_lists: code ('BNETZA','PQKEP','GLS','DPD'...), name, version, source_url, valid_from
list_requirements: list_code, doc_type_code, is_mandatory, condition
                   -- condition: напр. 'has_vehicles_over_3_5t', 'route=B', 'has_employees'
                   sort_order
```

### 3.4 documents (реестр)

```
id, tenant_id, doc_type_code, file_path (private bucket), file_hash (sha256, для дублей),
pages, uploaded_by, uploaded_at,
issuer_name, issue_date, valid_until (явная или вычисленная),
extracted_json      -- всё, что вытащил AI
extraction_confidence (0..1)
user_confirmed_at, user_confirmed_by   -- подтверждение ключевых полей
status              -- 'processing'|'needs_confirmation'|'ok'|'warning'|'expired'|'rejected_quality'
supersedes_id       -- новая версия заменяет старую; старая остаётся в истории
tags[]              -- вычисляются из list_requirements, клиент не редактирует вручную
```

### 3.5 document_findings (результаты проверок)

```
id, document_id (nullable — для «документ отсутствует»), tenant_id, list_code,
rule_code, severity ('info'|'warning'|'critical'), message_key, params_json,
status ('open'|'resolved'|'dismissed_by_user'), dismissed_reason, created_at
```

Клиент может «отклонить» предупреждение с причиной (например, «AOK исправит имя позже») — это пишется в audit_log.

### 3.6 bnetza_application

```
tenant_id, route ('A_license'|'B_documents'), status ('not_filed'|'filed'|'accepted'|'registered'|'rejected'),
filed_at, accepted_at, registered_at, stammnummer, elster_account_ready (bool),
fz_ordered[] (по каждому GF: ordered_at), confirmation_doc_id
```

### 3.7 health_insurers_employees (для сверки справок касс)

Нужно поле employees.krankenkasse (название кассы) в модуле «Angajați». Без него невозможно проверить, что есть справки от всех касс.

### 3.8 audit_log

Каждая загрузка, каждый просмотр документов с sensitivity='high', подтверждение, отклонение предупреждения, экспорт.

### 3.9 ⚠️ ИНТЕГРАЦИЯ С ДРУГИМИ МОДУЛЯМИ — ОБЯЗАТЕЛЬНО

Marktzugang не должен быть «островом». Почти все данные для BNetzA, Eigenerklärung PQ-KEP и проверок уже есть (или должны быть) в модулях «Angajați», «Flotă», профиле фирмы. Клиент не должен вводить их второй раз. Marktzugang читает их (read-only), считает, сверяет с документами и показывает, где данных не хватает.

Доступ — через SQL views / RPC-функции с RLS по tenant_id. Marktzugang не копирует данные к себе (кроме snapshot при экспорте, см. ниже). Роль, которая видит Marktzugang, видит агрегаты (количество, категории), а не зарплаты конкретных людей.

#### 3.9.1 Из модуля «Angajați» (сотрудники) — нужны поля

Если какого-то поля в модуле нет — добавить в модуль «Angajați», а не в Marktzugang.

| Поле | Зачем | Нужно для |
|---|---|---|
| employment_start_date, employment_end_date | считать численность на любую дату и за любой год (2024, 2025, 2026), а не только «сейчас» | Eigenerklärung, сверка со справками касс на дату справки |
| employment_type: Vollzeit / Teilzeit / Minijob / kurzfristig / Werkstudent / Azubi | категории Eigenerklärung | PQ-KEP |
| is_fixed_term (befristet) + fixed_term_end | категория «befristet» | PQ-KEP |
| is_temp_agency (Leiharbeit) + agency_name | категория «Leiharbeit»; такие люди не в справках касс BRO | PQ-KEP, сверка R-E2 |
| weekly_hours | контроль Vollzeit/Teilzeit, данные о «условиях труда» | BNetzA, PQ-KEP |
| krankenkasse (из списка касс) | проверка «есть справки от всех касс» | R-E3 |
| is_minijob | Minijobber'ы идут в Minijob-Zentrale (Knappschaft-Bahn-See), а не в обычную кассу → нужна отдельная справка UB Minijob-Zentrale; в сумме по кассам их не считать | R-E2, R-E8 |
| private_insured (PKV) | у таких взносы RV/AV идут через выбранную кассу — учесть при сверке | R-E2 |
| role: Fahrer / Disponent / Lager / Büro / Werkstatt / Geschäftsführer | «сотрудники в сфере KEP» vs прочие; список GF | Eigenerklärung, Führungszeugnis-трекер |
| is_geschaeftsfuehrer | трекер Führungszeugnis по каждому GF, Steuerbescheinigung по каждому GF | BNetzA |
| hourly_wage / monthly_gross (sensitive, опционально) | только агрегат: проверка минимальной оплаты (Mindestlohn 13,90 €/ч с 01.01.2026 — значение в таблице настроек, не в коде) и данные «wesentliche Arbeitsbedingungen» | R-E11, BNetzA |
| works_for_client (GLS / DPD / …) | какая доля персонала работает на KEP-заказчика | Eigenerklärung, GLS |

Правило подсчёта численности за год — настраиваемое (headcount_method): «на 31.12» или «среднее за год». По умолчанию — на 31.12, для текущего года — на сегодня. (Открытый вопрос №6.)

#### 3.9.2 Из модуля «Flotă» (транспорт) — нужны поля

| Поле | Зачем |
|---|---|
| plate (Kennzeichen) | идентификация |
| vehicle_type (Transporter / LKW / PKW / E-Transporter / Lastenrad) | отчёт |
| gross_weight_kg (zulässige Gesamtmasse) | автоматический класс ≤3,5 т / >3,5 т — ключевое для BNetzA и GüKG |
| weight_class (вычисляемое) | не вводится руками |
| ownership: Eigentum / Leasing / Miete | данные формы, Eigenerklärung |
| active_from, active_to | численность ТС на дату / за год |
| used_for_kep (bool) | отделить служебные ТС от ТС на туры |
| hu_date (TÜV) | опционально, для GLS-проверок |

Важно: если в парке есть ТС >3,5 т в коммерческих перевозках, по GüKG нужна Erlaubnis / EU-Lizenz. Если она у фирмы есть — для BNetzA работает вариант A: лицензия заменяет 4 документа. Приложение должно само предложить вариант A, если видит ТС >3,5 т и загруженную лицензию.

#### 3.9.3 Из профиля фирмы / настроек

| Данные | Зачем |
|---|---|
| Все Betriebsstätten / Standorte с общиной (Gemeinde) | Gemeindesteueramt-справка нужна от общины, где фирма платит Gewerbesteuer; несколько площадок → проверить все (открытый вопрос №5) |
| Список Geschäftsführer (из HRA + из «Angajați») | сверка: GF из выписки HRA = GF в приложении |
| Субподрядчики (subcontractors: название, число водителей, их PQ-KEP-номер) | Eigenerklärung; GLS может требовать PQ субподрядчиков |
| Заказчики (GLS / DPD / …) | какие списки требований активировать |

#### 3.9.4 Оборот (Umsatz)

- В приложении оборота нет → ручной ввод для 2024, 2025: общий и KEP.
- Если в KEPwise есть/будет импорт выплат GLS (Abrechnungen) — предлагать сумму за год как KEP-оборот, клиент подтверждает.
- Оборот — sensitive, видит только владелец/админ тенанта.

#### 3.9.5 Snapshot при экспорте

При каждом экспорте (BNetzA / PQ-KEP / GLS) сохраняется снимок использованных цифр (численность по категориям, ТС, оборот, список документов с датами) → compliance_snapshots. Нужно, чтобы потом доказать, какие данные были поданы, даже если сотрудники/ТС изменились.

#### 3.9.6 Данные неполные → показать, а не молчать

Отдельный блок «Для Marktzugang не хватает данных»:
- «7 сотрудников без типа занятости» → ссылка в «Angajați»
- «12 сотрудников без указанной кассы»
- «3 ТС без массы (zGM)» → ссылка во «Flotă»
- «Не указаны Betriebsstätten»

Цвет — серый, не красный. Процент заполненности данных — отдельно от процентов по спискам.

## 4. Пайплайн обработки документа

```
Загрузка (фото / PDF / скан, можно много страниц и много документов в одном PDF)
  → 1. Проверка качества (разрешение, размытость, обрезка) — если плохо: «сделайте фото заново»
  → 2. Разделение: один PDF может содержать 20 разных документов (как пакет BRO) → разбить по документам
  → 3. Классификация: doc_type_code + уверенность
  → 4. Извлечение полей (JSON-схема по типу, раздел 5)
  → 5. Сверка с company_profile и данными приложения (раздел 6)
  → 6. Запись findings
  → 7. Экран подтверждения: «Мы распознали: AOK Nordost, 25.06.2026, 5 сотрудников. Верно?»
  → 8. Пересчёт трёх трекеров и напоминаний
```

Модели:
- Классификация + извлечение: Claude Haiku 4.5 (vision). Если confidence < 0.8 или тип не распознан → повтор на Sonnet. Opus не использовать.
- Выход — строго JSON по схеме (tool use / structured output), без свободного текста.
- Кэшировать системный промпт со справочником типов (prompt caching).
- Ориентир стоимости: несколько центов на документ. Лимит обработок на тенант/месяц — в общий AI-лимит тарифа.
- Файл не отправлять повторно, если file_hash уже есть у этого тенанта → «этот документ уже загружен».

## 5. Что извлекать по каждому типу

| Тип | Поля |
|---|---|
| Все | issuer_name, addressee_name, addressee_address, issue_date, document_title, page_count, has_seal/“maschinell erstellt” |
| STEUER_FA | finanzamt, aktenzeichen, rechtsform, tax_types[] (USt/GewSt/LSt/KSt/ESt), no_arrears (bool), arrears_amount, payments_punctual (bool), returns_punctual (bool), tax_penalties_36m (bool), insolvency_flag (bool) |
| STEUER_GEMEINDE | gemeinde, no_arrears (bool), date |
| UB_KK | krankenkasse, betriebsnummer, contributions_paid_6m (bool — отмечен ли пункт), employee_count, date |
| UBB_BG_QUAL | bg_name, unternehmensnummer, gefahrtarifstellen[], arbeitsentgelt_sum, year, auftraggeber (напр. GLS), valid_from, valid_until |
| UBB_BG_SIMPLE | bg_name, unternehmensnummer, date — распознавать отдельно от квалифицированной |
| GZR | registry_type (Gewerbezentralregister), result ('keine Eintragung' / есть записи), hrb, date |
| SCHULDNER | result (есть/нет записей), date |
| IHK | ihk_name, ident_nr, hrb, hr_date, date |
| HRA | court, hrb, geschaeftsfuehrer[], date |
| BNETZA_AV | stammnummer / antragsnummer, status (eingetragen / Antrag angenommen), date |
| BNETZA_36_OLD | anzeigenummer (R…), date, services[] |
| PQ_CERT | registrier_nr, ausstellungsdatum, erstpraequalifikation, company_name |
| GUEKG / EU_LIZENZ | number, valid_until |
| STRAF_ERKL | signed (bool), date — содержание не анализировать и не выводить, только факт наличия |

## 6. Правила проверки — ЧТО ПРИЛОЖЕНИЕ ДОЛЖНО ОБНАРУЖИВАТЬ

Каждое правило = строка в таблице rules (code, severity, applies_to, message_ro/de/ru…).

**A. Неправильный документ**
- R-A1 Загружена старая § 36 PostG Registrierungsbestätigung → warning/critical: «Это старая регистрация по § 36. С 19.08.2026 она не действует. Нужна заявка в Anbieterverzeichnis». Не засчитывать в BNetzA и в PQ-KEP п.1.
- R-A2 Для PQ-KEP/GLS загружена простая UBB BG вместо qualifizierte (нет Lohnsummen/Gefahrtarifstellen) → warning: «Нужна qualifizierte Unbedenklichkeitsbescheinigung с Lohnsummen».
- R-A3 Для BNetzA есть справка из Finanzamt, но нет из Gemeindesteueramt → «Не хватает справки Gemeindesteueramt».
- R-A4 Документ не распознан / другой тип → «Не смогли определить тип, выберите вручную».
- R-A5 Документ выдан другой фирме (имя и адрес не совпадают совсем) → critical, не засчитывать.

**B. Сроки**
- R-B1 Возраст > max_age_days → expired (красный) для этого списка.
- R-B2 До окончания ≤ 30 дней (настраивается) → жёлтый + напоминание.
- R-B3 Явная дата «gültig bis» прошла → expired.
- R-B4 Справки касс: действуют 3 месяца от даты выдачи → считать от issue_date. Напоминать за 21 день, потому что кассам нужно время.
- R-B5 Eigenerklärung PQ-KEP старше 12 месяцев → напоминание.

**C. Несовпадение данных с профилем фирмы**
- R-C1 Имя фирмы отличается (нечёткое сравнение, игнор регистра/«GmbH») → warning. Пример: «BRO Logistics GmbH» вместо «BRO Logistik GmbH».
- R-C2 Адрес отличается → warning (может быть старый адрес).
- R-C3 Betriebsnummer в справке кассы ≠ профиль → critical.
- R-C4 HRB ≠ профиль → warning.
- R-C5 Rechtsform отличается → warning.

**D. Содержание документа — негатив**
- R-D1 Steuerbescheinigung: налоговые долги (Rückstände > 0) → critical.
- R-D2 Steuerbescheinigung: платежи/декларации «überwiegend verspätet» → warning.
- R-D3 Steuerbescheinigung: штрафы/производства за 36 мес = «ja» → warning (human review).
- R-D4 Steuerbescheinigung: для PQ-KEP должны быть отмечены все 4 вида (USt, GewSt, LSt, KSt) → если нет — warning.
- R-D5 Справка кассы: пункт «Beiträge … rechtzeitig gezahlt» не отмечен → warning.
- R-D6 Gewerbezentralregister: есть записи → warning, «требует проверки».
- R-D7 Schuldnerverzeichnis: есть записи → critical для BNetzA.
- R-D8 «Nur gültig im Original» на Steuerbescheinigung → info: «Для подачи может понадобиться оригинал или beglaubigte Kopie».

**E. Полнота и сверка между документами**
- R-E1 Документ из списка отсутствует → серый («загрузите»), не красный.
- R-E2 Сумма сотрудников по всем справкам касс ≠ числу сотрудников в «Angajați» на дату выдачи справок (а не на сегодня), без Minijob и Leiharbeit (допуск настраиваемый) → warning с цифрами: «В справках 47, в приложении на 30.06.2026 — 44».
- R-E3 В «Angajați» есть сотрудники с кассой X, но справки от кассы X нет → warning: «Нет справки от BARMER (3 сотрудника)».
- R-E4 Есть справка от кассы, где по данным приложения сотрудников нет → info (или в «Angajați» не указана касса).
- R-E5 Во «Flotă» есть ТС >3,5 т, а GüKG-Erlaubnis / EU-Lizenz не загружена → warning. Если загружена → предложить BNetzA вариант A.
- R-E6 Дубликат (тот же hash или тот же тип+дата+эмитент) → «уже загружено».
- R-E7 Новая версия документа → старая автоматически в историю (supersedes).
- R-E8 В «Angajați» есть Minijobber'ы, а справки Minijob-Zentrale нет → warning.
- R-E9 Число сотрудников в справке одной кассы ≠ числу сотрудников с этой кассой в «Angajați» на ту же дату → info (помогает найти, у кого неверно указана касса).
- R-E10 GF в выписке HRA ≠ GF в приложении → warning (для BNetzA нужен Führungszeugnis каждого GF).
- R-E11 (опционально, если есть данные о зарплате) Часовая ставка кого-то ниже Mindestlohn → critical, видит только владелец. Mindestlohn — значение в таблице настроек (13,90 € с 01.01.2026).
- R-E12 Несколько Betriebsstätten в разных общинах → проверить, что есть Gemeinde-Steuerbescheinigung от каждой (пока warning, до ответа юриста).
- R-E13 Используются субподрядчики, а их PQ-KEP-номер не указан → info для GLS/PQ-KEP.
- R-E14 Данные в модулях неполные (раздел 3.9.6) → серый блок «не хватает данных».

**F. Зависимости и статусы**
- R-F1 PQ-KEP: подача заблокирована, пока нет BNETZA_AV (или подтверждения заявки) → баннер «Сначала BNetzA».
- R-F2 BNetzA status = 'filed' > 4 недель без 'accepted' → напоминание «Проверьте статус заявки».
- R-F3 BNetzA status = 'not_filed' и клиент сам это отметил → красный баннер: «Без принятой заявки деятельность с 19.08.2026 запрещена. Штраф до 500 000 €». Показывать только в этом случае.
- R-F4 Status = 'filed', Führungszeugnis не заказан для какого-то GF → warning.
- R-F5 Изменились данные фирмы (адрес, GF, HRB) → напоминание: PQ-KEP в течение 10 рабочих дней, BNetzA — «unverzüglich».
- R-F6 GmbH без отметки «ELSTER-Unternehmenskonto есть» → info до подачи.

**G. Качество**
- R-G1 Фото нечитаемо / обрезано / сильная тень → «сделайте фото заново», документ не засчитывать.
- R-G2 Уверенность извлечения < порога → поле помечено «проверьте вручную».

## 7. Экраны (см. PDF «Marktzugang — schițe», 5 экранов)

- Обзор: «Следующий шаг» (одна конкретная фраза), три карточки-трекера (BNetzA / PQ-KEP / GLS) с отдельными счётчиками, «Истекает в ближайшие 60 дней», легенда цветов.
- BNetzA: выбор статуса (не подавал / подал / принята / внесён), Stammnummer, выбор варианта A/B, чек-лист 4 документов, предзаполненные данные для формы, Führungszeugnis по каждому GF, ELSTER-чекбокс, пошаговая инструкция.
- PQ-KEP: баннер зависимости от BNetzA, 10 пунктов, предзаполненная Eigenerklärung + поле оборота.
- Реестр: все документы, фильтры по спискам и «истекает», теги, история версий, загрузка.
- Экспорт: три отдельных пакета.
- Новый — Карточка документа: превью, распознанные поля (редактируемые), кнопка «Подтвердить», список findings с кнопкой «Игнорировать (причина)».
- Новый — Результат загрузки пакета: «Распознано 20 документов: 14 ок, 4 проверить, 2 не распознаны» + список проблем.

## 8. Экспорт

| Пакет | Содержимое | Когда доступен |
|---|---|---|
| BNetzA | чек-лист для онлайн-формы, 3–4 файла для upload, данные ТС/сотрудников для копирования | когда все обязательные документы есть и не просрочены |
| PQ-KEP | Eigenerklärung PDF (предзаполнен, под подпись) + все документы в порядке списка PQ-KEP | Eigenerklärung — всегда; полный пакет — когда всё есть |
| GLS | один PDF в порядке списка GLS, на первой странице — список недостающего | всегда, даже неполный |

В каждом экспорте футер: «Подготовлено KEPwise. KEPwise ничего не подаёт от вашего имени».

## 9. Напоминания

- За 30 / 14 / 3 дня до истечения любого документа (push + email).
- Справки касс: цикл 3 месяца, напоминание за 21 день.
- BNetzA 'filed' без 'accepted' > 4 недель.
- Изменение данных фирмы → PQ-KEP 10 рабочих дней.
- До 31.03.2027: если статус не 'registered' — ежемесячное напоминание.

## 10. Безопасность и данные

- Файлы — приватный bucket Supabase Storage, путь tenant_id/..., RLS, доступ только через signed URL с коротким сроком.
- Документы с sensitivity='high' (декларация о уголовных делах, данные GF) — отдельное право роли; каждый просмотр в audit_log.
- Führungszeugnis не загружать и не хранить (он идёт напрямую в BNetzA).
- Данные в AI отправлять только для обработки, без хранения у провайдера сверх необходимого; указать в Datenschutzerklärung (Anthropic как Auftragsverarbeiter, AVV).
- Удаление: при удалении тенанта — файлы и extracted_json удаляются.
- Банковские реквизиты, IBAN кассы/Finanzamt из документов не извлекать.

## 11. Тексты-дисклеймеры (обязательно в UI)

- Под каждым результатом проверки: «Автоматическая проверка. Не является юридической консультацией».
- В экспорте: «KEPwise ничего не подаёт от вашего имени. Подачу делаете вы».
- Везде при штрафе: «до 500 000 €» (DE: «bis zu 500.000 €»).

## 12. Тест-кейсы — реальный пакет BRO Logistik (20 стр., 28.09.2026)

Прогнать этот пакет. Ожидаемые результаты:

| Документ | Ожидание |
|---|---|
| PQ-KEP Bescheinigung, Reg-Nr KEP010.62209, выдан 23.10.2025, Erstpräq. 27.10.2021 | распознан PQ_CERT, данные в профиль |
| BNetzA «Registrierungsbestätigung … § 36 PostG», R 574142, 13.04.2023 | R-A1: старая регистрация, не засчитывается |
| BG Verkehr UBB простая, 11.09.2026 | R-A2 для PQ-KEP (не та), info |
| BG Verkehr qualifizierte UBB, 20.07.2026, gültig bis 16.01.2027, Lohnsumme 1.366.408 €, Auftraggeber GLS | ok, валидна до 16.01.2027 |
| IHK Cottbus, Ident 445140, HRB 14698, 02.10.2025 | ok, R-B2: истекает 02.10.2026 (жёлтый) |
| Finanzamt KW, Steuerbescheinigung 25.09.2025, 4 вида налогов, без долгов | R-B1: старше 12 мес → просрочена для PQ-KEP; R-D8 info; R-A3 для BNetzA (нет Gemeinde) |
| Gewerbezentralregister, 23.07.2026, «Keine Eintragung» | ok |
| 10 справок касс (DAK 5, AOK Nordost 5, AOK Sachsen-Anhalt 1, AOK Bayern 2, KKH 12, Salus BKK 2, TK 3, BARMER 5, BAHN-BKK 1, IKK gesund plus 11), даты 25.06–02.07.2026 | все одна Betriebsnummer 92386388 ✓; R-B1: на 28.09.2026 большинство старше 3 мес → просрочены (KKH до 02.10 — жёлтый) |
| AOK Sachsen-Anhalt адресована «BRO Logistics GmbH» | R-C1 warning |
| Сумма сотрудников по кассам = 47 | R-E2: сверить с «Angajați» на 25.06–02.07.2026 (без Minijob/Leiharbeit) |
| Справки Minijob-Zentrale в пакете нет | R-E8, если в «Angajați» есть Minijobber'ы |
| Во «Flotă» BRO есть тяжёлые MAN (>3,5 т) | R-E5: запросить GüKG-Erlaubnis; если она есть → предложить BNetzA вариант A (тогда 4 документа не нужны) |
| Отсутствуют: Schuldnerverzeichnis, Straf-Erklärung, Gemeinde-Steuerbescheinigung, Gewerbeanmeldung, Handelsregisterauszug, BNetzA-AV, Eigenerklärung | R-E1 серым по соответствующим спискам |
| Страница 3 Steuerbescheinigung (только текст о защите данных) | не создавать отдельный документ — это продолжение |

## 13. Чего НЕ делать

- Не показывать общий процент «Marktzugang».
- Не писать «500 000 €» без «до» и не показывать штраф в GLS/PQ-KEP.
- Не красить красным пустые поля.
- Не подавать ничего в BNetzA/PQ-KEP автоматически.
- Не хранить Führungszeugnis, IBAN, номера карт.
- Не вшивать списки требований в код.
- Не использовать Opus для распознавания.
- Не показывать вариант «Zuverlässigkeitsnachweis через PQ-KEP» до подтверждения юристом.

## 14. Порядок реализации

1. Таблицы 3.1–3.8 + seed document_types, requirement_lists, list_requirements (BNetzA, PQ-KEP v7.4, GLS).
1b. Недостающие поля в «Angajați» и «Flotă» (раздел 3.9) + views для Marktzugang + блок «не хватает данных». Без этого Eigenerklärung и сверки не работают.
2. Реестр + загрузка + ручной выбор типа (без AI) + три трекера + правила сроков (B) и полноты (E1). — уже убирает ложные тревоги.
3. AI-классификация и извлечение + экран подтверждения + разделение многостраничного PDF.
4. Правила A, C, D, E2–E7, F, G.
5. Экспорт (3 пакета) + Eigenerklärung PDF.
6. Напоминания.
7. Прогон теста из раздела 12, исправления.

Команда для Claude Code: «/goal Перестроить модуль Marktzugang по файлу KEPwise_Marktzugang_TZ_v2.md. Начни с этапов 1, 1b и 2 раздела 14. Marktzugang должен читать сотрудников (тип занятости, даты, касса, Minijob, Leiharbeit, GF) и транспорт (масса zGM, класс ≤/>3,5 т, даты) из существующих модулей через views — ничего не вводить повторно (раздел 3.9). Перед изменениями схемы покажи план миграций. Все списки требований и правила — в таблицах, не в коде. RLS на всех новых таблицах. После этапа 2 остановись и покажи результат.»

## 15. Открытые вопросы (нужен юрист / уточнение)

1. Может ли действующий PQ-KEP-сертификат служить Zuverlässigkeitsnachweis для BNetzA (§ 6)?
2. Точный допустимый возраст Schuldnerverzeichnis-Auskunft для BNetzA (сейчас 90 дней как настройка).
3. Нужны ли для PQ-KEP справки всех касс или достаточно основных (в v7.4 — во множественном числе, принимаем «всех»).
4. Точный актуальный список GLS — взять из договора клиента, не из интернета.
5. Нужна ли для BNetzA Gemeinde-Steuerbescheinigung от каждой общины, где есть Betriebsstätte.
6. Как PQ-KEP считает численность за год в Eigenerklärung: на 31.12 или среднее? (Сейчас настройка headcount_method.)
7. Есть ли у BRO GüKG-Erlaubnis / EU-Lizenz (есть ТС >3,5 т) — если да, BNetzA проще через вариант A.

## Источники

- BNetzA, Anbieterverzeichnis: https://www.bundesnetzagentur.de/DE/Fachthemen/Post/Anbieterverzeichnis/start.html
- BNetzA, Allgemeinverfügung 42/2026 (переходные сроки)
- sbs-legal, «Post-Anbieterverzeichnis: Regeln seit 19. August 2026»: https://www.sbs-legal.de/blog/post-anbieterverzeichnis-regeln-seit-19-august-2026
- IHK Region Stuttgart, Anbieterverzeichnis: https://www.ihk.de/stuttgart/branchen/verkehrswirtschaft/gueterverkehr/kurier-express-und-paketdienstleister-kep-/anzeigepflicht-fuer-postdienstleistungen-682514
- PQ-KEP, Grundlagen v7.4 (12.08.2026) и Eigenerklärungen v15.1: https://pq-kep.de
- PQ-KEP FAQ: https://pq-kep.de/faq
- § 6 PostG
- Minijob-Zentrale, Unbedenklichkeitsbescheinigung: https://www.minijob-zentrale.de/DE/service/formulare/unbedenklichkeitsbescheinigung/_node.html
- BMAS, Mindestlohn 13,90 € с 01.01.2026: https://www.bmas.de/DE/Service/Presse/Pressemitteilungen/2025/mindestlohn-steigt-zum-ersten-januar-2026.html
