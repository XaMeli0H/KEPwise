# Инструктажи: две группы — Einarbeitung и Jährliche Unterweisung (28.09.2026) — дизайн

**Статус:** спек, код не начат. Прогулка (`product-walkthrough`) пройдена автором —
находки и решения в § 13, вопросы владельцу отдельно в § 14.
**Заказ:** владелец 26.09 (память `briefings-redesign-request-sep26`), решения 28.09.
**Предыдущие спеки:** `2026-09-16-annual-briefing-design.md` (ведомость, подпись, стражи 153),
`2026-09-20-briefing-library-design.md` (библиотека, 166). Всё, что там решено и здесь не
названо, остаётся как было.

## 1. Цели

1. Человек, который проводит инструктажи, открывает Compliance → Unterweisungen и видит
   **две кнопки**: «Einarbeitung» (разово при приёме) и «Jährliche Unterweisung»
   (ежегодно, водители). Внутри — только темы своей группы.
2. Сверху в группе — **выбор языка** (DE/RU/RO/EN). У каждой темы две кнопки:
   **«Скачать»** (бланк из библиотеки на выбранном языке) и **«Провести»** (ведомость с
   подписями — существующие `staff_briefings` / участники / обход / Nachweis).
3. «Провести» выбирает участников **по сотрудникам ИЛИ по должностям**. Видно, у кого
   тема уже есть (чтобы не провести повторно по ошибке); уволенные и архивные не
   предлагаются.
4. Добавляется **тема 8** — «Jährliche Unterweisung für Paketzusteller und
   Kurierfahrer — 2026» (33 слайда, 4 языка) — как новая тема библиотеки и вторая
   ежегодная тема водителя.
5. Всё, что уже есть, продолжает работать без правок данных: закрытые ведомости,
   карта покрытия, напоминания, приём из карточки, Nachweis, досье, справочник
   ассистента.

**Не цели:** рассылка материалов, подпись по ссылке без беседы (решение 16.09); редактор
содержания; TR/PL-бланки; «один скан на всю ведомость» (см. вопрос 7).

## 2. Как устроено сейчас (то, на что опираемся)

| Слой | Где | Что важно для переделки |
|---|---|---|
| Темы-обязательства | `src/lib/briefings/presets.ts` | 4 категории `MANDATORY_CATEGORIES` — **для всех** работающих; `gesamtunterweisung` — `annual`, три другие — `on_hire` |
| Правила | `rules.ts` | охват = подпись в закрытой ведомости; `briefingStatus` по **категории** (вариант не хранится); `worksOn`, `participantsFor` (только по должностям), `coverageGaps` |
| Карта покрытия | `coverage.ts` | колонки = `MANDATORY_CATEGORIES`, группы driver/workshop/office (`bucketOf`) |
| Напоминания | `src/lib/reminders/briefing-block.ts` | обязательные темы — всегда по всем; свои темы — по должностям из закрытых НЕприёмных ведомостей |
| Библиотека | `template-library.ts`, таблица `briefing_templates` (166) | 6 тем = `LIBRARY_TOPICS` (категория × вариант); `pickTemplate`: точный язык → DE → ничего; загрузка из кабинета принимает только темы из `LIBRARY_TOPICS` (`topicFor`) |
| Создание | `actions/briefings.ts` `createBriefing` | состав ТОЛЬКО по `job_roles` через `participantsFor`; `recomposeParticipants` пересчитывает по должностям |
| Приём | `createHiringBriefings` + `hiring-briefing-form.tsx`, вход `/employees/[id]?add=briefing` | по ведомости на тему на ОДНОГО (`hire_employee_id`, 155), авто-закрытие после подписи, идемпотентен |
| Экраны | `/compliance-management/briefings` (обзор), `/new` (мастер), `/library`, `/[id]`, `/[id]/round` | мастер знает `?category&variant&template&employee`; с `employee` выбирает его ДОЛЖНОСТЬ целиком |
| Nachweis | `export-server.ts` | строка охвата: «все N работающих по должностям X на дату» либо «приёмная ведомость» |
| Схема | 153/154/155/156/166 | `staff_briefings.category` CHECK (9 значений), такой же CHECK у `briefing_templates.category`; `job_roles` не пуст; стражи неизменяемости; `hire_employee_id` иммутабелен |

Наблюдение, которое определяет модель: **Einarbeitung-«6 тем» — это те же 4 категории**:
три общие (`datenschutz`, `gleichbehandlung`, `ausweispflicht`) + `gesamtunterweisung` в
трёх вариантах (Fahrer / Büro / Werkstatt). Человеку положено 4 из 6. Новых категорий
для Einarbeitung не нужно; новая категория нужна только теме 8.

## 3. Темы и группы — справочник

### 3.1 Семь тем библиотеки

| № | Тема (DE — якорь) | Категория · вариант | Кому | Einarbeitung | Jährliche | Повтор |
|---|---|---|---|---|---|---|
| 1 | Datenschutzvereinbarung | `datenschutz` · — | всем | ✓ | | при приёме |
| 2 | Gleichbehandlungsunterweisung (AGG) | `gleichbehandlung` · — | всем | ✓ | | при приёме |
| 3 | Unterweisung Ausweispflicht | `ausweispflicht` · — | всем | ✓ | | при приёме |
| 4 | Gesamtunterweisung Paketzustellung (Fahrer) | `gesamtunterweisung` · `driver` | водитель, Vorarbeiter | ✓ | ✓ | при приёме + ежегодно |
| 5 | Unterweisung Bürotätigkeiten (Büro) | `gesamtunterweisung` · `office` | офисные должности | ✓ | см. вопрос 1 | при приёме + (ежегодно?) |
| 6 | Gesamtunterweisung Werkstatt | `gesamtunterweisung` · `workshop` | механик, склад | ✓ | см. вопрос 1 | при приёме + (ежегодно?) |
| 8 | Jährliche Unterweisung Paketzusteller und Kurierfahrer | **`fahrer_jahresunterweisung`** · `driver` (вопрос 2) | водитель, Vorarbeiter (вопрос 4) | см. вопрос 3 | ✓ | ежегодно |

(«Тема 8» — рабочее имя из заказа владельца; номер в программе даёт пресет, § 6.1.)

### 3.2 Правовая пометка к Büro и Werkstatt — решение владельца, не кода

Владелец назвал Gesamt Büro/Werkstatt «при приёме». Закон говорит «минимум раз в год для
всех застрахованных», не только водителей:

