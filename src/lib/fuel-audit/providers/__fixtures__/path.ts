import { join } from "node:path";
/** Путь к опоре: тесты читают файл, а не собирают его — Chrome в CI нет. */
export const INVOICE_FIXTURE = join(process.cwd(), "src/lib/fuel-audit/providers/__fixtures__/hoyer-invoice.pdf");
