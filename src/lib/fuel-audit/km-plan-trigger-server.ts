// Пересчёт пробега к норме (правило K), когда меняются отсутствия и лист курьеров.
//
// Дни по норме для курьера без тура зависят от отпусков, больничных и отметок листа
// курьеров (Frei, «в другом месте», спек km-plan-flex-norm § 2). Туры, закрепления и
// статус машины пересчёт уже зовут; эти входы — нет, и находка о пробеге отставала до
// следующего пересчёта по другому поводу (стык KS1).
//
// ОТЛОЖЕННО (`after`): ответ человеку пересчёт не ждёт. Лист курьеров — самый частый
// клик планирования, и ожидание полного прохода аудита на каждом было бы заметно.
// «Выстрелил и забыл», как и у соседей: провал уходит в лог, догонит следующий проход.
// Служебным ключом (внутри `recomputeFindings`): у диспетчера права `fuel` может не быть.
//
// Только когда изменённые дни задевают окно K — текущий или прошлый месяц: дальше K не
// считается (решение 45), и правка отпуска на март не стоит прохода по выписке.
import { after } from "next/server";
import { kWindowMonths, recomputeFindingsQuietly } from "./findings-server";
import { fuelHeadOf } from "./fuel-org-server";
import { addDays } from "./period";

/** Отрезок изменённых дней включительно; `to: null` — открытый (больничный без конца). */
export type ChangedDays = { from: string; to: string | null };

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Последний день месяца `YYYY-MM`. */
function monthEnd(month: string): string {
  const [y, m] = month.split("-").map(Number);
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
  return addDays(next, -1);
}

/**
 * Половины месяцев окна K (прошлый и текущий), которые задевают изменённые дни. Месяц
 * берётся целиком (обе половины): K считается за месяц, как у `saveFlexNorm`.
 * Пусто — пересчитывать нечего.
 */
export function kHalvesTouched(today: string, changed: readonly ChangedDays[]): string[] {
  const ranges = changed.filter((r) => ISO.test(r.from) && (r.to === null || ISO.test(r.to)));
  const out: string[] = [];
  for (const month of kWindowMonths(today)) {
    const from = `${month}-01`;
    const to = monthEnd(month);
    const hit = ranges.some((r) => {
      const [a, b] = r.to !== null && r.to < r.from ? [r.to, r.from] : [r.from, r.to];
      return a <= to && (b === null || b >= from);
    });
    if (hit) out.push(`${month}-H1`, `${month}-H2`);
  }
  return out;
}

/**
 * Идущие проходы, ключ — ГОЛОВА компании: проход один на компанию, из какой бы локации ни
 * пришла правка (`recomputeFindings` сам приводит организацию к голове). Лист курьеров правят
 * клетка за клеткой, и без этого двадцать правок запускали бы двадцать полных проходов аудита
 * разом, а отставший проход (прочитал данные до соседней правки, закончил позже) перезаписывал
 * бы свежий результат. Пока проход идёт, новые поводы только копят половины; после него
 * выполняется ОДИН догоняющий проход — он читает данные уже со всеми правками.
 *
 * В пределах одного экземпляра сервера: два экземпляра разом — редкость, и расхождение
 * лечит следующий повод.
 */
const inFlight = new Map<string, { pending: Set<string> | null }>();

/** Ключ замка — голова компании; не узнали — сама организация (хуже, но проход состоится). */
async function lockKey(orgId: string): Promise<string> {
  try {
    return await fuelHeadOf(orgId);
  } catch {
    return orgId;
  }
}

/** Проход с догоном. Экспорт — для тестов; приложение зовёт `recomputeKmPlanLater`. */
export async function runKmPlanRecompute(orgId: string, tz: string, where: string, halves: readonly string[]): Promise<void> {
  // Ожидание — ДО проверки замка: от неё до записи в `inFlight` ожиданий нет.
  const key = await lockKey(orgId);
  const running = inFlight.get(key);
  if (running) {
    running.pending ??= new Set();
    for (const h of halves) running.pending.add(h);
    return;
  }
  const state: { pending: Set<string> | null } = { pending: null };
  inFlight.set(key, state);
  try {
    let batch: string[] | null = [...halves];
    while (batch) {
      // Провал прохода не должен съесть накопленные поводы: логируем и идём к догоняющему.
      try {
        await recomputeFindingsQuietly(orgId, tz, where, { halves: batch });
      } catch (e) {
        console.error(`[${where}] km plan recompute:`, e instanceof Error ? e.message : e);
      }
      // Между этой проверкой и выходом из цикла нет ожиданий: новый повод не потеряется.
      const queued: Set<string> | null = state.pending;
      state.pending = null;
      batch = queued ? [...queued].sort() : null;
    }
  } finally {
    inFlight.delete(key);
  }
}

/**
 * Запланировать пересчёт K после ответа. `orgId` — любая локация компании (проход один
 * на компанию). Вне запроса `after` недоступен (скрипт, тест без моков): пересчёта нет,
 * строка в логе — действия приложения всегда идут внутри запроса, и само действие уже
 * сделано, отменять его из-за производных находок не за что.
 */
export function recomputeKmPlanLater(orgId: string, tz: string, today: string, where: string, changed: readonly ChangedDays[]): void {
  const halves = kHalvesTouched(today, changed);
  if (halves.length === 0) return;
  try {
    after(() => runKmPlanRecompute(orgId, tz, where, halves));
  } catch (e) {
    console.error(`[${where}] km plan recompute not scheduled:`, e instanceof Error ? e.message : e);
  }
}
