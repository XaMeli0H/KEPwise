# Отчёты «Численность по месяцам» и «Использование машин» — 03.10.2026

Заказ владельца 03.10 (бумажные листы клиента BRO Logistik: «Jahr/Monat × Voll/Teil/
KEP/Büro/Minijob/GF» и «Schlüsselübergabeprotokoll für Dienstfahrzeuge — E/W/S по дням»).
Решения владельца в чате 03.10: KEP = только за рулём; E/S — автоматически + правка.

## A. Численность по месяцам (Personalbestand)

**Где:** хаб «Отчёты», строка в группе «Выгрузки», экран выбора «с года — по год +
формат (Excel/PDF) + язык документа» (как `/reports/fuel`). Право: `hr` (view) или
«Отчёты»; журнал выгрузки и читатель — `beginReportExport` (module `hr`, report
`headcount_export`). Область — текущая организация (локация), как у прочих выгрузок.

**Значение месяца** — состав на последний день месяца (как `ma_headcount_avg`,
BNetzA). Текущий месяц — на сегодня (в поясе фирмы). Будущие месяцы — пусто.
Месяцы до первого `employed_since`/`internship_started_on` фирмы — «x», как на листе.
**Среднее** — сумма заполненных месяцев / их число, 2 знака.

**Кто считается на дату D:** `(employed_since ≤ D или стажёр на D)` и
`coalesce(employed_until, archived_at::date (пояс фирмы), ∞) ≥ D`. Стажёр на D —
формула `is_intern` (119): практика началась, контракт ещё нет.

**Строки (как на листе, суммы сходятся):**
| строка | правило |
|---|---|
| Gesamt | все |
| Vollzeit | всё, что не Teilzeit |
| Teilzeit | part_time + mini_job |
| Voll KEP | KEP-роль, не стажёр, не GF, вид ≠ part_time/mini_job |
| Teil KEP | KEP-роль, part_time |
| Praktikanten | стажёры на D (любая роль; на листе — «Praktikanten KEP») |
| Voll Büro | не KEP, не стажёр, не GF, вид ≠ part_time/mini_job |
| Teil Büro | не KEP, part_time |
| Minijob | mini_job (любая роль) |
| Geschäftsführer | employment_type = managing_director |
Проверка: Vollzeit = Voll KEP + Praktikanten + Voll Büro + GF; Teilzeit = Teil KEP +
Teil Büro + Minijob; Gesamt = Vollzeit + Teilzeit.

**KEP-роли (решение владельца):** `driver`, `foreman`. Остальное — Büro (в т.ч.
диспетчер, Verkehrsleiter, мастерская, склад). Это НЕ правило Marktzugang (там KEP шире)
— подпись под таблицей: «KEP = Fahrer und Vorarbeiter; abweichend von der BNetzA-Meldung».

**Вид занятости `unknown`, temporary, lent_out, borrowed** → считаются Vollzeit
(как в отчёте Marktzugang по умолчанию); `unknown` дополнительно — строка-примечание
«N ohne Beschäftigungsart» под таблицей, если таких > 0.

**Ограничение (честно в примечании):** смена вида занятости и должности не хранится —
прошлые месяцы считаются по сегодняшним значениям.

**Файл:** один лист, блоки по годам сверху вниз (как бумага), шапка «Jahr/Monat · Jan…Dez ·
Durchschnitt». Имя: `Personalbestand – <Фирма> – 2023–2026.xlsx`.

## B. Использование машин по дням (Fahrzeugeinsatz)

**Где:** раздел «Автопарк» → «⋯» → «Использование машин» (новый экран
`/fleet/usage?month=YYYY-MM`) — сетка месяца с правкой; хаб «Отчёты» — строка
выгрузки (Excel/PDF) того же месяца. Право читать: `fleet` (view) или «Отчёты»; править
отметки: `fleet: edit` (`canEditModule`). Наблюдатель провайдера — как у выгрузок.

**Дни-колонки:** рабочие дни месяца по неделе фирмы (`vacation_week` пн–пт/пн–сб)
+ праздники земли, выпавшие на рабочий день — колонка «F»; 24.12 и 31.12 — колонка «B»
(не считается рабочим днём). Воскресенья (и субботы при пн–пт) не выводятся.
Шапка: «Dezember 2025 — 19 Werktage».

**Строки:** машины, которые были в парке хоть один рабочий день месяца
(`coalesce(in_fleet_since, created_at::date) ≤ конец`, не в архиве до начала месяца),
сортировка по госномеру. День до появления/после архива — пусто.