- § 4 Abs. 1 DGUV Vorschrift 1: «…vor Aufnahme der Tätigkeit und danach in angemessenen
  Zeitabständen, mindestens jedoch einmal jährlich zu unterweisen» — касается каждого
  Versicherten, включая офис.
- § 12 Abs. 1 ArbSchG: при приёме, при изменении задач, новой технике; «erforderlichenfalls
  regelmäßig wiederholen».
- Мастерская дополнительно: § 14 Abs. 2 GefStoffV (устно, минимум ежегодно, с подписью),
  § 12 BetrSichV.
- Сами бланки называются «**Jährliche** Gesamtunterweisung Werkstatt 2026» и
  «**Jährliche** Unterweisung 2026 — Büro- und Bildschirmarbeit» (титул PDF в
  `scripts/assets/briefing-templates/gesamtunterweisung/{workshop,office}/de.pdf`).

Сейчас программа уже требует их ежегодно (категория `gesamtunterweisung` — `annual` для
всех). Сделать их «только при приёме» — значит **снять** красные строки, которые сегодня
есть, и это заметит BG на проверке, а не мы. Поэтому код по умолчанию остаётся как сейчас
(ежегодно для всех), а вопрос 1 задан владельцу. Вариант «только при приёме» описан в
§ 6.3 — он стоит заметно дороже (повтор начинает зависеть от должности, а не от темы).

### 3.3 Тема 8 — что это и откуда

- **Файлы:** `Инструктажы/Jaehrliche_Unterweisung_Paketzusteller_2026/Jahresunterweisung_Paketzusteller_2026_{DE,EN,RO,RU}.pdf`,
  33 страницы каждый, брендинг фирмы со слайда 1 убран (годится в общую библиотеку).
  Титулы: DE «Sicher zustellen. Gesund nach Hause. — Jährliche Unterweisung für
  Paketzusteller und Kurierfahrer — 2026»; RU «Доставляем безопасно. Возвращаемся
  здоровыми. — Ежегодный инструктаж для курьеров и водителей доставки — 2026»; RO
  «Instruire anuală pentru curieri și șoferi de livrare — 2026»; EN «Annual briefing for
  parcel couriers and delivery drivers — 2026».
- **Слайд 1 самого материала:** «Die Unterweisung findet während der Arbeitszeit statt —
  vor Aufnahme der Tätigkeit und danach mindestens einmal pro Jahr.» (к вопросу 3).
- **Подписного листа в PDF нет** — подпись собирает ведомость KEPwise, как и у
  остальных тем. Метки «Version» в файле нет, только «2026».
- **Ключ категории:** `fahrer_jahresunterweisung` (рекомендация; альтернатива — уже
  существующий `fahrer_uvv`, вопрос 2).
- **Немецкое название (`germanTitle`, Nachweis, имя файла):**
  «Jährliche Unterweisung Paketzusteller und Kurierfahrer»; стем файла
  `Jahresunterweisung_Paketzusteller` → `Jahresunterweisung_Paketzusteller_2026_DE_KEPwise.pdf`.
- **Основание (`lawNote`, по-немецки, как в материале слайд 30 «Rechtsrahmen»):**
  `§ 12 ArbSchG · § 4 DGUV Vorschrift 1 · §§ 35, 36 DGUV Vorschrift 70 · §§ 22, 23 StVO · LasthandhabV`
  (§ 35 DGUV V 70 — Fahrzeugführer, § 36 — Kontrolle vor Schichtbeginn; § 22 StVO —
  Ladung; § 23 StVO — Zustand des Fahrzeugs, Handy am Steuer). Сверить с Fachkraft für
  Arbeitssicherheit фирмы перед выпуском — как и остальные основания библиотеки.
- **Черновик содержания ведомости (`briefingPresetFahrerJahrContent`)** — по разделам
  материала, перечнем, без пересказа: Fahrzeug vor der ersten Fahrt prüfen und tägliche
  Kontrolle · Laden und Ladungssicherung · Ablenkung, Gurt, Handy · sicheres Parken am
  Zustellstopp, Rückwärtsfahren · Gehen, Ein-/Aussteigen, Heben und Tragen · Hunde,
  Aggression · Wetter, Hitze, Müdigkeit · Unfall, Panne, Fahrzeugbrand · Erste Hilfe und
  Dokumentation · Brandschutz im Depot · Alkohol, Drogen, Medikamente · Dokumente und
  Tageskontrollblatt · Arbeitsmittel · psychische Belastung · Pausen · Elektrofahrzeuge ·
  Verständniskontrolle (5 Fragen).
- **Редакция:** `version_label = "2026.1"`, `edition_date` = день загрузки (не
  `2026-09-20` из скрипта — он для первых 24 файлов, и дата чужой редакции была бы
  неправдой).

### 3.4 Группы — одно место в коде

Новый чистый модуль `src/lib/briefings/groups.ts`:

```
BRIEFING_GROUPS = {
  einarbeitung: [datenschutz:'', gleichbehandlung:'', ausweispflicht:'',
                 gesamtunterweisung:driver, gesamtunterweisung:office, gesamtunterweisung:workshop],
  jaehrlich:    [gesamtunterweisung:driver, fahrer_jahresunterweisung:driver,
                 /* вопрос 1-A: */ gesamtunterweisung:workshop, gesamtunterweisung:office],
}
```

Элемент — пара `(category, variant)`, ссылающаяся на `LIBRARY_TOPICS`. Порядок массива =
порядок карточек на экране. Тема 4 стоит в обеих группах: это одна категория, и одна
подпись засчитывается и как приём, и как годовой повтор. **Добавить тему в будущем =
файл в библиотеку + строка в `LIBRARY_TOPICS` + пресет + элемент группы** (+ значение
CHECK, если категория новая, см. § 5).

## 4. Экраны (сначала телефон 390 px)

Все экраны — в оболочке `max-w-lg`; кнопки не ниже 44 px; переключатели внутри
страницы — `<Link replace scroll={false}>` (решение 21.09).

### 4.1 Обзор `/compliance-management/briefings`

```
Unterweisungen
┌──────────────────────┐┌──────────────────────┐
│ Einarbeitung         ││ Jährliche            │
│ при приёме · 6 тем   ││ Unterweisung         │
│ 3 без подписи        ││ ежегодно · 2 темы    │
│                      ││ 5 просрочено         │
└──────────────────────┘└──────────────────────┘
[ Долги ] (как сейчас)
[ Карта покрытия ▸ ] (свёрнута, как сейчас; +1 колонка «Fahrer jährl.»)
Свой инструктаж →        (бывшая «Провести инструктаж», мастер /new без темы)
Ведомости … (как сейчас, приёмные свёрнуты отдельно)
```

