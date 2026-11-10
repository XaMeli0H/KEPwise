// src/lib/demo/year/people.ts — часть «год работы»: люди — карточки, отсутствия, рабочее время.
//
// Идемпотентность. Строки части лежат под детерминированными id (`ctx.id`), запись идёт через
// upsert по id: повторный запуск обновляет, а не плодит. Таблицы, которые только дописываются
// (журнал `worktime_events`, ставки `employee_pay_terms`), пишутся с `ignoreDuplicates` — на
// живой фирме повтор ничего не меняет в журнале, на свежей он собирается заново. Если график
// сдвинулся (другой «сегодня»), старые строки журнала остаются: полный пересев — на свежей фирме.
//
// Подчасти и порядок: карточки (анкета, папка, приём, ушедшие) → отсутствия → рабочее время.
// Табель читает отпуска и больничные уже после того, как они легли: часы не ставятся на дни отсутствия.
import type { YearCtx, YearPartSummary } from "./context";
import { seedAbsences } from "./people-absences";
import { seedLeaverBriefings } from "./people-briefings";
import { seedCards } from "./people-cards";
import { loadEmps, makeEnv } from "./people-env";
import { seedWorktime } from "./people-worktime";

export async function seedYearPeople(ctx: YearCtx): Promise<YearPartSummary> {
  const rows: Record<string, number> = {};
  const notes: string[] = [];
  const statuses: Record<string, number> = {};
  const env = makeEnv(ctx, await loadEmps(ctx), rows, notes);

  await seedCards(env);
  await seedLeaverBriefings(env);
  await seedAbsences(env, statuses);
  await seedWorktime(env, statuses);

  return { rows, statuses, notes };
}
