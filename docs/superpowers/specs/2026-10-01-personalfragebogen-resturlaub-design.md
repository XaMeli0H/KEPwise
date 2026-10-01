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

### Модель: «остаток на дату» вместо поправки

Прогулка (01.10) показала, что поправка `adjustment` («разница с расчётом в момент
ввода») плохо ложится на перенос: (а) отпуска, заведённые задним числом раньше
даты ввода, списываются второй раз — и теперь ошибка уезжает в следующий год;
(б) рядом с «Resturlaub heute» поле переноса даёт двойной ввод одной величины.
Поэтому новая ручная точка отсчёта — **остаток на дату** («якорь»):

- Кадровик вписывает «Urlaub übrig heute» = N. Сохраняется
  `balance_as_of = сегодня (todayIn tz)` и
  `balance_days = N + used(Y, дни ≥ balance_as_of)` — то есть остаток ДО уже
  заведённых будущих отпусков. Показ сразу после сохранения = ровно N.
- Дальше `remaining(Y) = balance_days − used(Y, дни ≥ balance_as_of)`. Отпуск,
  удалённый или добавленный на даты ≥ якоря, двигает остаток; отпуск на даты
  **до** якоря на остаток не влияет (он уже учтён в N) — в форме отпуска
  подсказка «до DD.MM остаток вписан вручную — эти дни уже учтены».
- В году с якорем право года, пропорция и перенос **не участвуют** — якорь
  покрывает всё. Поэтому поле «Resturlaub aus Y−1» в году с якорем не
  показывается (нет двойного ввода).
- Старые записи (поправка без даты, 129) — **режим legacy**: считаются как сейчас
  (`prorated + adjustment − used`). Новая правка этого года переводит запись в
  режим якоря. В TS это одна ветка; через год legacy-строки 2026 просто
  становятся прошлым годом цепочки.

### Как считается год

```
carry(Y)     = override(Y)                       если задан вручную
             = remaining(Y−1)⁺                   если Y−1 «известен»
             = 0, carryUnknown = true            иначе
remaining(Y) = balance_days − used(Y, ≥ as_of)              — год с якорем
             = prorated(Y) + adjustment(Y) − used(Y)             — legacy (поправка уже включала перенос)
             = carry(Y) + prorated(Y) − used(Y)                  — обычный год
```

- `x⁺ = max(0, x)`: перерасход уходит в неоплачиваемый (`splitPaidUnpaid`), долгом
  не становится.
- `prorated(Y)` — `proratedEntitlement` с **правом года**: `entitlement_days`
  строки года, если есть, иначе текущее `vacation_days_per_year` (см. «Снимок
  права»).
- `used(Y)` — `vacationDaysUsed` как сейчас (обрезка по году, `vacation_week`,
  праздники земли).
- **Год «известен»** (история в системе полная), если выполнено одно из:
  1. в году есть якорь или legacy-поправка;
  2. отпускная база (`vacationBase`) начинается в этом году или позже — всё,
     что было, заведено в системе;
  3. предыдущий год известен и Y−1 ≥ `startYear` (цепочка).
  `startYear` = год заведения сотрудника (`created_at` в tz организации).
  Год до `startYear` всегда неизвестен.
- **Перенос неизвестен** (импорт летом 2026, остаток не вписан, работает с 2018):
  в расчёт идёт 0, в карточке «Resturlaub aus 2026: unbekannt — bitte eintragen»,
  в PDF графа пустая. В `/reminders` строка «У N сотрудников не вписан остаток
  отпуска» (ключ `vacation-balance-missing`, только `hr`/`scheduling` edit) — с
  1 декабря по 31 марта следующего года, чтобы январь не стал сюрпризом.
- **Порядок списания — сначала перенос** (подпись «davon aus Y−1: N»):
  `usedFromCarry = min(carry, used)`; на итог не влияет.
- **Точность:** `numeric(6,2)`; показ как сейчас — до 2 знаков, BUrlG-округление
  (`roundBUrlG`) только для права. Ввод — шаг 0,5.
- Год Y — `todayIn(org.timezone)`; переход 31.12→01.01 по Берлину.

