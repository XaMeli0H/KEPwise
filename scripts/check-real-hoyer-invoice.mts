// scripts/check-real-hoyer-invoice.mts — прогнать НАСТОЯЩИЙ счёт Hoyer через разбор
// и шлагбаум проверок, не записывая ничего в базу.
//
// Запуск (обязательно через tsx, не голым node — модули разбора импортируют друг
// друга без расширений, и node такие пути не разрешает):
//
//   npx tsx scripts/check-real-hoyer-invoice.mts ~/KEPwise-private/"Счета Hoyer/D926382_2026-09-15.pdf"
//
// Зачем скрипт вообще есть. Тестовая опора
// (`src/lib/fuel-audit/providers/__fixtures__/hoyer-invoice.pdf`) — СИНТЕТИЧЕСКИЙ
// счёт: он собран нами по той же раскладке, поэтому доказывает только то, что код
// читает собственную выдумку. Истина — настоящий счёт от Hoyer. Он в git не идёт
// (IBAN, номера НДС, номера карт) и лежит вне папки проекта, в
// «~/KEPwise-private/Счета Hoyer/». Поэтому проверка на правде — ручной прогон этим
// скриптом, а не тест в CI.
//
// Что печатает: номер счёта, число страниц, блоков карт и строк, три итога
// (нетто, НДС, брутто) и вердикт — «все пять уровней сошлись» либо список
// расхождений с уровнем, местом, ожидаемым и полученным значением.
import { readFile } from "node:fs/promises";
import { buildInvoiceDoc, CreditNoteError, InvoiceLayoutError } from "../src/lib/fuel-audit/providers/hoyer-invoice-doc";
import { readInvoiceTextPages, NoTextLayerError } from "../src/lib/fuel-audit/providers/hoyer-invoice-text";
import { verifyInvoiceDoc } from "../src/lib/fuel-audit/providers/hoyer-invoice-verify";
import { fmtDe } from "../src/lib/fuel-audit/money";

const path = process.argv[2];
if (!path) {
  console.error('Укажи путь к счёту: npx tsx scripts/check-real-hoyer-invoice.mts ~/KEPwise-private/"Счета Hoyer/D926382_2026-09-15.pdf"');
  process.exit(2);
}

const buffer = await readFile(path).catch((e: NodeJS.ErrnoException) => {
  console.error(`Файл не прочитан: ${path} (${e.code ?? e.message})`);
  process.exit(2);
});

let doc;
try {
  doc = buildInvoiceDoc(await readInvoiceTextPages(buffer));
} catch (e) {
  if (e instanceof NoTextLayerError) {
    console.error("В PDF нет текстового слоя — это скан. Разбирать нечего.");
    process.exit(1);
  }
  if (e instanceof CreditNoteError) {
    console.error(`Это корректирующий документ (${e.kindRaw}) — Storno и Gutschrift не читаем.`);
    process.exit(1);
  }
  if (e instanceof InvoiceLayoutError) {
    console.error("Незнакомая раскладка таблицы.");
    console.error(`  ожидалось: ${e.expected.join(" · ")}`);
    console.error(`  получено:  ${e.got.join(" · ")}`);
    process.exit(1);
  }
  throw e;
}

const rows = doc.blocks.reduce((n, b) => n + b.rows.length, 0);
const money = (v: bigint | null) => (v === null ? "—" : fmtDe(v));

console.log(`Счёт: ${doc.invoiceNo} от ${doc.invoiceDate}`);
console.log(`Страниц: ${doc.pages} · блоков карт: ${doc.blocks.length} · строк заправок: ${rows}`);
console.log(`Период по документу: ${doc.docPeriodFrom} – ${doc.docPeriodTo}`);
console.log(`Нетто: ${money(doc.totals.net)} · НДС: ${money(doc.totals.vat)} · Брутто: ${money(doc.totals.gross)}`);

const issues = verifyInvoiceDoc(doc);
if (!issues.length) {
  console.log("Все пять уровней проверки сошлись.");
  process.exit(0);
}

// Отказ дают только отклоняющие; оговорки счёт грузят, человек видит их в предпросмотре.
const blocking = issues.filter((i) => i.blocking);
const line = (i: (typeof issues)[number]) =>
  `  уровень ${i.level} · ${i.code} · ${i.where} — ожидалось ${i.expected}, получено ${i.got}`;
if (blocking.length) {
  console.log(`ОТКАЗ — отклоняющих расхождений: ${blocking.length}`);
  for (const i of blocking) console.log(line(i));
}
const notes = issues.filter((i) => !i.blocking);
if (notes.length) {
  console.log(`${blocking.length ? "Ещё оговорок" : "Счёт грузится, оговорок"}: ${notes.length}`);
  for (const i of notes) console.log(line(i));
}
process.exit(blocking.length ? 1 : 0);
