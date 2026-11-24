// Настоящие документы фирм (счета Hoyer с IBAN и номерами карт, выписки, сканы)
// лежат ВНЕ папки проекта: её целиком читают агенты, сборка и поиск, а «в
// .gitignore» защищает только от коммита. Место по умолчанию — ~/KEPwise-private,
// другое — через env KEPWISE_PRIVATE_DATA. Папки нет (CI, чужая машина) — тесты
// на настоящих файлах пропускаются, а не падают.
import { homedir } from "node:os";
import { join } from "node:path";

export const PRIVATE_DATA_DIR = process.env.KEPWISE_PRIVATE_DATA ?? join(homedir(), "KEPwise-private");

/** Настоящие счета Hoyer (PDF из портала). */
export const REAL_HOYER_INVOICES_DIR = join(PRIVATE_DATA_DIR, "Счета Hoyer");
