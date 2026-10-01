# Personalfragebogen в PDF и перенос Resturlaub — спек (01.10.2026)

## Зачем

Заявка коллеги из Sigma 01.10. Две независимые части, один релиз.

1. **Personalfragebogen.** Нового сотрудника заводят в KEPwise, а потом для
   бухгалтерии вручную заполняют бумажный Personalfragebogen (DATEV-бланк Sigma,
   «Stand 01/2019», 3 страницы) теми же данными. Нужно: скачать из карточки PDF
   этого бланка, заполненный тем, что уже есть, и отправить бухгалтеру.
2. **Resturlaub.** Неиспользованный отпуск переходит на следующий год. Сейчас
   переноса нет вовсе: каждый год считается отдельно, а ручная правка «Resturlaub
   heute» (`vacation_days_adjustment` + `vacation_adjustment_year`, 129) действует
   только в своём году. **1 января 2027 остаток за 2026 у всех обнулится** — это
   срок для части 2.

Порядок работ: сначала Resturlaub (срочнее, и PDF сможет показать его), потом
анкета. Выпуск — одним релизом.

## Решения владельца (01.10)

1. Resturlaub **не сгорает** (никакого 31.03): висит, пока не использован;
   кадровик может списать вручную.
2. Перенос **считает приложение само**; кадровик видит цифру и может поправить.
3. Анкета — **копия бланка Sigma** (раскладка, формулировки, три страницы), не
   «свой» документ. Своего бланка у бухгалтера нет, этот — их рабочий.
4. Адрес **делим** на улицу+дом / PLZ / Ort.
5. Скачивать анкету и видеть/ставить Schwerbehinderung — **только «Кадры»**
   (`hr`) и админ.
6. Сверх списка коллеги добавляем в карточку **Geschlecht, Geburtsname,
   Probezeit**. Haupt/Neben, Befristung, Schulabschluss, Steuerklasse, Konfession,
   Entlohnung, KV/RV/AV/PV, Kostenstelle и прочее — пустые графы для бухгалтера.

---

## Часть 1. Resturlaub

### Как считается

Для года Y по сотруднику:

```
carry(Y)     = override(Y) ?? max(0, remaining(Y−1))      — перенос с прошлого года
remaining(Y) = carry(Y) + prorated(Y) + adjustment(Y) − used(Y)
```

- `prorated(Y)` — `proratedEntitlement` как сейчас (пересчёт по месяцам начала
  и увольнения, BUrlG).
- `adjustment(Y)` — ручная правка «остаток сегодня» ЭТОГО года (как сейчас, но
  хранится по годам, см. «Хранение»).
- `used(Y)` — `vacationDaysUsed(leaves, Y, …)` как сейчас: отпуск, обрезанный
  по году, рабочие дни фирмы (`vacation_week`), без праздников.
- `override(Y)` — ручной перенос, введённый кадровиком (null = считать).
- **Не меньше нуля.** Перерасход и сейчас уходит в неоплачиваемый
  (`splitPaidUnpaid`), долгом в следующий год не становится.
- **Начало цепочки.** `carry(startYear) = 0`, где
  `startYear = max(год создания сотрудника в системе, год начала отпускной базы
  vacationBase)`. Иначе человек, работающий с 2018 и заведённый в 2026, получил
  бы «перенос» полного отпуска за 2025, о котором система ничего не знает.
  Реальный остаток на момент заведения по-прежнему покрывает поле «Resturlaub
  heute» (adjustment года заведения). `override(startYear)` допустим (кадровик
  может ввести перенос и для первого года явно).
- **Порядок списания — сначала перенос.** Отображается как «davon aus Y−1: N»:
  `min(carry(Y), used(Y))` списано из переноса, остаток переноса =
  `max(0, carry(Y) − used(Y))`. На итог `remaining` порядок не влияет (сгорания
  нет), только на подпись.
- Год Y везде — `todayIn(org.timezone)`; переход 31.12→01.01 по Берлину.