- Две кнопки — первым экраном, крупно (две колонки даже на 390 px, по 1 строке-счётчику:
  у Einarbeitung — «N без подписи» по работающим, у Jährliche — «N просрочено / M скоро»).
  Счётчики из той же `coverageMap`, что и долги ниже: два ответа на один вопрос на
  соседних блоках недопустимы.
- Кнопки видны и праву «просмотр» — внутри групп есть «Скачать».
- «Библиотека материалов» как отдельная ссылка уходит: всё, что она давала, теперь в
  группах. Маршрут `/library` отвечает редиректом на `/einarbeitung` (ссылки из
  «Что нового», закладок, ассистента не ломаются).
- Кнопка «Приём на работу» (вела в список сотрудников) уходит в группу Einarbeitung (4.2).

### 4.2 Группа Einarbeitung `/compliance-management/briefings/einarbeitung`

```
← Unterweisungen
[ Einarbeitung | Jährliche ]           ← сегмент, Link replace
Язык бланков:  DE  RU  RO  EN          ← ?lang=, по умолчанию язык интерфейса (tr/pl → DE)
Образец — дополните под своё предприятие.   (оговорка библиотеки, одна на страницу)

[ Оформить новичка целиком → ]         ← выбор сотрудника → /employees/[id]?add=briefing

┌ Datenschutzvereinbarung ────────────────────┐
│ Для всех · при приёме                        │
│ § 26 BDSG · Art. 32 Abs. 4 DSGVO …          │
│ Есть у 41 из 44 · 3 без подписи              │
│ Незакрытая ведомость от 12.09 · Продолжить   │  (если есть)
│ RU нет — скачается DE        (если нет)      │
│ [ Скачать ]              [ Провести ]        │
└──────────────────────────────────────────────┘
… Gleichbehandlung · Ausweispflicht · Gesamt Fahrer · Gesamt Büro · Gesamt Werkstatt
```

- Строка состояния темы считается по **работающим сотрудникам её аудитории**
  (`audience` темы): «есть» = хоть одна засчитанная подпись по категории (для варианта —
  см. § 13 F10 и вопрос 6). Цифра — ссылка: раскрывает имена без подписи (как «не
  попадут — показать» в `role-picker`).
- «Скачать» — существующий `TemplateDownload` → `briefingTemplateDownloadUrl` (право
  `compliance` на просмотр). Файл выбирает `pickTemplate(category, variant, lang)`; если
  точного языка нет — кнопка качает DE и строка над ней говорит это вслух.
- «Провести» — только с `canEditModule(session, "compliance")`. Ведёт в мастер (4.4) с
  `?group=einarbeitung&category&variant&template=<id выбранной редакции>&lang`.
- «Незакрытая ведомость … Продолжить» — черновик по этой категории (приёмный или
  групповой). Стоит ВЫШЕ кнопок: сначала закончить начатое.
- «Оформить новичка целиком» — поиск по работающим + будущим (дата начала позже
  сегодня) сотрудникам → карточка с приёмной формой (все 4 темы одним экраном). Тема-
  first и человек-first нужны оба: см. § 13 F4.

### 4.3 Группа Jährliche Unterweisung `/compliance-management/briefings/jaehrlich`

Та же раскладка. Карточки: Gesamt Fahrer, тема 8; ниже заголовок «Другие должности»
с Gesamt Werkstatt и Gesamt Büro (если вопрос 1 решён «A»). Строка состояния — по
годовому правилу: «В порядке 30 · скоро 4 (до 12.10) · просрочено 5 · никогда 2».
Ближайшая дата — из `dueWithin`, та же, что в напоминании.

### 4.4 «Провести» — мастер `/new` с выбором «Сотрудники | Должности»

Мастер остаётся одним (спек 20.09 § 3.2), тема приходит из адреса, шаг «Тема»
пропускается. Материал = выбранная в группе редакция на выбранном языке (копия в
хранилище фирмы делается сервером при отправке — как сейчас).

Шаг «Кто»:

```
Кого инструктируем
[ Сотрудники | Должности ]
По умолчанию: Einarbeitung → Сотрудники; Jährliche → Должности.

Сотрудники:
  🔍 поиск                     [Все без подписи]  [Снять всё]
  ВОДИТЕЛИ
  ☑ Ivanov Petr     нет подписи
  ☐ Popescu Ion     подписал 12.03.2026 (действует до 12.03.2027)
  ☐ Kowalski Jan    в незакрытой ведомости от 20.09 → открыть     (выбрать нельзя)
  ☑ Meier Tom       выходит с 01.10.2026
  ☐ Schulz Ana      увольняется 30.09.2026
  ▸ Другие должности (12)   ← люди вне аудитории темы, свёрнуто
  Уволенные и архивные не показаны.
  Выбрано: 2

Должности: role-picker как сейчас (живой состав «попадёт N / не попадут M»),
  + строка «из них уже есть: K — подпишут повторно».
```

- **Предвыбор.** Einarbeitung/Сотрудники: отмечены работающие и будущие из аудитории
  темы без засчитанной подписи. Jährliche/Должности: отмечены должности аудитории.
  Пришли с `?employee=` (из карты покрытия/карточки) — в режиме «Сотрудники» отмечен
  ровно он, а не вся его должность (это и есть заказ владельца).
- **Кто в списке (режим «Сотрудники»)** — новое правило `eligibleFor(e, date)`: не в
  архиве, `is_active`, `employed_until` пуст или ≥ даты ведомости. Дата начала в
  будущем НЕ исключает — § 12 ArbSchG требует инструктажа ДО начала работы (тот же
  довод, что у `createHiringBriefings`). Режим «Должности» — прежний `participantsFor`
  (`worksOn`) без изменений.
- **«Уже есть»** — из тех же строк охвата (`lastCoverage`/`briefingStatus`), что карта
  покрытия. Для годовой темы показываем срок действия, для разовой — дату подписи.
- **«В незакрытой ведомости»** — участник со статусом `pending` в черновике той же
  категории. Выбрать нельзя: вторая ведомость на ту же тему для того же человека =
  дубль в доказательной папке, убираемый только аннулированием.
- Остальные шаги мастера (дата, кто проводит, формат, понимание) — без изменений.

### 4.5 Карточка сотрудника

- `EmployeeBriefingsSection` показывает **темы, положенные его должности**: 4 для всех +
  тема 8 у водителя/Vorarbeiter. Счётчик «x/y» — от этого числа.