**Код дня (автоматически, по убыванию приоритета):**
1. Ручная отметка диспетчера (если есть) — она и стоит.
2. **W** — статус машины на день `in_maintenance` или `out_of_service` (`vehicleStatusAt`).
3. **E** — пробег за день > 0 по KEPgeo (у подключённых машин), ИЛИ у машины есть тур
   (`vehicles.tour_id`) и в этот день его кто-то ехал (`loadTourDays`).
4. **S** — иначе.
Источники E есть примерно с 09.2026; раньше без ручной отметки день = S — примечание
под таблицей «automatisch ab <дата>; davor S, sofern nicht von Hand gesetzt».

**Итоги:** справа по машине доли E/W/S от рабочих дней месяца (2 знака, как на листе);
внизу — число машин в E за день; в углу — сумма долей E (34,32 на листе = «машин в
среднем в работе»), W, S.

**Правка:** тап по ячейке — меню E/W/S/«авто». Новая таблица
`vehicle_day_marks` (миграция 217): `organization_id, vehicle_id, day, code (E|W|S),
created_by, created_at`; история append-only — новая строка перекрывает старую,
«авто» = строка с `code = null`. RLS: чтение `fleet` view, запись `fleet` edit +
`can_edit_module`; день не в будущем больше чем на 31 день.

## Вне объёма

История смены вида занятости (нужна отдельная таблица событий); B-дни, кроме
24.12/31.12; KEPgeo-пробег за прошлые месяцы до подключения.

## Решения после прогулки 03.10 (обязательны для кода)

1. **Область (владелец):** из головной компании — вся фирма (`company_org_ids`, как
   `ma_headcount`), из депо — только депо. Переезд внутри фирмы итог фирмы не меняет;
   в депо — по текущей локации (примечание «Standort = aktueller Standort»).
2. **Одна категория на человека на дату**, порядок: стажёр → GF
   (`employment_type = managing_director`) → mini_job → part_time → Voll. Vollzeit =
   Voll KEP + Praktikanten + Voll Büro + GF; Teilzeit = Teil KEP + Teil Büro + Minijob.
   `job_role = management` без вида GF — не GF (примечание с числом).
3. **Примечания под таблицей** (только если > 0): без даты приёма — не посчитаны; должность
   «водитель» у импортированных без должности (job_role по умолчанию) — «prüfen»;
   `unknown` вид занятости — посчитан как Vollzeit; история должности/вида не хранится
   (если `job_role_since` в периоде — «N Positionswechsel, Vormonate nach heutiger Position»).
4. **E (владелец):** приоритет: ручная отметка → KEPgeo ≥ 5 км за день → W (статус
   `in_maintenance`/`out_of_service` в любой момент дня) → тур машины (`vehicles.tour_id`)
   по плану ехал кто-то (`loadTourDays`, только в рабочие дни, не F/B) — подпись
   «E laut Tourenplanung» → S. KEPgeo читается от имени фирмы после гарда fleet/«Отчёты»
   (не от права kepgeo смотрящего): одинаковые цифры для всех; KEPgeo недоступен —
   строка «KEPgeo-Daten nicht verfügbar» и E только по плану/отметкам.
5. **Колонки F и B** показываются, но пусты и не входят в рабочие дни. Нет земли у фирмы
   (и у локации) — праздников нет, на экране и в файле: «Bundesland fehlt — Feiertage nicht
   berücksichtigt (Einstellungen → Standorte)».
6. **Доля E/W/S** — от рабочих дней месяца, когда машина была в парке; текущий месяц —
   до сегодня, подпись «Stand <дата>». Нижняя строка — машин в E за день; в углу сумма долей.
7. **Миграция 217 `vehicle_day_marks`:** append-only (`organization_id, vehicle_id, day,
   code E|W|S|null(=авто), created_by, created_at`); триггер: `vehicle_id` принадлежит
   `organization_id` той же компании; RLS: чтение — fleet/scheduling view или «Отчёты»
   (через сервисный читатель экспорта), запись — `can_edit_module` fleet ИЛИ scheduling;
   `day ≤ сегодня + 31`. Читается по `vehicle_id` (переезд машины отметки не теряет),
   последняя по `(created_at, id)`, всегда через `readAll`.
8. **Экран `/fleet/usage`:** месяц-переключатель; на телефоне — «день = список машин»
   (дата-переключатель, у каждой машины E/W/S/авто), на широком экране — сетка с
   закреплённой колонкой госномера. Пусто (нет машин) — «Noch keine Fahrzeuge». Отметка
   применяется локально, без перезагрузки KEPgeo; KEPgeo — один вызов на месяц (≤ 31
   день), сетка стримится через Suspense.
9. Машина без `in_fleet_since` — с даты заведения; примечание «ab Anlage im System».
