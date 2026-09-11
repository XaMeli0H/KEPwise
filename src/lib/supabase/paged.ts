// src/lib/supabase/paged.ts — чтение растущей таблицы целиком, страницами.
//
// PostgREST отдаёт не больше тысячи строк за запрос — со статусом 200 и без
// ошибки. Код, который читает «все отпуска организации» одним запросом, получает
// первую тысячу и считает, что получил всё. Прогон 11.09 показал цену: выгрузка
// отпусков теряла отпуска 290 сотрудников из 322, остаток отпуска завышался на
// 7 дней в опасную сторону; остаток склада давал три разных числа для одной
// позиции.
//
// Правило: выборка растущей таблицы идёт через `readAll`. Сторож
// `src/lib/qa/unbounded-select.test.ts` не даёт появиться новым выборкам без
// границы.

/** Строк за один запрос — ниже потолка PostgREST с запасом. */
export const PAGE_SIZE = 500;

type PageResult<T> = { data: T[] | null; error: { message: string } | null };

/**
 * Читает все строки, вызывая `build(from, to)` до тех пор, пока страница не
 * окажется короче `PAGE_SIZE`. `build` обязан применить `.range(from, to)` к
 * запросу — иначе цикл вернёт одну и ту же страницу и оборвётся на первой.
 *
 * Порядок внутри запроса обязателен для стабильной пагинации: без `.order()`
 * PostgREST не гарантирует, что страницы не пересекутся.
 */
export async function readAll<T>(
  build: (from: number, to: number) => PromiseLike<PageResult<T>>,
): Promise<{ data: T[]; error: { message: string } | null }> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await build(from, from + PAGE_SIZE - 1);
    if (error) return { data: rows, error };
    const page = data ?? [];
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
  }
  return { data: rows, error: null };
}