- Приёмная форма (`?add=briefing`) — прежняя; для водителя тема 8 добавляется в список,
  если вопрос 3 решён «A». Вариант Gesamt по должности — как сейчас.
- Кнопка «Новый инструктаж» при просроченной годовой теме ведёт в мастер уже с
  `?category=…&employee=…` → режим «Сотрудники», отмечен этот человек (сейчас вела на
  пустой `/new`).

### 4.6 Ведомость, обход, подпись

Без изменений по устройству. Добавляется одно действие в черновике режима «Сотрудники»:
**«Убрать из ведомости»** у участника со статусом `pending` (DELETE разрешён стражем 153
для `pending` в `draft`). Кнопка «Пересобрать состав» у такой ведомости не показывается.

### 4.7 Nachweis (PDF/XLSX)

Строка охвата в режиме «Сотрудники» получает третью формулировку:
`briefingNachweisScopePeople` — «Teilnehmer: namentlich ausgewählte Beschäftigte ({n}),
Unterweisung am {date}». Прежняя фраза «alle N Beschäftigten der Tätigkeiten X» для
выбранных поимённо была бы **неправдой в документе для проверяющего** (§ 13 F1).
Название темы 8 — из `germanTitle`, остальное без изменений.

### 4.8 Платформенный кабинет

Секция библиотеки (`briefing-templates-section.tsx`) и `POST /api/platform/briefing-templates`
принимают тему по `topicFor` из `LIBRARY_TOPICS` — после добавления темы 8 туда загрузка
её файлов работает без правок кабинета. Меняется только список тем в таблице/селекте
(он и так строится из `LIBRARY_TOPICS`).

## 5. Данные — миграция `N_briefing_groups` (N — следующий свободный номер)

Параллельно работают другие ветки, номер берётся в момент написания кода. Шаблон,
`lock_timeout`, сверка облака — скилл `new-migration`. RLS, гранты и `module_access`
**не меняются**: все новые колонки в тех же двух таблицах под теми же политиками.

1. **Категория темы 8** (если вопрос 2 = «A»): пересоздать `staff_briefings_category_check`
   и CHECK `briefing_templates.category` с добавленным `'fahrer_jahresunterweisung'`.
   Прежние 9 значений остаются все (подпись — улика, 154).
2. **`staff_briefings.participant_mode text not null default 'roles' check (participant_mode in ('roles','people'))`.**
   Все существующие строки получают `'roles'` умолчанием (приёмные различаются по-прежнему
   `hire_employee_id`). Зачем в схеме, а не в коде — ровно довод 155: по ведомости
   нельзя восстановить, собирали её по должностям или поимённо, а от этого зависят
   пересборка, `uncoveredRoles`, область своих тем в напоминаниях и фраза в Nachweis.
3. **`staff_briefings.variant text not null default '' check (variant in ('','driver','workshop','office'))`** —
   какой бланк Gesamtunterweisung проводили. Бэкфилл:
   `update staff_briefings b set variant = t.variant from briefing_templates t
    where b.material_template_id = t.id and b.status <> 'annulled'` —
   аннулированные пропускаются (страж 153 отказывает любой правке `annulled`, а в
   охват они всё равно не идут). Закрытые страж 153 пропустит: колонки нет в его
   кортеже. Побочный эффект: `updated_at` у затронутых строк сдвинется триггером —
   допустимо, в Nachweis `updated_at` не печатается.
4. **Страж неизменяемости** `zz_staff_briefings_shape_guard` (before update; имя
   алфавитно после `zz_staff_briefings_template_guard`): `participant_mode` не меняется
   никогда после вставки; `variant` не меняется у `closed`/`annulled` (в черновике —
   можно, вместе с материалом). SECURITY DEFINER не нужен — читает только NEW/OLD.
   Флаг `kepwise.org_delete` не нужен: DELETE он не ловит.
5. `comment on column …` для обеих колонок.

**Запрос-проверка для облака** (выдать владельцу вместе с текстом миграции; затем
`npm run qa:cloud`):

```sql
select
  (select count(*) from information_schema.columns where table_name='staff_briefings'
     and column_name in ('participant_mode','variant')) as cols,             -- 2
  (select pg_get_constraintdef(oid) like '%fahrer_jahresunterweisung%'
     from pg_constraint where conname='staff_briefings_category_check') as cat_ok,
  (select count(*) from pg_trigger where tgname='zz_staff_briefings_shape_guard') as guard, -- 1
  (select count(*) from staff_briefings where category='fahrer_uvv') as old_fahrer_uvv; -- к вопросу 2
```

**Без миграции (данные):** 4 файла темы 8 → бакет `briefing-templates` + 4 строки реестра.
Путь: `scripts/assets/briefing-templates/fahrer_jahresunterweisung/driver/{de,en,ro,ru}.pdf`
(копии из `Инструктажы/…`), в `scripts/seed-briefing-templates.ts` — строка `FILE_STEM`
`"fahrer_jahresunterweisung:driver": "Jahresunterweisung_Paketzusteller"` и **редакция
по теме** (`EDITION[key] ?? EDITION_DATE`), чтобы тема 8 получила свою дату, а не
20.09. Скрипт идемпотентен (upsert по `storage_path`). В облако — загрузкой из
платформенного кабинета (без подмены `.env.local`, память `seed-pilot-reads-env-local`).

## 6. Логика (чистые модули и действия)

### 6.1 Справочник обязательств

- `BriefingPreset` получает `audience: "everyone" | JobRole[]`. Пресет 5 — тема 8,
  `recurrence: "annual"`, `audience: ["driver","foreman"]` (вопрос 4).
- `MANDATORY_CATEGORIES` (все, для колонок) остаётся; добавляется
  `mandatoryFor(role): BriefingCategory[]` — **единственный** ответ на «что положено
  этому человеку». Его зовут: `coverageGaps`, `coverageMap` (клетка вне аудитории =
  `status: "n_a"`, не входит в итоги и в `worst`), `briefing-block` (область темы =
  `audience`, а не `null`), `getEmployeeBriefings` (+ параметр должности),
  `EmployeeBriefingsSection`, `createHiringBriefings` (`isMandatory` → `mandatoryFor(role)`).
- `COLUMN_KEY` обзора и `labels.ts` получают ключ темы 8 (TypeScript заставит:
  `Record<BriefingCategory, string>`).

### 6.2 Правила

- `eligibleFor(e, date)` в `rules.ts` рядом с `worksOn` (см. 4.4) + тест, что оба
  исключают архив и уволенных до даты одинаково.