Чистая логика — в `src/lib/scheduling/vacation.ts`: новая функция
`vacationYearBalance(input, year)` → `{ carry, carryIsManual, entitlement,
adjustment, used, usedFromCarry, carryLeft, remaining } | null`, считающая цепочку
от `startYear` до `year` итеративно. `remainingVacation` остаётся обёрткой над ней
(все текущие места зовут её — они получат перенос автоматически).

### Хранение — миграция 214

Новая таблица `employee_vacation_years`:

| колонка | тип | смысл |
|---|---|---|
| `organization_id` | uuid not null → organizations | мультиарендность |
| `employee_id` | uuid not null → employees on delete cascade | |
| `year` | int not null | |
| `adjustment` | numeric(5,1) not null default 0 | правка «остаток сегодня» этого года |
| `carryover_override` | numeric(5,1) null, ≥ 0 | ручной перенос; null = расчёт |
| `updated_by` | uuid → auth.users | кто менял |
| `created_at`, `updated_at` | timestamptz | `set_updated_at()` |

- `unique (employee_id, year)`. RLS — как у `employees` (тот же набор модулей
  на чтение и `can_edit_module` на запись; брать из текущих политик employees).
- Перенос данных: строка `(employee, vacation_adjustment_year, vacation_days_adjustment)`
  для всех, у кого adjustment ≠ 0 и год задан. Колонки на `employees` **не
  удаляем** в этой миграции (откат кода остаётся возможен), но код их больше не
  читает и не пишет; удаление — отдельной миграцией после выпуска.
- `ai.vacation_balance`: колонка `adjustment` сейчас берёт сырое значение и
  игнорирует год — переводим на строку текущего года из новой таблицы.
  `remaining`/`entitlement` остаются null (решение 149: остаток считает код).
- История правок: одного `updated_by`/`updated_at` мало — правка переноса меняет
  денежное право сотрудника. Каждую правку `carryover_override` и `adjustment`
  пишем событием в существующий журнал чувствительных действий (тот, что
  стережёт `audit-sensitive.guard.test.ts`) со старым и новым значением.

### Экраны

**Карточка сотрудника, блок фактов** (`employees/[id]/page.tsx` ~630):

```
Urlaub 2027
  Resturlaub aus 2026      4        (✎ manuell — если override)
  Anspruch 2027           26        (пересчитанный, не сырое vacation_days_per_year)
  Genommen / geplant      10
  Übrig gesamt            20   davon aus 2026: 0
```

Строка «Resturlaub aus …» скрыта, когда перенос 0 и не ручной (первый год,
новый сотрудник) — чтобы не шуметь. Стажёр без договора — как сейчас «ab
Vertrag». Нет годового отпуска — как сейчас «nicht hinterlegt».

Исправляем попутно: справа сейчас показывается сырое `vacation_days_per_year`,
а не пересчитанное право — будет пересчитанное.

**Карточка, форма редактирования** (~946–992): новое поле «Resturlaub aus 2026
(Tage)», заполненное расчётом. Изменил — сохраняется `carryover_override`, рядом
пометка «manuell geändert» и кнопка «Berechnung übernehmen» (сброс в null).
Поле «Resturlaub heute» остаётся (для заведения в середине года), пишет
`adjustment` строки текущего года. Подсказка под полями объясняет разницу в одну
строку.

**«Отсутствия» `/scheduling`**: в выборе сотрудника «Name · noch 20 Tage (4 aus
2026)»; скобка только если перенос > 0.

**Подсказка «оплачиваемый/неоплачиваемый»** (`leave-split-hint.tsx`): сейчас вся
заявка сравнивается с остатком текущего года. Делим заявку по годам: дни года Y
— против `remaining(Y)`, дни Y+1 — против `remaining(Y+1)` (с учётом того, что
неизрасходованное Y переходит в Y+1).

**Ассистент** (`app-guide.ts`, раздел ОТПУСК, `datasets.ts`): перенос есть, не
сгорает, считается сам, правится в карточке; где видно.

**Отчёт сотрудника / досье, экспорт отсутствий** — без изменений (там нет остатка).

### Три момента

- **Пусто:** новый сотрудник (перенос 0, строка скрыта); нет годового отпуска;
  стажёр; сотрудник из импорта без дат; сотрудник, заведённый 15.12 с «Resturlaub
  heute» = 3 → 01.01 перенос 3.