Чистая логика — `src/lib/scheduling/vacation.ts`: `vacationYearBalance(input,
year)` → `{ carry, carryIsManual, carryUnknown, entitlement, used,
usedFromCarry, carryLeft, remaining, anchor: {date, days} | null }`, цепочка от
`startYear` итеративно. `remainingVacation` — обёртка над ней. **Все текущие
вызовы `remainingVacation` пересмотреть по одному** (карточка, `/scheduling`,
подсказка оплачиваемого, добавление сотрудника) — смысл меняется: в остаток
входит перенос.

### Снимок права прошлых лет

Перенос пересчитывается вживую, поэтому правка «сегодняшних» настроек меняла бы
прошлый год задним числом. Самый частый случай закрываем: при изменении
`vacation_days_per_year` для всех лет цепочки `startYear…Y−1` без
`entitlement_days` записываем **старое** значение (в том же action). Повышение
26→28 в марте 2027 тогда не прибавит +2 к переносу из 2026.

Известные ограничения (ручной перенос — выход): смена `vacation_week`, земли,
`employed_since`, `vacation_prorated` пересчитывает прошлые годы. Записать в
справочник ассистента.

### Хранение — миграция 214

Таблица `employee_vacation_years`:

| колонка | тип | смысл |
|---|---|---|
| `organization_id` | uuid not null → organizations | мультиарендность |
| `employee_id` | uuid not null → employees on delete cascade | |
| `year` | int not null | |
| `entitlement_days` | numeric(6,2) null | снимок права года (null — текущее) |
| `adjustment` | numeric(6,2) not null default 0 | legacy-поправка (только перенос из 129) |
| `balance_days`, `balance_as_of` | numeric(6,2) null, date null | якорь; оба или ни одного (check) |
| `carryover_override` | numeric(6,2) null, ≥ 0 | ручной перенос; null = расчёт |
| `updated_by` | uuid → auth.users on delete set null | |
| `created_at`, `updated_at` | timestamptz | `set_updated_at()` |

- `unique (employee_id, year)`; `year` и `balance_as_of` согласованы (check
  `extract(year from balance_as_of) = year`).
- RLS — та же видимость и запись, что у отпускных полей `employees` сегодня
  (чтение — кто видит карточку; запись — `can_edit_module` fleet/hr). Ручной
  перенос правит тот же круг, что сегодня правит «Resturlaub heute».
- Перенос данных из 129: строка `(employee, vacation_adjustment_year,
  adjustment)` для adjustment ≠ 0. Колонки на `employees` не удаляем (удаление —
  отдельной миграцией после выпуска). Цена: откат кода покажет поправки на дату
  выпуска, правки после выпуска будут не видны.
- `move_employee_to_location` переобъявляется в 215 (вместе с таблицей
  здоровья) — переносит строки обеих новых таблиц. Иначе после перевода в другое
  депо строки станут невидимы, а `unique` не даст записать новые.
- `ai.vacation_balance`: `adjustment` — из строки текущего года; добавить
  `carryover_override` («null = расчёт, а не ноль»); год — по tz организации, не
  `current_date`. `remaining` остаётся null (решение 149).
- Журнал: каждая правка якоря, переноса и снимка права — событие в `audit_log`
  со старым и новым значением (сторож `audit-sensitive.guard.test.ts`).

### Экраны

**Карточка, блок фактов:**

```
Urlaub 2027
  Resturlaub aus 2026      4        (✎ manuell / unbekannt — bitte eintragen)
  Anspruch 2027           26        (пересчитанный, не сырое поле)
  Genommen / geplant      10
  Übrig gesamt            20   davon aus 2026: 0
```

Строка переноса скрыта, когда перенос 0, известен и не ручной. В году с якорем:
«Übrig gesamt 12 · Stand am 14.07. manuell eingetragen» без строк права/переноса.
Стажёр — «ab Vertrag», нет права — «nicht hinterlegt» (как сейчас).

**Карточка, форма:**
- «Resturlaub heute» **переименовываем** во всех 6 локалях: de «Urlaub übrig heute
  (gesamt)», ru «Осталось дней отпуска сегодня (всего)» и т.д. — слово
  «Resturlaub» остаётся только за переносом.
