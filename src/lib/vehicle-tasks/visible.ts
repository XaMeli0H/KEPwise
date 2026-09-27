// Какие задачи машины показывает карточка (находка M6, 27.09).
//
// Раньше карточка фильтровала только открытые: задача, отмеченная «Готово» по
// ошибке, исчезала навсегда — вернуть её («Открыть снова») было неоткуда.
// Теперь рядом с открытыми видны недавно закрытые: за последние
// `DONE_VISIBLE_DAYS` дней и не больше `DONE_VISIBLE_MAX` штук — ровно столько,
// чтобы поправить промах, но без многолетнего хвоста выполненного.
export const DONE_VISIBLE_DAYS = 30;
export const DONE_VISIBLE_MAX = 5;

type TaskLike = { status: string; done_at: string | null };

export function visibleVehicleTasks<T extends TaskLike>(tasks: T[], now: Date = new Date()): T[] {
  const since = now.getTime() - DONE_VISIBLE_DAYS * 86_400_000;
  const open = tasks.filter((t) => t.status !== "done");
  const done = tasks
    .filter((t) => t.status === "done" && t.done_at && Date.parse(t.done_at) >= since)
    .sort((a, b) => Date.parse(b.done_at!) - Date.parse(a.done_at!))
    .slice(0, DONE_VISIBLE_MAX);
  return [...open, ...done];
}