- `coverageGaps` и `briefing-block`: ведомость с `participant_mode = 'people'` **не
  расширяет** покрытые должности — как приёмная (`hire_employee_id`). Иначе своя тема,
  проведённая двум людям поимённо, начнёт спрашиваться со всей их должности.
- Годовое правило (`briefingStatus`) не меняется при вопросе 1 = «A».

### 6.3 Если вопрос 1 = «B» (Büro/Werkstatt только при приёме)

Повтор перестаёт быть свойством категории: `repeatsAnnually(category, role)` →
`bucketOf(role) === "driver"` для `gesamtunterweisung`. Меняются сигнатуры
`briefingStatus`, `lastCoverage`-потребителей, `coverageMap`, `dueWithin`,
`getEmployeeBriefings`, `briefing-block` (везде нужна должность человека), плюс тесты
всех пяти. Это ~день работы и главный риск разъезда экранов — поэтому рекомендация «A».

### 6.4 Действия (`src/lib/actions/briefings.ts`)

- `createBriefing` принимает `participant_mode` и `employee_ids`. В режиме `people`:
  ids — непустой список ≤ 500, все из своей организации (`.eq("organization_id")`),
  все `eligibleFor` на дату, ни у кого нет `pending` в черновике этой категории
  (`ActionError("briefingAlreadyOpen")`); `job_roles` = отсортированный набор их
  должностей (колонка обязательна); `variant` = вариант выбранной редакции или
  `variantForJobRole` для Gesamt; `cycle_months` по каждому. Строки участников —
  одной однородной пакетной вставкой (грабли PostgREST с NULL).
- `recomposeParticipants`: отказ для `people` (`briefingPeopleNoRecompose`) до первой
  записи — довод тот же, что у приёмной.
- Новое `removePendingParticipant({briefingId, participantId})`: только `draft`,
  только `pending`, результат DELETE через `.select("id")` (грабли «тихий отказ»),
  аудит `participant_removed`.
- Авто-закрытие (`closeHireBriefingIfSigned`) распространяется на ведомость `people`
  **ровно с одним** участником. Групповая закрывается руками, как сейчас (§ 13 F8).
- `createHiringBriefings` дописывает `variant` (по выбранной редакции или должности);
  `participant_mode` не трогает — у приёмной свой признак `hire_employee_id`.
- Гарды прежние: запись — `canEditModule(session,"compliance")`, чтения — `hasModuleAccess`.

## 7. Права

| Кто | Обзор и группы | Скачать | Провести / Убрать / Продолжить | Карточка сотрудника |
|---|---|---|---|---|
| `compliance: edit` (и admin) | да | да | да | раздел + приёмная форма |
| `compliance: view` | да | да | кнопок нет (не «серые») | раздел без кнопок |
| подписка `read_only` | да | да | кнопок нет (`canEditModule`) | как view |
| без `compliance` | редирект `homePath` (как сейчас); плитка хаба говорит «нужно право» | — | — | «нет доступа к инструктажам» словами (`empBriefingsNoAccess`, как сейчас) |
| провайдер (доступ к клиенту) | как `edit` (модель 08.09) | да | да | да |

Второй слой в БД не меняется: RLS 153 (`module_org_ids` / `edit_org_ids('compliance')`),
реестр — `briefing_templates_list()` с гардом `compliance`.

## 8. Три момента

**Пусто.**
- Пустая организация: группы показывают все темы, строка состояния «Сотрудников пока
  нет»; «Скачать» работает (бланк не зависит от штата); «Провести» ведёт в мастер,
  где режим «Сотрудники» говорит «Некого выбрать — добавьте сотрудников», а кнопка
  создания неактивна с объяснением.
- Библиотека без файла темы (между деплоем и загрузкой): карточка «Материал ещё не
  загружен платформой», «Скачать» скрыта; «Провести» разрешено без материала (как в
  приёмном потоке сейчас — `briefingLibNoTemplateHire`).
- Голый `IMP01` (без дат и документов): в «Сотрудниках» выбираем (нет дат = работает),
  «нет подписи» по всем темам своей должности; в карточке — 4 строки (5 у водителя).

**Ошибся.**
- Выбрал не тех людей: черновик → «Убрать из ведомости» (pending) или «Удалить
  черновик» (нет подписей, как сейчас).
- Подписал не тот человек: «Отменить подпись» до закрытия (как сейчас, `voided`).
- Не тот язык/материал: до закрытия материал меняется (страж разрешает); после — новая
  ведомость, старая аннулируется с причиной.
- Провёл повторно по ошибке: защищено до создания (чип «в незакрытой ведомости»,
  отказ `briefingAlreadyOpen`); у уже подписанных в Jährliche повтор безвреден — срок
  просто сдвигается от новой даты.
- Закрыл групповую ведомость с ошибочной подписью — только аннулирование всей
  ведомости (страж 153, неизменно). Поэтому групповую не закрываем автоматически.

**Через время.**
- Год прошёл: Jährliche-строки желтеют за 30 дней, краснеют после срока; напоминание
  «Годовой инструктаж: N до <дата>» теперь и по теме 8 — отдельной строкой, по
  водителям.
- Несовершеннолетний: цикл 6 месяцев (`cycle_months` в строке участника) — без
  изменений, в том числе для темы 8.
- Смена должности офис → водитель: появляется строка темы 8 («никогда»); Gesamt — см.
  вопрос 6.
- Увольнение с будущей датой: до даты человек в «Сотрудниках» с чипом «увольняется …»
  и в долгах (закон требует, пока работает); после даты — исчезает из выбора и счёта.
- Новая редакция темы 8 на 2027: загружается из кабинета; закрытые ведомости держат
  свою копию (166); «Скачать» даёт свежую.
- Полночь: `today` — `todayIn(session.organization.timezone)`, в формах `localToday()`
  (сторож `utc-dates`).

## 9. i18n — новые ключи (все 6 локалей через `npm run i18n:add`)

Термины: немецкое название темы — якорь и не переводится в Nachweis; на экране —
по глоссарию, случай 3 (немецкое + пояснение), где работник знает немецкое слово.