- Новое поле «Resturlaub aus 2026 (Tage)» — только когда в текущем году нет
  якоря. Пишется **только если значение отличается от показанного** (как поле
  остатка, урок S1-H1): иначе любое сохранение карточки «замораживает» расчёт.
  Ручное — пометка «manuell» и кнопка «Berechnung übernehmen».
- Оба поля изменены в одном сохранении → побеждает «übrig heute» (якорь
  покрывает всё), override не пишется; подсказка об этом под полями.
- Сотрудник с договором с будущего года — поля остатка не показываем (нечего
  вписывать).

**`/scheduling`**: «Name · noch 20 Tage (4 aus 2026)»; при неизвестном переносе
«noch 20 Tage (Rest 2026 ?)». Отпуска грузятся одной выборкой на всех через
`readAll`, от минимального `startYear`.

**Подсказка оплачиваемого** (`leave-split-hint.tsx`): заявка делится по годам —
дни Y против `remaining(Y)`, дни Y+1 против `remaining(Y+1)` (в который войдёт
неизрасходованное Y).

**Ассистент** (`app-guide.ts`, ОТПУСК; `datasets.ts`): перенос есть, не сгорает,
считается сам; «unbekannt» и как вписать; переноса в витрине нет — разницу между
`entitlement_full` и «Übrig» объясняет строка «Resturlaub aus …» в карточке,
остаток не считать самому; ограничения пересчёта прошлых лет.

**Без изменений:** досье, отчёт сотрудника, экспорт отсутствий.

### Три момента

- **Пусто:** новый сотрудник (принят в этом году — перенос известен, 0, строка
  скрыта); нет права; стажёр; импорт без остатка → «unbekannt» + напоминание;
  контракт с будущего года.
- **Ошибся:** вписал перенос и вернул расчёт; сохранил карточку, не трогая отпуск
  (ничего не «заморозилось»); дозавёл отпуск февраля после якоря июля (не
  списался второй раз, подсказка видна); правил оба поля сразу; удалил отпуск
  декабря в январе → перенос вырос.
- **Через время:** 31.12 23:30 / 01.01 00:30 Берлин; отпуск 29.12–03.01; три года
  цепочки; право 26→28 в марте (перенос не сдвинулся); увольнение; `mon_sat`;
  праздники прошлого года; импорт 01.01 00:30 Берлин (год заведения по tz).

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
  одной строкой), **одни и те же тест-строки на обе**. Строгое правило: строка
  считается разобранной, только если улица непуста, PLZ — ровно 5 цифр по
  границе слова (допустим префикс «D-»), в Ort нет цифр. Иначе всё целиком в
  улицу (и пробел в списке). Тест-строки: «Oststr. 18, 07548 Gera», «Oststr. 18
  07548 Gera», «50667 Köln, Hauptstr. 5» (перевёрнутый → в улицу), «Str. 10,
  300001 Timișoara» (6 цифр → в улицу), «D-50667 Köln…», перевод строки,
  «00-950 Warszawa».
- `weekly_hours` уже есть (210) — только выводим в карточку и форму.

Отдельная таблица `employee_hr_health` (только `hr`):

| колонка | тип |
|---|---|
| `organization_id`, `employee_id` (unique) | uuid |
| `severe_disability` | boolean null (null = не указано) |
| `updated_by`, `created_at`, `updated_at` | |

RLS: чтение — `current_user_has_module(org,'hr') and not public.is_platform_admin()`
(хелпер пропускает провайдера с сессией поддержки — явный запрет, как в 038);
запись — `can_edit_module(..., 'hr')` с тем же запретом. Fleet/scheduling не видят.

Все пути, где данные читаются в обход RLS, записаны явно:
- **PDF / список пробелов:** для платформенной сессии графа пустая, пункта в
  списке нет, в карточке «für Anbieter gesperrt».
- **Выгрузка DSGVO** (`exportEmployeeData`, доступна и `fleet: edit`): поле кладём
  только при `hr` или админе фирмы (как сканы больничных), иначе ключ отсутствует.
- **Стирание ст. 17** (`employee-data.ts`, режим обезличивания, явный список
  дочерних таблиц ~293): добавить `employee_hr_health` с проверкой результата
  (`.select("id")`); в тот же список — `employee_vacation_years`. Сторож
  `erasure.test.ts` расширить на дочерние таблицы.
