// src/lib/export/file-name.ts — имена выгружаемых файлов с названием фирмы.
//
// Один офис нередко ведёт две фирмы сразу. Четыре файла «fuel-report.xlsx» в
// папке загрузок различить нечем, и данные одной компании уезжают в другую —
// это не гипотеза, а обычный вторник в бухгалтерии.
//
// Нелатиница из имени выбрасывается: файл ходит по почте, а часть почтовых
// клиентов и старых Windows-машин такие имена коверкает. Осталось пусто —
// возвращаем прежнее имя: безымянный файл лучше пустого.

/** Название фирмы → кусок имени файла. Пустая строка, если ничего не осталось. */
export function companySlug(orgName: string): string {
  return orgName
    .toLowerCase()
    // Умляуты разворачиваем, а не выкидываем: «Müller» должен остаться
    // узнаваемым «mueller», а не превратиться в «m-ller».
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
}

/**
 * Имя файла: фирма первой, дальше — что это за файл.
 *
 * `parts` могут быть пустыми — их отсеиваем, чтобы не появлялось «--».
 */
export function companyFileName(
  orgName: string,
  ...parts: (string | undefined | null)[]
): string {
  const slug = companySlug(orgName);
  return [slug || "kepwise", ...parts.filter(Boolean)].join("-") + ".xlsx";
}