| Ключ | ru | de |
|---|---|---|
| `briefingGroupEinarbeitung` | Вводный инструктаж (Einarbeitung) | Einarbeitung |
| `briefingGroupEinarbeitungHint` | при приёме · {n} тем | bei Einstellung · {n} Themen |
| `briefingGroupJaehrlich` | Ежегодный инструктаж (Jährliche Unterweisung) | Jährliche Unterweisung |
| `briefingGroupJaehrlichHint` | ежегодно · {n} темы | jährlich · {n} Themen |
| `briefingGroupOtherRoles` | Другие должности | Weitere Tätigkeiten |
| `briefingGroupLanguage` | Язык бланков | Sprache der Unterlagen |
| `briefingGroupFallbackDe` | {lang} нет — скачается немецкий | {lang} nicht verfügbar — deutsche Fassung |
| `briefingGroupNoFile` | Материал ещё не загружен платформой | Unterlage noch nicht hochgeladen |
| `briefingGroupDownload` | Скачать | Herunterladen |
| `briefingGroupRun` | Провести | Durchführen |
| `briefingGroupHasOf` | Есть у {done} из {total} | Vorhanden bei {done} von {total} |
| `briefingGroupWithout` | {n} без подписи | {n} ohne Unterschrift |
| `briefingGroupAnnualLine` | В порядке {ok} · скоро {soon} · просрочено {overdue} · никогда {never} | … |
| `briefingGroupOpenDraft` | Незакрытая ведомость от {date} · Продолжить | Offene Liste vom {date} · Fortsetzen |
| `briefingGroupHireWhole` | Оформить новичка целиком | Neue Person vollständig einweisen |
| `briefingGroupNoStaff` | Сотрудников пока нет | Noch keine Beschäftigten |
| `briefingPickModePeople` | Сотрудники | Beschäftigte |
| `briefingPickModeRoles` | Должности | Tätigkeiten |
| `briefingPickAllWithout` | Все без подписи | Alle ohne Unterschrift |
| `briefingPickNone` | Снять всё | Auswahl aufheben |
| `briefingPickSelected` | Выбрано: {n} | Ausgewählt: {n} |
| `briefingPickSignedOn` | подписал {date} | unterschrieben am {date} |
| `briefingPickValidUntil` | действует до {date} | gültig bis {date} |
| `briefingPickOpen` | в незакрытой ведомости от {date} | in offener Liste vom {date} |
| `briefingPickStartsOn` | выходит с {date} | beginnt am {date} |
| `briefingPickLeavesOn` | увольняется {date} | scheidet aus am {date} |
| `briefingPickHiddenDismissed` | Уволенные и архивные не показаны | Ausgeschiedene und Archiv ausgeblendet |
| `briefingPickNobody` | Некого выбрать — добавьте сотрудников | Niemand auswählbar — Beschäftigte anlegen |
| `briefingPickAlreadyHave` | из них уже есть: {n} — подпишут повторно | davon bereits vorhanden: {n} |
| `briefingParticipantRemove` | Убрать из ведомости | Aus der Liste entfernen |
| `briefingAlreadyOpen` (ошибка) | У {names} эта тема уже в незакрытой ведомости | … bereits in offener Liste |
| `briefingPeopleNoRecompose` (ошибка) | Ведомость собрана поимённо — пересобирать по должностям нельзя | … |
| `briefingNachweisScopePeople` | (DE-документ) | Teilnehmer: namentlich ausgewählte Beschäftigte ({n}), Unterweisung am {date} |
| `briefingCatFahrerJahres` | Ежегодный инструктаж водителя доставки | Jährliche Unterweisung Paketzusteller |
| `briefingColFahrerJahr` | Водит. ежегодн. | Fahrer jährl. |
| `briefingLibFahrerJahr` | Ежегодный инструктаж: курьеры и водители доставки | Jährliche Unterweisung Paketzusteller und Kurierfahrer |
| `briefingLibAboutFahrerJahr` | Безопасность в дороге и на точке доставки: проверка машины, груз, парковка, первая помощь | Sicher unterwegs und am Zustellstopp … |
| `briefingPresetFahrerJahrContent` | перечень § 3.3 | перечень § 3.3 |
| `briefingCoverageNa` | — (не положено) | — |

Удаляются мёртвые после переделки (проверить `keys-exist` и грепом):
`briefingCoverageHireMain`, `briefingCoverageHireHint`, `briefingLibraryLink` (если
редирект), `briefingLibUse`, `briefingLibUseHire`. Сторожа: `messages.test.ts`
(паритет), `keys-exist.test.ts`, `glossary.test.ts`.

## 10. Тесты и сторожа

- `groups.test.ts` (новый): каждый элемент групп есть в `LIBRARY_TOPICS`; каждая тема
  библиотеки — хотя бы в одной группе; у темы 8 аудитория = корзина водителей;
  порядок карточек стабилен.
- `presets.test.ts`: `mandatoryFor("driver")` = 5, `mandatoryFor("office")` = 4,
  `mandatoryFor("other")` = 4.
- `rules.test.ts`: `eligibleFor` (будущий старт — да, уволен до даты — нет, архив —
  нет); `coverageGaps` не спрашивает тему 8 с офиса; people-ведомость не гасит
  `uncoveredRoles`.
- `coverage.test.ts`: клетка `n_a` у не-водителя, итоги по теме 8 только по водителям,
  `worst` не учитывает `n_a`.
- `briefing-block.test.ts`: красная строка темы 8 считает только водителей; своя тема,
  проведённая поимённо, не расширяет область.
- `query.test.ts`: `getEmployeeBriefings` для водителя — 5 строк.
- `actions/briefings.test.ts`: people-режим — чужой id, архивный, уже в черновике,
  пустой список, >500; `recompose` отказ; `removePendingParticipant` на signed — отказ;
  авто-закрытие только при одном участнике.
- `export-server.test.ts`: формулировка охвата для people-режима.
- `template-library.test.ts`: `germanTitle`/`pickTemplate` для темы 8, фолбэк на DE.
- Миграция: `migration-guard`; после применения — `npm run db:reset`, `qa:rls`
  (изоляция двух новых колонок не меняется, но прогон обязателен).
- Сторожа проекта, которые обязаны позеленеть: `app-guide.test.ts` (новые маршруты
  `/einarbeitung`, `/jaehrlich` в `qa/map.json`), `whats-new.test.ts`, `unbounded-select`,
  `utc-dates`, `delete-result`, `action-error`, `client-bundle` (словарь не в браузер —
  подписи мастера приходят строками).
- Визуальная проверка на 390 px и 1280 px под `eval@kepwise.local` (обычный сотрудник с
  правом), под view-only и под `empty@kepwise.local`.

## 11. Выпуск

1. Прогулка (этот документ) → ответы владельца на § 14 → правка спека.
2. Код по слоям `new-module`: миграция → типы → чистая логика + тесты → действия → UI →
   сид (`seed-pilot`: одна people-ведомость, водитель без темы 8, `IMP01` голый) →
   i18n → `app-guide.ts` (в том же коммите: две группы, «Сотрудники/Должности», тема 8,
   что стало с библиотекой) → `integration-seams` → `/qa`.
