// Настоящие документы фирм (счета Hoyer с IBAN и номерами карт, выписки, сканы)
// лежат ВНЕ папки проекта: её целиком читают агенты, сборка и поиск, а «в
// .gitignore» защищает только от коммита. Место по умолчанию — ~/KEPwise-private,
// другое — через env KEPWISE_PRIVATE_DATA. Папки нет (CI, чужая машина) — тесты
// на настоящих файлах пропускаются, а не падают.
import { readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const PRIVATE_DATA_DIR = process.env.KEPWISE_PRIVATE_DATA ?? join(homedir(), "KEPwise-private");

/** Настоящие счета Hoyer (PDF из портала). */
export const REAL_HOYER_INVOICES_DIR = join(PRIVATE_DATA_DIR, "Счета Hoyer");

/**
 * Имена PDF настоящих счетов. Папки нет (CI, чужая машина) или она закрыта для чтения
 * (песочница агента: папка намеренно лежит вне проекта, и `existsSync` её видит, а
 * `readdirSync` получает EPERM) — пустой список: тесты на настоящих файлах пропускаются,
 * а не падают при сборе. 25.11.2026 так падали оба файла, и полный прогон в песочнице
 * был красным без единой ошибки в разборе.
 *
 * Закрытая папка — не то же, что «проверять нечего»: настоящие счета при этом НЕ проверены.
 * Поэтому пропуск говорит о себе строкой в выводе тестов, а не молчит.
 */
export function realHoyerInvoiceFiles(): string[] {
  try {
    return readdirSync(REAL_HOYER_INVOICES_DIR).filter((f) => f.toLowerCase().endsWith(".pdf"));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT") {
      console.warn(`[hoyer] настоящие счета НЕ проверены: папка ${REAL_HOYER_INVOICES_DIR} недоступна (${code ?? "ошибка чтения"})`);
    }
    return [];
  }
}
