// Список «пункт не откатился» после УДАЛЕНИЯ ремонта из его карточки.
//
// Карточки удалённого ремонта больше нет (страница отвечает 404), поэтому список показывает
// страница списка ремонтов. Донести его туда надо через переход: он лежит в памяти модуля
// (мягкий переход её не сбрасывает) и в sessionStorage (переживает перезагрузку вкладки).
// Из хранилища запись читается ОДИН раз и сразу стирается; дальше список живёт только в
// памяти, пока человек не нажмёт «Понятно». Хранилище недоступно (частный режим) — остаётся память.
//
// Баннер читает список через `useSyncExternalStore` (`subscribeNotReverted` / `notRevertedSnapshot`),
// без setState в эффекте.
import type { NotRevertedPoint } from "@/lib/actions/repairs";

export const NOT_REVERTED_FLASH_KEY = "kepwise.repair.notReverted";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** Один и тот же пустой массив: снимок для React обязан быть стабильной ссылкой. */
const EMPTY: NotRevertedPoint[] = [];

let current: NotRevertedPoint[] = EMPTY;
/** Хранилище уже прочитано (или список только что положен): второй раз в него не ходим. */
let loaded = false;
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

function session(): Store | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function isPoint(v: unknown): v is NotRevertedPoint {
  if (!v || typeof v !== "object") return false;
  const p = v as Record<string, unknown>;
  return (
    (p.itemId === null || typeof p.itemId === "string") &&
    (p.kind === "plan_item" || p.kind === "counter") &&
    typeof p.title === "string" &&
    typeof p.why === "string"
  );
}

/** Прочитать запись хранилища и стереть её. Мусор или отказ хранилища — пусто. */
function readOnce(store: Store | null): NotRevertedPoint[] {
  try {
    const raw = store?.getItem(NOT_REVERTED_FLASH_KEY);
    store?.removeItem(NOT_REVERTED_FLASH_KEY);
    if (!raw) return EMPTY;
    const parsed: unknown = JSON.parse(raw);
    const points = Array.isArray(parsed) ? parsed.filter(isPoint) : [];
    return points.length > 0 ? points : EMPTY;
  } catch {
    // Битая запись — не повод ронять список ремонтов.
    return EMPTY;
  }
}

/** Положить список перед переходом. Пустой список стирает прежний: баннера не будет. */
export function stashNotReverted(points: NotRevertedPoint[], store: Store | null = session()): void {
  const clean = points.filter(isPoint);
  current = clean.length > 0 ? clean : EMPTY;
  loaded = true;
  try {
    if (current.length > 0) store?.setItem(NOT_REVERTED_FLASH_KEY, JSON.stringify(current));
    else store?.removeItem(NOT_REVERTED_FLASH_KEY);
  } catch {
    // Хранилище переполнено или закрыто — список остаётся в памяти.
  }
  emit();
}

/**
 * Текущий список для баннера. При первом обращении дочитывает хранилище (перезагрузка вкладки
 * между удалением и списком) и стирает запись; дальше отдаёт то же самое, пока список не закроют.
 */
export function notRevertedSnapshot(store: Store | null = session()): NotRevertedPoint[] {
  if (!loaded) {
    loaded = true;
    current = readOnce(store);
  }
  return current;
}

/** На сервере и при гидратации списка нет. */
export function notRevertedServerSnapshot(): NotRevertedPoint[] {
  return EMPTY;
}

export function subscribeNotReverted(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** «Понятно»: список прочитан — убрать из памяти и из хранилища. */
export function dismissNotReverted(store: Store | null = session()): void {
  current = EMPTY;
  loaded = true;
  try {
    store?.removeItem(NOT_REVERTED_FLASH_KEY);
  } catch {
    // Хранилище закрыто — в памяти уже пусто.
  }
  emit();
}

/** Забрать список и закрыть его: второе чтение вернёт пусто (для тестов и разового чтения). */
export function takeNotReverted(store: Store | null = session()): NotRevertedPoint[] {
  const out = notRevertedSnapshot(store);
  dismissNotReverted(store);
  return out;
}

/** Только для тестов: состояние «вкладку только что открыли» — память пуста, хранилище не читали. */
export function resetNotRevertedForTest(): void {
  current = EMPTY;
  loaded = false;
}