3. Миграция — текстом владельцу + запрос-проверка (§ 5), `qa:cloud`; **до** пуша кода.
4. Пуш по команде владельца (прод заморожен с 29.08), `/prod-check`.
5. Сразу после деплоя — 4 файла темы 8 через платформенный кабинет, проверить
   «Скачать» на всех четырёх языках.
6. «Что нового» (скилл `whats-new`): две группы, выбор людей поимённо, новая ежегодная
   тема водителя — и прямо: «у водителей появится красная строка по новой теме»
   (если вопрос 5 = «A»).

## 12. Что не делаем

- Рассылку и подпись без беседы; редактор содержания; TR/PL-бланки.
- «Один скан подписного листа на всю ведомость» для истории до KEPwise (вопрос 7).
- Переименование существующих категорий и ключей (`gesamtunterweisung` остаётся —
  на неё ссылаются закрытые ведомости).
- Отдельную таблицу групп в БД: группы — справочник в коде, как `NACHWEIS_RULES`.

## 13. Решения после прогулки

Прогулка по методу `product-walkthrough`: три момента × кадровик, водитель, человек без
права, фирма с импортом на 60 человек (+ провайдер). Сверено с `qa/decisions.md`
(библиотека общая, оговорка, ведомость по бумажному бланку, `<Link replace>`) — эти
решения не пересматривались.

### F1. Проверяющий читает в Nachweis «все N работающих по должностям», хотя людей выбрали поимённо
- **Роль и момент:** кадровик · «через время» (проверка BG через полгода).
- **Шаги:** Einarbeitung → Datenschutz → «Провести» → выбрал 3 новичков → закрыл → PDF.
- **Где упирается:** `export-server.ts` печатает `briefingNachweisScope` по `job_roles`:
  «alle 3 Beschäftigten der Tätigkeit Fahrer» — а водителей 40.
- **Решено:** колонка `participant_mode` (§ 5.2) + третья формулировка (§ 4.7).
  Уровень «миграция на проде»: без признака в схеме это не восстановить задним числом.

### F2. «Пересобрать состав» втягивает в поимённую ведомость всю должность
- **Роль и момент:** кадровик · «ошибся».
- **Решено:** отказ `briefingPeopleNoRecompose` до записи, кнопка не рисуется (§ 6.4).

### F3. Поимённая ведомость по своей теме начинает спрашивать эту тему со всей должности
- **Роль и момент:** фирма · «через время», напоминания.
- **Решено:** people-ведомость в `coveredRoles`/`uncoveredRoles` не идёт — как приёмная (§ 6.2).

### F4. Кадровик с одним новым водителем нажимает «Провести» четыре раза
- **Роль и момент:** кадровик в спешке · «пусто» (первый день новичка).
- **Шаги:** Einarbeitung → Datenschutz → Провести → … ×4, четыре мастера.
- **Где упирается:** группа устроена «тема → люди», а у него «человек → все темы»;
  приёмная форма в карточке делает это одним экраном, но с экрана группы её не видно.
- **Решено:** «Оформить новичка целиком» вверху Einarbeitung → карточка `?add=briefing` (§ 4.2).

### F5. Новичок, принятый с 1-го числа следующего месяца, не выбирается
- **Роль и момент:** кадровик · «пусто».
- **Где упирается:** `worksOn` на сегодня его не считает работающим; § 12 ArbSchG
  требует инструктажа ДО начала.
- **Решено:** `eligibleFor` для режима «Сотрудники», чип «выходит с …» (§ 4.4).

### F6. Инструктаж дважды одному человеку — две ведомости в папке
- **Роль и момент:** кадровик · «ошибся» (вернулся к недоделанному через день).
- **Решено:** чип «в незакрытой ведомости → открыть», запрет выбора, серверный отказ
  `briefingAlreadyOpen`; на карточке темы «Незакрытая ведомость · Продолжить» выше кнопок.

### F7. Не тот человек в черновике — убрать нечем, кроме удаления всей ведомости
- **Роль и момент:** кадровик · «ошибся».
- **Где упирается:** в режиме «Должности» состав правит пересборка; в поимённом её нет.
- **Решено:** `removePendingParticipant` (§ 4.6, § 6.4).

### F8. Авто-закрытие групповой ведомости отнимает окно для исправления подписи
- **Роль и момент:** инструктор · «ошибся» (подписал не тот человек на общем планшете).
- **Где упирается:** после закрытия исправить нельзя — только аннулировать всю ведомость
  с подписями остальных.
- **Решено:** авто-закрытие только при одном участнике; групповые — руками, как сейчас.

### F9. Группа водителей на разных языках
- **Роль и момент:** водитель · «в процессе» (румын и русский на одной ведомости).
- **Где упирается:** у ведомости один материал.
- **Решено:** одна ведомость = один язык материала (выбран сверху группы, виден в
  имени материала в Nachweis); каждый подтверждает на своём языке (`confirm_locale`,
  как сейчас); нужен второй язык — «Скачать» на нём же с той же карточки, либо вторая
  ведомость. Новой механики не заводим.

### F10. Офисный сотрудник стал водителем — Gesamt «в порядке», хотя водительский бланк он не видел
- **Роль и момент:** фирма · «через время».
- **Где упирается:** охват считается по категории; вариант не хранится. Спек 20.09 § 7
  обещал «никогда» при смене должности — в коде этого нет.
- **Решено:** колонку `variant` пишем с этой миграции (данные нельзя восстановить
  потом у ведомостей со своим файлом). Считать ли охват по варианту — **вопрос 6**.

### F11. Импорт 60 человек: в первый день пять красных строк, а бумажная история до KEPwise вносится только поштучными сканами
- **Роль и момент:** фирма с импортом · «пусто».
- **Шаги:** 60 человек без подписей → 4 строки «без инструктажа: 60» + строка темы 8
  «без инструктажа: 40»; фирма всё это проводила на бумаге.
- **Где упирается:** внести прошлое можно ведомостью задним числом, но
  `markParticipantPaper` требует файл на КАЖДОГО участника, а у фирмы один
  Teilnehmerliste на 40 подписей.
- **Решено в этом срезе:** ничего нового (YAGNI без решения); **вопрос 7**.
  Строки напоминаний по-прежнему одна на тему, не на человека — лента не тонет.