- **Ошибся:** поставил ручной перенос и вернул расчёт; удалил задним числом отпуск
  декабря → перенос январь вырос; поменял годовой отпуск прошлого года (право
  считается по текущему значению поля — фиксируем как известное ограничение,
  истории годового отпуска нет).
- **Через время:** 31.12 23:30 и 01.01 00:30 по Берлину; отпуск 29.12–03.01
  (дни делятся по годам); три года подряд (цепочка); увольнение в году Y
  (перенос в Y+1 не показывается — сотрудник в архиве); `mon_sat`; праздники
  прошлого года (нужны для `used(Y−1)` — загрузка отпусков от `startYear`).

### Загрузка данных

Сейчас карточка грузит отпуска за год−3…год+1, `/scheduling` — год−1…год+1.
Цепочке нужны отпуска с `startYear`. Грузим `starts_on <= 31.12.Y` и
`ends_on >= 01.01.startYear` через `readAll` (растущая таблица). Для
`/scheduling` (все сотрудники разом) — одна выборка на всех, не на каждого.

---

## Часть 2. Personalfragebogen

### Новые поля сотрудника — миграция 215

На `employees`:

| колонка | тип | примечание |
|---|---|---|
| `address_street` | text not null default '' | Straße und Hausnummer inkl. Zusatz |
| `address_postal_code` | text not null default '' | PLZ, 5 цифр для DE (проверка в коде, не в CHECK — бывают зарубежные) |
| `address_city` | text not null default '' | Ort |
| `birth_name` | text not null default '' | ggf. Geburtsname |
| `birth_place` | text not null default '' | Geburtsort, -land (свободный текст, «Bukarest, Rumänien») |
| `gender` | text null, check in ('m','w','d') | männlich / weiblich / divers |
| `nationality` | text null | ISO-2, тот же список стран, что `licence_country` |
| `probation` | boolean null | null = не указано |
| `probation_months` | int null, 1–6 | |
| `other_employment` | boolean null | Üben Sie weitere Beschäftigungen aus? |
| `other_employment_marginal` | boolean null | geringfügig? (осмысленно при `other_employment`) |

- Старое `address` переносим: разбор «<улица>, <5 цифр> <город>» (запятая
  необязательна) → три поля; не разобралось — всё в `address_street`. Колонку
  `address` код перестаёт читать/писать; удаление — позже отдельной миграцией.
  Разбор — SQL в миграции + та же функция в TS (для импорта старого формата
  одной строкой), тесты на обе.
- `weekly_hours` уже есть (210) — только выводим в карточку и форму.

Отдельная таблица `employee_hr_health` (только `hr`):

| колонка | тип |
|---|---|
| `organization_id`, `employee_id` (unique) | uuid |
| `severe_disability` | boolean null (null = не указано) |
| `updated_by`, `created_at`, `updated_at` | |

RLS: чтение и запись — `current_user_has_module(org, 'hr')` (запись —
`can_edit_module(..., 'hr')`), без bypass для fleet/scheduling. Платформенный
админ — **не видит** (ст. 9 DSGVO, как больничные в политике 038). В `ai.*`
витрины не попадает. В выгрузку данных DSGVO (`exportEmployeeData`) попадает —
это право самого человека.

### Карточка сотрудника

- Блок «Личные данные»: адрес тремя полями, Geburtsname, Geburtsort/-land,
  Geschlecht, Staatsangehörigkeit.
- Блок «Занятость»: Wöchentliche Arbeitszeit, Probezeit (ja/nein + месяцы),
  Weitere Beschäftigung (ja/nein → geringfügig ja/nein).
- Schwerbehindert ja/nein — отдельная строка, рендерится и сохраняется только при
  `hr`. Отдельный server action, не через общий `saveEmployeeCard` (fleet-редактор
  не должен иметь возможность записать его в обход).
- Попутно: `select("*")` на карточке (`page.tsx:214`) заменить явным списком
  колонок (риск утечки, уже случался).

### Блок «Personalfragebogen» в карточке

