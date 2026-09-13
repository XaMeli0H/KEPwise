# Tourenplanung Implementation Plan

> Спек: `docs/superpowers/specs/2026-09-13-tourenplanung-design.md` (после
> прогулки 13.09). Исполняется в сессии по слоям `new-module`; после — агенты
> `slice-check` и `integration-seams`.

**Goal:** недельная доска туров по дням в «Операциях»: считается из карточек,
руками только замены и стажёры; лист на стену собирается сам.

**Architecture:** одна append-only таблица `tour_plan_entries` (135); вся
логика доски — чистые функции `src/lib/tourenplanung/*` с тестами; страница
`/tourenplanung` грузит неделю одной волной и рендерит четыре вида по
`view=`; лист снизу — клиентский компонент над двумя server actions.

## Задачи

1. **Миграция 135** — таблица, индексы, триггер «update только removed_*»,
   RLS `scheduling`, `move_employee_to_location` с переездом записей.
   Применить локально; типы `TourPlanEntry`.
2. **Логика** `src/lib/tourenplanung/`:
   - `week.ts` — понедельник недели, дни недели по `vacation_week`, KW,
     сдвиг недель;
   - `board.ts` — из туров, людей, машин, отсутствий и записей → клетки по
     тур-дням и человеко-дням, счётчики, свободные по дню, причины;
   - `segments.ts` — слияние одинаковых соседних клеток в отрезки;
   - `sheet.ts` — строки листа на стену (Ersatz с днями, Start ab, пулы).
   Тесты на каждый файл: три момента (пусто · ошибся · через время).
3. **Actions** `src/lib/actions/tourenplanung.ts` — `setPlanEntries`,
   `removePlanEntries`; гард `canEditModule("scheduling")`, `assertOwned`,
   `ActionError`, `revalidatePath("/tourenplanung")`.
4. **UI** `src/app/(app)/tourenplanung/page.tsx` + `src/components/tourenplanung/`:
   шапка недели и счётчики, `tours-board`, `people-board`, `day-list`,
   `wall-sheet` (+ печать), `plan-sheet` (лист снизу), `export` (Excel через
   ExcelJS в route handler). HubLink в `/daily`.
5. **Сид** — Stammfahrer у туров, FLEX, стажёр, открытый больничный, две записи.
6. **i18n** — ключи `tp*` в шести языках, глоссарий (Tourenplanung, Stammfahrer,
   Ersatzfahrer не переводятся).
7. **Документы** — CHANGELOG, `qa/decisions.md` (что задумано), память.