### F12. День выпуска: у всех водителей сразу красная тема 8, а файла ещё нет
- **Роль и момент:** пилотная фирма · «через время» (утро после релиза).
- **Решено:** загрузка файлов — шаг 5 выпуска, сразу после деплоя; «Провести» без
  материала разрешено. Красная строка с первого дня или с отсрочкой — **вопрос 5**.

### F13. Человек без права видит кнопку «Провести», которая откажет
- **Роль и момент:** view-only / read_only · «пусто».
- **Решено:** «Провести», «Убрать», «Продолжить», «Оформить новичка» не рисуются без
  `canEditModule`; «Скачать» остаётся (просмотр библиотеки — право view, решение 20.09).
  Без модуля — редирект и плитка хаба со словами (как сейчас).

### F14. Карточка сотрудника у водителя показывает 4/4 ✓, а тема 8 не проведена
- **Роль и момент:** кадровик · «через время».
- **Решено:** раздел и счётчик — по `mandatoryFor(role)` (§ 4.5).

### F15. Закладки и «Что нового» ведут на `/library`
- **Решено:** редирект на `/einarbeitung` (§ 4.1), маршрут остаётся в `qa/map.json` как
  редирект.

**Итог прогулки:** находок уровня «миграция на проде» три — F1 (`participant_mode`),
F10 (`variant`), категория темы 8; все три решены в § 5 до кода. Спек готов к коду
после ответов на вопросы 1–3 (они меняют логику повтора и состав приёма); 4–7 можно
решить по ходу, не трогая миграцию.

## 14. Открытые вопросы владельцу

1. **Gesamtunterweisung Büro и Werkstatt — ежегодно или только при приёме?**
   Закон (§ 4 DGUV V1, у мастерской ещё § 14 GefStoffV) требует минимум раз в год для
   всех, сами бланки называются «Jährliche». Сейчас программа так и считает.
   A) ежегодно, как сейчас; во вкладке Jährliche ниже водительских, блоком «Другие
   должности» (рекомендую). B) только при приёме — напоминания о них пропадут.
2. **Ключ новой темы.** A) новая тема `fahrer_jahresunterweisung` (рекомендую, старое
   не зачтётся). B) взять имеющуюся «Fahrerunterweisung (UVV)» `fahrer_uvv` — тогда
   старые ведомости с этой темой зачтутся как тема 8.
3. **Тема 8 у нового водителя.** A) до первого выезда — пятая тема в приёме водителя
   (так написано на слайде 1 самого материала). B) первый раз в течение года после
   приёма.
4. **Тема 8 для Vorarbeiter?** A) да, как водителям (у него тот же материал Gesamt).
   B) нет, только водители.
5. **Красная строка по теме 8 в день выпуска.** A) сразу у всех водителей.
   B) отсрочка до даты (например, 31.12.2026).
6. **Сменил должность — годовая тема заново?** A) да: подпись под бланком другой
   должности не засчитывается (§ 12 Abs. 1 ArbSchG, «Veränderungen im
   Aufgabenbereich»). B) нет, как сейчас: любая Gesamtunterweisung засчитывается.
7. **Бумажная история до KEPwise.** A) пока как есть: ведомость задним числом и скан на
   каждого. B) следующим срезом — «один скан подписного листа на всю ведомость».

## 15. Ответы владельца 28.09 (закрывают § 14)

1. Gesamtunterweisung Büro и Werkstatt — **каждый год** (блок «Другие должности» во вкладке Jährliche).
2. Тема 8 — **отдельная категория** `fahrer_jahresunterweisung`; старые ведомости UVV её не засчитывают.
3. Тема 8 у нового водителя — **в течение первого года** (не до первого выезда; в приём не входит).
4. Тема 8 — **только водителям** (не Vorarbeiter).
5. Старт: **отсрочка до 31.12.2026** — до этой даты отсутствие темы 8 жёлтое, потом красное.
6. Смена должности — годовой инструктаж **заново по новой должности** (подпись под бланком другой должности не засчитывается).
7. Бумажная история — **один скан подписного листа на всю ведомость** (этим же срезом; загрузка напрямую в хранилище, без лимита 2 МБ).

## 16. Неизменность подписей — требование владельца 28.09

Юридическое уточнение владельца: электронная подпись под инструктажем годится,
**если после подписи ни подписи, ни документ нельзя изменить незаметно, а каждая
ещё разрешённая правка хранит кто/что/когда.** Сделано в миграции 200 и коде
(RC v0.46.0, блок D):

| Путь изменения | Чем держится |
|---|---|
| Правка подписанной/бумажной/отменённой строки участника (путь, время, имя, язык, должность, цикл, причины) | страж `zz_staff_briefing_participants_seal_guard` (200) поверх 153/165 |
| Время подписи, автор и время отмены | ставит база (`now()`, `auth.uid()`), не клиент; `voided_at`/`voided_by` |
| Подпись вне папки своей ведомости | страж 200 (путь `<org>/briefing/<id>/…`) |
| Закрытая/аннулированная ведомость | 153/155 (кортеж), 166 (образец), 200 (`participant_mode`, `variant`, `held_at`, подпись проводившего, `closed_by`, `created_at`) |
| Момент проведения бумажного листа (DT2) | ставится только переходом draft → closed, не в будущем; `instructor_signed_at` и `closed_by` — от базы |
| Файлы подписей и листов (бакет `signatures`) | у клиента только INSERT (нет политик UPDATE/DELETE); загрузка в папку ведомости — только черновику с правом compliance: edit; служебным ключом убирается лишь объект, на который не ссылается ни одна строка (BS1/BS3) |
| Материал закрытой ведомости (бакет `documents`) | ограничивающая политика DELETE (200): не удалить и не подложить другой файл под тем же путём |
| Действия (подпись, скан, лист, отсутствие, возврат, отмена подписи, закрытие, аннулирование, удаление черновика, пересборка, «убрать», создание) | каждое пишет событие журнала: автор, время, «что было → что стало»; без текста причины отсутствия (ст. 9 DSGVO) |
| Nachweis | при закрытии — отпечаток SHA-256 содержания (поля, строки, хэши файлов) в `staff_briefing_report_hashes` (`sealed`); выгрузка печатает Dokument-ID и отпечаток, сверяет с записанным (расхождение — плашка), пишет SHA-256 выданного PDF (`export`) под Dokument-ID; журнал только растёт, пишет его только сервер |

Сторож — `src/lib/briefings/immutability.guard.test.ts` (перечень путей: новый
путь без строки роняет тест). Отпечаток не включает статус/аннулирование и
материал — это законные правки после закрытия, их держат стражи и печать
аннулирования.