Виден при `hasModuleAccess(session,'hr')` (view или edit) или админе:
выгрузка — это чтение, поэтому `hr: view` тоже скачивает. Ссылки на поля
формы — только при `hr: edit`. Состав:

- Список «нет для бухгалтера»: Name, Adresse (каждая часть), Geburtsdatum,
  Versicherungsnummer, Steuer-ID, Krankenkasse, IBAN, Eintrittsdatum, Tätigkeit,
  Beschäftigungsart, Wochenarbeitszeit, Urlaubsanspruch, Staatsangehörigkeit,
  Schwerbehindert, Weitere Beschäftigung; **при пустой SV-Nr. — ещё** Geburtsort,
  Geschlecht, Geburtsname (последний — только подсказка, не обязательный: у многих
  совпадает с фамилией). Каждый пункт — ссылка-якорь на поле формы.
- Всё на месте — зелёная строка «Alles für die Lohnbuchhaltung vorhanden».
- Кнопка «PDF herunterladen» активна всегда (неполная анкета — нормальный
  сценарий: бухгалтер допишет).
- Логика списка — чистая функция `personalfragebogenGaps(employee, health)` в
  `src/lib/personnel/`, тесты.

### PDF

- Образец устройства — `src/lib/reports/unfallbericht/` (свой `<Document>`,
  фиксированная немецкая форма, `REPORT_FONT_STACK`, `registerReportFonts`).
  Новый модуль `src/lib/reports/personalfragebogen/`: `document.tsx`,
  `build-server.ts`, `file-name.ts`, тесты.
- Отдача — server action (как Unfallbericht) → файл в `report-exports`, signed
  URL, `recordReportExport` (журнал выгрузок). Гард: `getSessionContext` +
  hr-право по локации **самого сотрудника** (урок досье 20.09), fail-closed.
  Данные — сервисным ключом после гарда, явный список колонок.
- Новый путь рендера — в `outputFileTracingIncludes` (`next.config`), иначе
  шрифты ENOENT на Vercel.
- Язык — всегда немецкий. Даты `TT.MM.JJJJ`, IBAN группами по 4, SV-Nr. и
  Steuer-ID через существующие форматтеры `src/lib/personnel/ids.ts`.
- Имя файла: `Personalfragebogen_<Nachname>_<Vorname>.pdf`, транслит умляутов
  как в `unfallbericht/file-name.ts`.

**Раскладка — бланк Sigma один в один** (A4, 3 страницы, на каждой шапка
«Personalfragebogen / (grau hinterlegte Felder sind vom Arbeitgeber
auszufüllen) / Firma: <legal_name> / Name des Mitarbeiters / Personalnummer»,
подвал «Stand 01/2019» не воспроизводим — ставим «Erstellt mit KEPwise am
TT.MM.JJJJ» и номер страницы). Серые графы — серым фоном, как в бланке. Логотипа
нет (в приложении фирмы его не загружают) — справа в шапке название фирмы
текстом.

Заполнение по графам:

| Страница / графа | Источник |
|---|---|
| Firma, Beschäftigungsbetrieb | `organizations.legal_name` (пусто → `name`) |
| Name des Mitarbeiters | `Vorname Nachname` прописными, как в образце |
| Personalnummer | `employee_code` |
| Familienname / ggf. Geburtsname | `last_name` (+ « / geb. <birth_name>», если отличается) |
| Vorname | `first_name` |
| Straße und Hausnummer · PLZ, Ort | три поля адреса |
| Geburtsdatum | `birth_date` |
| Geschlecht ☐männlich ☐weiblich | `gender` (`d` — дописываем «divers» в графу текстом; бланк 2019 его не знает) |
| Versicherungsnummer | `social_security_number` |
| Geburtsort, -land | `birth_place` |
| Schwerbehindert ☐ja ☐nein | `employee_hr_health.severe_disability`; null — обе пустые |
| Staatsangehörigkeit | `nationality` → немецкое название страны прилагательным не делаем — «Rumänien» |
| Arbeitnehmernummer Sozialkasse-Bau, BIC | пусто |
| IBAN | `iban` |
| Eintrittsdatum | `employed_since` |
| Ersteintrittsdatum | пусто |
| Berufsbezeichnung | пусто (это квалификация, у нас её нет) |
| Ausgeübte Tätigkeit | немецкий ярлык `job_role` |
| Haupt-/Nebenbeschäftigung | пусто |
| Probezeit ☐ja ☐nein · Dauer | `probation`, `probation_months` («6 Monate») |
| weitere Beschäftigungen · geringfügig | `other_employment`, `other_employment_marginal` |
| Schulabschluss, Berufsausbildung | пусто |
| Beginn / voraussichtl. Ende des Praktikums | `internship_started_on` / день перед `employed_since` (если обе даты) |
| beschäftigt seit | `employed_since` |
| Wöchentliche Arbeitszeit · ☐Vollzeit ☐Teilz. | `weekly_hours`; `full_time` → Vollzeit, `part_time`/`mini_job` → Teilz. (Minijob — ещё «Minijob» текстом рядом) |
| Verteilung Mo…So | пусто |
| Urlaubsanspruch (Kalenderjahr) | `vacation_days_per_year` («20 T.»); **+ строка «Resturlaub aus <Y−1>: N T.»**, если перенос > 0 |
| Kostenstelle, Abt.-Nummer | пусто |
| Personengruppe | `personengruppe` |
| стр. 2 Befristung, Bea | пусто |
| Identifikationsnr. | `tax_id` |
| Steuerklasse, Kinderfreibeträge, Konfession | пусто (Kinderfreibeträge ≠ число детей) |
| Krankenkasse | `health_insurance`; `private_insured` → « (PKV)» |
| Elterneigenschaft ☐ja ☐nein | `children_count > 0` → ja, `0` → nein, null → пусто |
| KV/RV/AV/PV, UV, DEÜV, Entlohnung, VWL | пусто |
| Angaben zu den Arbeitspapieren | все ☐ пустые |
| стр. 3 Vorbeschäftigungszeiten, Erklärung, подписи | как в бланке, пусто |

### Импорт и выгрузка

Новые поля (кроме Schwerbehindert) — через шаблон импорта, выгрузку и обе ветки
записи (`import-fields-in-sync`): адрес тремя колонками, старый шаблон с одной
колонкой «Adresse» продолжает приниматься и разбирается той же функцией.

### Права и три момента

- **Пусто:** сотрудник `IMP01` без всего — блок со списком всех пробелов, PDF
  скачивается с пустыми графами, ничего не падает. Фирма без `legal_name`.
- **Ошибся:** неверный PLZ (подсказка, не блок); выбрал Schwerbehindert по
  ошибке — сброс в «не указано»; нет SV-Nr. → список требует место рождения/пол.
- **Через время:** стажёр без договора (Eintrittsdatum пусто, Praktikum
  заполнен); уволенный (скачивание доступно из архива).
- **Права:** `fleet: edit` без `hr` — не видит блок, Schwerbehindert и не может
  вызвать action (ActionError); `hr: view` — скачивает, но не правит;
  платформенный админ — без Schwerbehindert; read-only подписка — скачивание
  разрешено (это чтение), правка — нет.

---

## Общие хвосты

- i18n: все новые ключи в 6 локалях (`npm run i18n:add`); немецкие термины
  бланка — по глоссарию (`Personalfragebogen`, `Resturlaub` не переводим —
  внести в `docs/i18n-glossary.md`).
- Ассистент: `app-guide.ts` в том же коммите (новый блок карточки, перенос).
- «Что нового» + CHANGELOG — отдельным шагом при выпуске (`whats-new`).
- Сид: у демо/пилотного сотрудника заполненные новые поля, у `IMP01` — пусто;
  отпуск прошлого года у одного сотрудника, чтобы перенос был виден.
- Миграции 214/215 — в облако пользователь применяет сам до пуша
  (`new-migration`, `qa:cloud`).

## Вне объёма

Сгорание отпуска; история годового отпуска по годам; поля бухгалтера (Steuerklasse,
Konfession, Entlohnung…); заполняемый PDF-формуляр (AcroForm); логотип фирмы;
отправка бухгалтеру из приложения (почтой).
