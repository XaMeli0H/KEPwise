import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { REAL_HOYER_INVOICES_DIR } from "./__fixtures__/private-dir";
import { parseHoyerInvoicePdf } from "./hoyer-invoice";

/**
 * Настоящие счета Hoyer — все, что лежат в «~/KEPwise-private/Счета Hoyer/» (вне
 * папки проекта, см. __fixtures__/private-dir.ts: в счетах IBAN, номера НДС и
 * номера карт, в репозиторий и в папку проекта они не идут).
 *
 * Зачем отдельно от опоры: опора синтетическая и покрывает то, чего нет в одном
 * счёте, — но она же и написана нами, то есть подтверждает только, что разбор
 * понимает САМ СЕБЯ. Настоящие файлы приходят из разных выгрузок портала, и
 * ровно на них 23.09 выяснилось, что точное сравнение подписей отказывает всему
 * документу (неразрывный пробел, другой дефис, «MwSt.» вместо «Mwst»).
 *
 * Правило простое: положил в папку новый счёт — он проверяется здесь же. Файлов
 * нет (CI, чужая машина) — тест пропускается, а не падает.
 */
const DIR = REAL_HOYER_INVOICES_DIR;
const files = existsSync(DIR) ? readdirSync(DIR).filter((f) => f.toLowerCase().endsWith(".pdf")) : [];

describe.skipIf(files.length === 0)("настоящие счета Hoyer", () => {
  for (const name of files) {
    it(`${name} разбирается и проходит шлагбаум`, async () => {
      const parsed = await parseHoyerInvoicePdf(readFileSync(join(DIR, name)));
      // Номер и период — то, по чему счёт узнаёт человек.
      expect(parsed.invoiceNo, "номер счёта").toBeTruthy();
      expect(parsed.docPeriodFrom, "начало периода").toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(parsed.docPeriodTo, "конец периода").toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(parsed.rows.length, "строк заправок").toBeGreaterThan(0);
      // Суммы счёта печатаются строкой («1.234,56»): шлагбаум уже сошёлся, иначе
      // разбор бы сюда не дошёл — здесь лишь убеждаемся, что итог не пустой.
      expect(Number(parsed.totals.gross), "итог брутто").toBeGreaterThan(0);
      // Второе значение карты (07.10) — это не номер: регулярка, схватившая номер дважды,
      // привязала бы строку саму к себе и спрятала ошибку.
      for (const r of parsed.rows) expect(r.cardLabel, `строка ${r.row}`).not.toBe(r.cardNumber);
    }, 30_000);
  }
});