- **Журнал:** правка пишется в `audit_log` **без значения** («Schwerbehinderung
  geändert») — данные ст. 9 в журнал не пишем (решение 27.09).
- **Досье сотрудника и витрины `ai.*`** — таблица не попадает.
- **Перевод в другое депо** — `move_employee_to_location` в 215 переносит строку.

### Карточка сотрудника

- Блок «Личные данные»: адрес тремя полями, Geburtsname, Geburtsort/-land,
  Geschlecht, Staatsangehörigkeit.
- Блок «Занятость»: Wöchentliche Arbeitszeit, Probezeit (ja/nein + месяцы),
  Weitere Beschäftigung (ja/nein → geringfügig ja/nein).
- Schwerbehindert ja/nein — отдельная строка, рендерится и сохраняется только при
  `hr`. Отдельный server action, не через общий `saveEmployeeCard` (fleet-редактор
  не должен иметь возможность записать его в обход).
- Попутно: `select("*")` на карточке (`page.tsx:214`) заменить явным списком
  колонок — **типизированным** (`as const` + тип строки от него), чтобы
  пропущенная колонка была ошибкой типов, а не тихим `undefined`
  (`vacation_prorated` → считался бы `true`).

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
- Логика списка — чистая функция `personalfragebogenGaps(employee, health, company)`
  в `src/lib/personnel/`, тесты.
- `borrowed` (Leiharbeitnehmer агентства): вместо списка «Lohnabrechnung über den
  Verleiher» — пробелы не считаем; скачать всё равно можно.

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
| Firma, Beschäftigungsbetrieb | `ma_company_profiles.legal_name` **головной компании** (корень `parent_id`, не депо). Пусто → графа пустая + пункт «Firmenname laut Register fehlt» в списке пробелов. Рабочее `organizations.name` («GLS Pilot», «Depot Köln») **не печатаем никогда** — неверный работодатель хуже пустого |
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
| Beginn / voraussichtl. Ende des Praktikums | только если `internship_started_on < employed_since` (галочка «со стажировки» с 11.09 ставит дату многим, кто стажёром не был — при равенстве дат практики не было): начало / день перед `employed_since`; стажёр без договора — начало, конец пусто |
| beschäftigt seit | `employed_since` |
| Wöchentliche Arbeitszeit · ☐Vollzeit ☐Teilz. | `weekly_hours`; `full_time` → Vollzeit, `part_time`/`mini_job` → Teilz. (Minijob — ещё «Minijob» текстом рядом); `temporary`, `managing_director`, `lent_out`, `borrowed`, `unknown` — обе пустые |
| Verteilung Mo…So | пусто |
| Urlaubsanspruch (Kalenderjahr) | `vacation_days_per_year` («20 T.»); **+ строка «Resturlaub aus <Y−1>: N T.»**, если перенос известен и > 0 (неизвестный — не печатаем) |
| Kostenstelle, Abt.-Nummer | пусто |
| Personengruppe | `personengruppe` |
| стр. 2 Befristung, Bea | пусто |
| Identifikationsnr. | `tax_id` |
| Steuerklasse, Kinderfreibeträge, Konfession | пусто (Kinderfreibeträge ≠ число детей) |
| Krankenkasse | `health_insurance`; `private_insured` → « (PKV)» |
| Elterneigenschaft ☐ja ☐nein | `children_count > 0` → ja; `0` и null → обе пустые (0 в нашей колонке — «нет детей на учёте», а для PV важно «были ли дети вообще»; «nein» по ошибке = Kinderlosenzuschlag) |
| KV/RV/AV/PV, UV, DEÜV, Entlohnung, VWL | пусто |
| Angaben zu den Arbeitspapieren | все ☐ пустые |
| стр. 3 Vorbeschäftigungszeiten, Erklärung, подписи | как в бланке, пусто |

### Импорт и выгрузка

Новые поля (кроме Schwerbehindert) — через шаблон импорта, выгрузку, обе ветки
записи, `clearing.ts`, `export-rows.ts` и маппинг ИИ-импорта
(`import-fields-in-sync`). Адрес — тремя колонками; старая колонка «Adresse»
продолжает приниматься, разбирается той же функцией и **переписывает все три
поля** (иначе неразобранная строка ляжет в улицу рядом со старыми PLZ/Ort).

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
