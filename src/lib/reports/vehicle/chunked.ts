// Чтение дочерних строк по списку id родителей — порциями.
// Список id едет в адресе запроса (~37 символов на uuid), а шлюз отвечает 414 примерно
// от 200 id (см. loadClearable в api/import/analyze). Машина, которую делят FLEX-водители,
// набирает 200+ актов передачи за год-два — на такой день досье перестало бы собираться
// (17.11.2026 нашёл ревьюер по коду). Поэтому — не больше IDS_PER_QUERY id за запрос.

/** Id в одном запросе: 100 × ~37 символов — с большим запасом под потолком адреса. */
export const IDS_PER_QUERY = 100;

type Rows = { data: unknown[] | null; error: { message: string } | null };

export function chunkIds<T>(ids: readonly T[], size = IDS_PER_QUERY): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size));
  return out;
}

/**
 * Один постраничный запрос на порцию id; строки склеены в порядке порций. Порядок ВНУТРИ
 * родителя сохраняется (все его строки в одной порции, сортировка запроса работает),
 * порядок МЕЖДУ родителями не гарантируется — потребители досье группируют по родителю.
 * Ошибка любой порции — ошибка всего чтения (первая по порядку): частичное досье
 * выглядело бы целым, а `must` в сборщике превращает её в исключение.
 * Пустой список — ни одного запроса.
 */
export async function pageByIds<T = unknown>(
  ids: readonly string[],
  read: (part: string[]) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<Rows> {
  const results = await Promise.all(chunkIds(ids).map((part) => read(part)));
  const failed = results.find((r) => r.error);
  if (failed) return { data: null, error: failed.error };
  return { data: results.flatMap((r) => r.data ?? []), error: null };
}
