// Ключи поиска сотрудника по имени из файла. Чистая логика.
//
// В файлах имя пишут как угодно: «Agnieszka Nowak», «Nowak Agnieszka»,
// «NOWAK, Agnieszka». До 14.09 совпадение искалось только по «Имя Фамилия»,
// и половина строк отпускного файла уходила в «сотрудник не найден».
// Регистр, пробелы и запятые не значат ничего; порядок слов — тоже.
import { normRef } from "@/lib/import/duplicates";

/** Все ключи, под которыми это имя может встретиться: как есть и в обратном порядке слов. */
export function nameRefKeys(name: string | null | undefined): string[] {
  const clean = (name ?? "").replace(/,/g, " ").trim();
  if (!clean) return [];
  const words = clean.split(/\s+/);
  const keys = new Set<string>([normRef(clean)]);
  if (words.length > 1) {
    keys.add(normRef(words.slice().reverse().join(" ")));
    // «Фамилия Имя Отчество» ↔ «Имя Отчество Фамилия»: последнее слово вперёд и первое назад.
    keys.add(normRef([words[words.length - 1], ...words.slice(0, -1)].join(" ")));
    keys.add(normRef([...words.slice(1), words[0]].join(" ")));
  }
  return [...keys];
}

/** Первый ключ, который есть в карте, — id сотрудника; иначе undefined. */
export function findByName<T>(map: Map<string, T>, name: string | null | undefined): T | undefined {
  for (const k of nameRefKeys(name)) {
    const hit = map.get(k);
    if (hit !== undefined) return hit;
  }
  return undefined;
}
