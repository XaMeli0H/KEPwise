# Импорт счёта Hoyer (PDF) — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** счёт Hoyer в PDF становится первичным источником заправок: читается по
текстовому слою, доказывается пятью уровнями контрольных сумм и принимается
только целиком.

**Architecture:** три чистых слоя (текст с координатами → структура документа →
шлагбаум проверок) под тонким адаптером провайдера; запись через существующий
путь импорта, но счёт НЕ перевешивает строки выписки, а дописывает им денежные
колонки write-once; сверка периода после счёта считает по документу.

**Tech Stack:** Next.js 16, TypeScript, Supabase, `pdfjs-dist` (legacy-сборка,
новая прямая зависимость), Vitest, целочисленная арифметика на BigInt.

**Spec:** `docs/superpowers/specs/2026-09-21-hoyer-invoice-import-design.md`

## Global Constraints

- Деньги строки берём КАК НАПЕЧАТАНО; пересчёт — только проверка правдоподобия
  с допуском **один цент на строку**. Уровни 2–5 сходятся ТОЧНО (итог нетто —
  допуск 2 цента, итог брутто — ноль).
- НДС берётся из колонки СТРОКИ, не зашивается константой.
- Вся денежная арифметика — целочисленная (BigInt, масштаб 10^6). `Math.round`
  и плавающая точка в расчётах денег запрещены.
- Любое расхождение отклоняет **файл целиком**: ни одной строки в базу.
- Счёт НИКОГДА не меняет `statement_id` существующей строки.
- Денежные колонки счёта (`doc_*`) — **write-once**: NULL → значение можно,
  значение → другое нельзя; обнуляет только функция отката.
- Договорные цены (`fuel_prices`) из счёта НЕ создаются.
- Календарные половины месяца остаются осью модуля; даты документа живут на
  `fuel_statements`.
- Станция из счёта — отдельная запись реестра, имя как напечатано;
  `splitStation` к именам счёта не применяется.
- Storno / Gutschrift распознаются по имени документа и отклоняются.
- Настоящий счёт (`Счета Hoyer/`) в git не идёт; тесты работают на
  синтетическом счёте.
- Новые ключи словаря — только через `npm run i18n:add` (6 локалей).
- `readAll` для любой выборки растущей таблицы; `.select("id")` на записи.
- Миграция применяется в облако владельцем; зависимый код не пушится раньше.
- **Агенты не запускают git** (правило проекта). Шаги «Commit» в задачах
  выполняет контроллер сессии, исполнитель только пишет код и гоняет тесты.

## Review Focus

1. **PDF без текстового слоя (скан).** Человек грузит фотографию счёта — должен
   получить внятный отказ «нет текстового слоя», а не падение или пустой разбор.
   Тест — задача 3.
2. **Счёт со второй товарной группой и строкой сбора.** Уровень 4 обязан
   сверять литры по каждой группе, а сбор — входить в суммы документа, но не в
   заправки. Тест — задачи 4 и 5.
3. **Период счёта пересекается с уже загруженной выпиской, а знакомых строк
   ноль.** Признак расхождения времени между источниками; молчаливое задвоение
   расхода — худший исход модуля. Тест — задача 8.
4. **Откат счёта, который дополнял строки выписки.** Строки выписки обязаны
   остаться, а `doc_*` — очиститься. Тест — задача 7 (SQL) и задача 9.
5. **Сверка периода, где есть только счёт.** `pump_amount_gross` там NULL;
   экран не должен показывать минус всю сумму и обвинять документ в пропаже
   строк. Тест — задача 10.
6. **Чистка исходников через 90 дней.** Счёт — бухгалтерский документ и
   удаляться не должен; сегодня чистка берёт все выписки подряд. Тест —
   задача 12.

---

### Task 1: Точная денежная арифметика

**Files:**
- Create: `src/lib/fuel-audit/money.ts`
- Test: `src/lib/fuel-audit/money.test.ts`

**Interfaces:**
- Consumes: ничего.
- Produces: `MICRO = 1_000_000n`, `parseDe(text: string): bigint | null`,
  `fmtDe(v: bigint, dec?: number): string`, `toCents(v: bigint): bigint`,
  `mulMicro(a: bigint, b: bigint): bigint`,
  `microToDbNumber(v: bigint, dec: 2 | 4): string`.

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/fuel-audit/money.test.ts
import { describe, expect, it } from "vitest";
import { MICRO, fmtDe, microToDbNumber, mulMicro, parseDe, toCents } from "./money";

describe("parseDe", () => {
  it("немецкая запись: запятая — дробь, точка — разряды", () => {
    expect(parseDe("48,05")).toBe(48_050_000n);
    expect(parseDe("1,9134")).toBe(1_913_400n);
    expect(parseDe("11.119,84")).toBe(11_119_840_000n);
    expect(parseDe("1.102,6")).toBe(1_102_600_000n);
    expect(parseDe("5.800,76")).toBe(5_800_760_000n);
  });

  it("целое без дроби и с разрядами", () => {
    expect(parseDe("19")).toBe(19_000_000n);
    expect(parseDe("1.234")).toBe(1_234_000_000n);
  });

  it("мусор — null, а не ноль: ноль в деньгах читается как «бесплатно»", () => {
    expect(parseDe("")).toBeNull();
    expect(parseDe("Liter")).toBeNull();
    expect(parseDe("1,2,3")).toBeNull();
    expect(parseDe("48.05.2026")).toBeNull();
  });
});

describe("toCents", () => {
  it("округляет к ближайшему центу, половину — вверх", () => {
    expect(toCents(112_494_976n)).toBe(112_490_000n);
    expect(toCents(112_495_000n)).toBe(112_500_000n);
    expect(toCents(91_938_870n)).toBe(91_940_000n);
  });
});

describe("mulMicro", () => {
  it("произведение двух величин остаётся в том же масштабе", () => {
    // 48,05 л × 1,9134 = 91,938870
    expect(mulMicro(48_050_000n, 1_913_400n)).toBe(91_938_870n);
  });

  it("цепочка литры × цена × 1,19 даёт брутто счёта", () => {
    const net = mulMicro(48_050_000n, 1_913_400n);
    expect(toCents(mulMicro(net, MICRO + 190_000n))).toBe(109_410_000n);
  });
});

describe("fmtDe", () => {
  it("печатает по-немецки, с запятой", () => {
    expect(fmtDe(11_119_840_000n)).toBe("11119,84");
    expect(fmtDe(1_913_400n, 4)).toBe("1,9134");
  });
});

describe("microToDbNumber", () => {
  it("строкой, чтобы numeric в Postgres не прошёл через double", () => {
    expect(microToDbNumber(112_500_000n, 2)).toBe("112.50");
    expect(microToDbNumber(1_913_400n, 4)).toBe("1.9134");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/lib/fuel-audit/money.test.ts`
Expected: FAIL — «Failed to resolve import "./money"».

- [ ] **Step 3: Write minimal implementation**

```ts
// src/lib/fuel-audit/money.ts — точные деньги счёта: целые числа, не double.
//
// Счёт сводят в ноль до цента, поэтому плавающей точки здесь нет вовсе.
// Все величины хранятся как целое в масштабе 10^6 («микро»): литры с двумя
// знаками, цена с четырьмя и суммы с двумя укладываются без потерь, а
// произведение литров на цену (6 знаков) считается точно.
export const MICRO = 1_000_000n;

/**
 * Немецкая запись числа → микро. Запятая — дробь, точка — разряды: «11.119,84»
 * это 11 119,84, а не 11,119. Мусор возвращает null, а НЕ ноль: ноль в деньгах
 * читается как «бесплатно» и молча попадает в сумму столбца.
 */
export function parseDe(text: string): bigint | null {
  const t = text.trim().replace(/\s/g, "");
  if (!t) return null;
  const m = /^(\d{1,3}(?:\.\d{3})*|\d+)(?:,(\d{1,6}))?$/.exec(t);
  if (!m) return null;
  const whole = m[1].replace(/\./g, "");
  const frac = (m[2] ?? "").padEnd(6, "0");
  return BigInt(whole) * MICRO + BigInt(frac);
}

/** Округление до центов, половина вверх (kaufmännisch). */
export function toCents(v: bigint): bigint {
  const step = 10_000n;
  return ((v + step / 2n) / step) * step;
}

/** Произведение двух величин масштаба 10^6 остаётся в том же масштабе. */
export function mulMicro(a: bigint, b: bigint): bigint {
  return (a * b) / MICRO;
}

/** Печать по-немецки: для текста отказа и отладки, не для экрана. */
export function fmtDe(v: bigint, dec = 2): string {
  const div = 10n ** BigInt(6 - dec);
  const r = (v + div / 2n) / div;
  const s = r.toString().padStart(dec + 1, "0");
  return `${s.slice(0, -dec)},${s.slice(-dec)}`;
}

/**
 * Значение для колонки `numeric` — СТРОКОЙ. Через число оно прошло бы double,
 * и цена 1,9134 могла бы записаться как 1.9133999999.
 */
export function microToDbNumber(v: bigint, dec: 2 | 4): string {
  const div = 10n ** BigInt(6 - dec);
  const r = (v + div / 2n) / div;
  const s = r.toString().padStart(dec + 1, "0");
  return `${s.slice(0, -dec)}.${s.slice(-dec)}`;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/lib/fuel-audit/money.test.ts`
Expected: PASS (все блоки).

- [ ] **Step 5: Commit**

```bash
git add src/lib/fuel-audit/money.ts src/lib/fuel-audit/money.test.ts
git commit -m "feat(fuel): точная денежная арифметика счёта на целых числах"
```

---

### Task 2: Синтетический счёт как тестовая опора

**Files:**
- Create: `scripts/make-hoyer-invoice-fixture.mjs`
- Create: `src/lib/fuel-audit/providers/__fixtures__/hoyer-invoice.pdf` (собранный файл, в git идёт)
- Create: `src/lib/fuel-audit/providers/__fixtures__/README.md`
- Create: `src/lib/fuel-audit/providers/__fixtures__/path.ts`
- Test: `src/lib/fuel-audit/providers/fixture.test.ts`

**Interfaces:**
- Consumes: ничего.
- Produces: путь к файлу опоры `src/lib/fuel-audit/providers/__fixtures__/hoyer-invoice.pdf`,
  экспорт `FIXTURE_EXPECTED` из `fixture.test.ts` не делается — ожидания
  дублируются в задачах 4 и 5 намеренно (тест читает как документацию).

**Почему синтетический, а не настоящий.** Настоящий счёт содержит IBAN, номера
НДС и номера карт, в git он не идёт (`Счета Hoyer/` в `.gitignore`). Проверено:
PDF, собранный вручную без вшитого шрифта, pdfjs читает со СКЛЕЙКОЙ соседних
ячеек («16:27Grossbeeren») — как опора он не годится. PDF от headless Chrome
воспроизводит геометрию настоящего счёта до десятых и держит каждую ячейку
отдельным элементом. Chrome нужен только для СБОРКИ опоры, файл коммитится, и
в CI Chrome не требуется.

- [ ] **Step 1: Write the generator**

```js
// scripts/make-hoyer-invoice-fixture.mjs — собрать синтетический счёт Hoyer.
//
// Запуск (только локально, macOS):
//   node scripts/make-hoyer-invoice-fixture.mjs
// Результат: src/lib/fuel-audit/providers/__fixtures__/hoyer-invoice.pdf
//
// Зачем такой путь. Настоящий счёт в репозиторий не идёт (IBAN, номера НДС).
// PDF, собранный вручную без вшитого шрифта, pdfjs читает со склейкой соседних
// ячеек — опора становится нереалистичной. Chrome вшивает шрифт, и раскладка
// совпадает с настоящим счётом до десятых. Файл коммитится, CI Chrome не нужен.
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const OUT = "src/lib/fuel-audit/providers/__fixtures__/hoyer-invoice.pdf";

// Колонки в пикселях CSS; Chrome даёт координаты PDF, совпадающие с настоящим
// счётом (45 / 70,5 / 87,7 / 178,5 / ~255,7 / 271,5 / 288 / 318 / ~389 / ~422 / ~452).
const C = { date: 60, time: 94, station: 117, product: 238, menge: 341, unit: 362,
  epnet: 384, epgross: 424, vat: 519, net: 566, gross: 603, lead: 60 };

const px = (pt) => pt; // 1:1 — Chrome печатает A4 из 794×1123 CSS-пикселей
let html = [];
const put = (left, top, text, bold = false) =>
  html.push(`<span style="left:${px(left)}px;top:${px(top)}px${bold ? ";font-weight:700" : ""}">${text}</span>`);

/** Шапка таблицы — по ней разбор калибрует колонки. */
function tableHead(top) {
  put(C.date, top, "Datum"); put(C.time, top, "Zeit"); put(C.station, top, "Tankstelle");
  put(C.product, top, "Bezeichnung"); put(C.menge - 7, top, "Menge"); put(C.epnet - 9, top, "EP-netto");
  put(C.epgross - 13, top, "EP-brutto"); put(C.vat - 1, top, "Mwst"); put(C.net - 3, top, "Netto");
  put(C.gross - 3, top, "Brutto");
}
function txRow(top, r) {
  put(C.date, top, r.date); put(C.time, top, r.time); put(C.station, top, r.station);
  put(C.product, top, r.product); put(C.menge, top, r.menge); put(C.unit, top, r.unit);
  put(C.epnet, top, r.epnet); put(C.epgross, top, r.epgross); put(C.vat, top, "19,00");
  put(C.net, top, r.net); put(C.gross, top, r.gross);
}

// ── Страница 1: две карты по дизелю ──────────────────────────────────────────
put(C.lead, 60, "Rechnung", true);
put(C.lead, 80, "Wilhelm Hoyer B.V. &amp; Co. KG");
put(430, 120, "Geschäftspartner-Nr. 925131");
put(430, 135, "Vorgangs-Nr. 900001");
put(430, 150, "Rechnungs-Nr. D900001");
put(430, 168, "Rechnungsdatum 15.09.2026");
tableHead(392);
put(C.lead, 425, "Karte: 482682");
txRow(442, { date: "03.09.26", time: "16:27", station: "Großbeeren", product: "Diesel",
  menge: "48,05", unit: "Liter", epnet: "1,9134", epgross: "2,2769", net: "91,94", gross: "109,41" });
txRow(459, { date: "08.09.26", time: "16:02", station: "Großbeeren", product: "Diesel",
  menge: "56,34", unit: "Liter", epnet: "1,9134", epgross: "2,2769", net: "107,80", gross: "128,28" });
put(C.lead, 476, "Zw.-Summe"); put(C.product, 476, "Diesel");
put(C.menge - 3, 476, "104,39"); put(C.net, 476, "199,74"); put(C.gross, 476, "237,69");
put(C.lead, 493, "Summe"); put(95, 493, "Karte: 482682"); put(C.net, 493, "199,74"); put(C.gross, 493, "237,69");

put(C.lead, 520, "Karte: 482922");
txRow(537, { date: "04.09.26", time: "17:33", station: "Wildau (AP)", product: "Diesel",
  menge: "45,80", unit: "l", epnet: "1,9184", epgross: "2,2829", net: "87,86", gross: "104,56" });
put(C.lead, 554, "Zw.-Summe"); put(C.product, 554, "Diesel");
put(C.menge - 3, 554, "45,80"); put(C.net, 554, "87,86"); put(C.gross, 554, "104,56");
put(C.lead, 571, "Summe"); put(95, 571, "Karte: 482922"); put(C.net, 571, "87,86"); put(C.gross, 571, "104,56");

const page1 = html.join("\n");
// ── Страница 2: перенос, AdBlue, строка сбора и итоги ────────────────────────
html = [];
put(C.lead, 60, "Geschäftspartner-Nr. 925131, RgNr. 900001");
tableHead(90);
put(C.lead, 112, "Übertrag"); put(C.vat - 4, 112, "54,65"); put(C.net - 6, 112, "287,60"); put(C.gross - 6, 112, "342,25");
put(C.lead, 140, "Karte: 482924");
txRow(157, { date: "09.09.26", time: "13:56", station: "Wildau (AP)", product: "AdBlue",
  menge: "9,00", unit: "l", epnet: "0,8500", epgross: "1,0115", net: "7,65", gross: "9,10" });
put(C.lead, 174, "Zw.-Summe"); put(C.product, 174, "AdBlue");
put(C.menge - 3, 174, "9,00"); put(C.net, 174, "7,65"); put(C.gross, 174, "9,10");
// Строка сбора: без литров и без цены за единицу — не заправка.
put(C.date, 191, "15.09.26"); put(C.station, 191, "Servicegebühr"); put(C.product, 191, "Kartengebühr");
put(C.vat, 191, "19,00"); put(C.net, 191, "2,00"); put(C.gross, 191, "2,38");
put(C.lead, 208, "Summe"); put(95, 208, "Karte: 482924"); put(C.net, 208, "9,65"); put(C.gross, 208, "11,48");

put(C.lead, 250, "Warenwert (netto)"); put(650, 250, "297,25"); put(700, 250, "EUR");
put(C.lead, 267, "Umsatzsteuer (1) 19,00% auf 297,25"); put(240, 267, "€ netto"); put(655, 267, "56,48"); put(700, 267, "EUR");
put(C.lead, 284, "Rechnungsbetrag:"); put(650, 284, "353,73"); put(700, 284, "EUR");
put(C.lead, 300, "(Rechnungsdifferenzen sind auf Grund von kaufmännischer Rundung möglich)");
put(C.lead, 330, "Warengruppensummen", true);
put(C.lead, 345, "Warengruppe"); put(340, 345, "Menge"); put(500, 345, "Netto"); put(630, 345, "Brutto");
put(C.lead, 360, "3"); put(95, 360, "DIESEL"); put(336, 360, "150,19"); put(482, 360, "Liter");
put(487, 360, "287,60"); put(520, 360, "EUR"); put(617, 360, "342,25"); put(650, 360, "EUR");
put(C.lead, 375, "4"); put(95, 375, "ADBLUE"); put(345, 375, "9,00"); put(482, 375, "Liter");
put(494, 375, "7,65"); put(520, 375, "EUR"); put(628, 375, "9,10"); put(650, 375, "EUR");
const page2 = html.join("\n");

const doc = `<!doctype html><meta charset="utf-8"><style>
  @page { size: A4; margin: 0 }
  body { margin: 0; font-family: Helvetica, Arial, sans-serif; font-size: 7pt }
  .page { position: relative; width: 794px; height: 1123px; page-break-after: always }
  span { position: absolute; white-space: nowrap }
</style><body>
<div class="page">${page1}</div><div class="page">${page2}</div></body>`;

const dir = mkdtempSync(join(tmpdir(), "hoyer-fixture-"));
const htmlPath = join(dir, "invoice.html");
const pdfPath = join(dir, "invoice.pdf");
writeFileSync(htmlPath, doc, "utf8");
execFileSync(CHROME, ["--headless=new", "--disable-gpu", "--no-pdf-header-footer",
  `--print-to-pdf=${pdfPath}`, htmlPath], { stdio: "ignore" });
copyFileSync(pdfPath, OUT);
console.log("Собрано:", OUT);
```

- [ ] **Step 2: Run the generator**

Run: `mkdir -p src/lib/fuel-audit/providers/__fixtures__ && node scripts/make-hoyer-invoice-fixture.mjs`
Expected: печатает «Собрано: …/hoyer-invoice.pdf», файл существует.

- [ ] **Step 3: Write the README next to the fixture**

```markdown
# Опора для разбора счёта Hoyer

`hoyer-invoice.pdf` — СИНТЕТИЧЕСКИЙ счёт, собранный
`scripts/make-hoyer-invoice-fixture.mjs`. Настоящий счёт в репозиторий не идёт:
в нём IBAN, номера НДС и номера карт (`Счета Hoyer/` в `.gitignore`).

Состав опоры подобран так, чтобы покрыть то, чего нет в одном счёте:
две карты, два продукта (Diesel и AdBlue), обе записи единицы («Liter» и «l»),
строка сбора без литров, перенос `Übertrag` на второй странице, итоги и
многострочные `Warengruppensummen`.

Пересобрать после правки генератора: `node scripts/make-hoyer-invoice-fixture.mjs`.
Нужен Chrome (только локально) — он вшивает шрифт, и pdfjs не склеивает соседние
ячейки строки. Собранный вручную PDF без шрифта склеивает, и опора врёт.
```

- [ ] **Step 4: Write the fixture smoke test**

```ts
// src/lib/fuel-audit/providers/fixture.test.ts
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { INVOICE_FIXTURE } from "./__fixtures__/path";

describe("опора счёта", () => {
  it("файл лежит в репозитории и не пустой", () => {
    const buf = readFileSync(INVOICE_FIXTURE);
    expect(buf.length).toBeGreaterThan(5_000);
    expect(buf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
  });
});
```

```ts
// src/lib/fuel-audit/providers/__fixtures__/path.ts
import { join } from "node:path";
/** Путь к опоре: тесты читают файл, а не собирают его — Chrome в CI нет. */
export const INVOICE_FIXTURE = join(process.cwd(), "src/lib/fuel-audit/providers/__fixtures__/hoyer-invoice.pdf");
```

- [ ] **Step 5: Run the test**

Run: `npx vitest run src/lib/fuel-audit/providers/fixture.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add scripts/make-hoyer-invoice-fixture.mjs src/lib/fuel-audit/providers/__fixtures__ src/lib/fuel-audit/providers/fixture.test.ts
git commit -m "test(fuel): синтетический счёт Hoyer как опора для разбора"
```

---

### Task 3: Текстовый слой PDF → строки с координатами

**Files:**
- Create: `src/lib/fuel-audit/providers/hoyer-invoice-text.ts`
- Test: `src/lib/fuel-audit/providers/hoyer-invoice-text.test.ts`
- Modify: `package.json` (зависимость `pdfjs-dist`)
- Modify: `next.config.ts` (`serverExternalPackages`)

**Interfaces:**
- Consumes: `INVOICE_FIXTURE` из задачи 2.
- Produces: `type TextCell = { x: number; s: string }`,
  `type TextRow = { y: number; cells: TextCell[] }`,
  `type TextPage = { page: number; rows: TextRow[] }`,
  `class NoTextLayerError extends Error`,
  `readInvoiceTextPages(buffer: Buffer): Promise<TextPage[]>`.

- [ ] **Step 1: Add the dependency**

Run: `npm i pdfjs-dist@4.10.38`
Expected: установлено без уязвимостей; версия ЗАКРЕПЛЕНА точно (без `^`) —
раскладка текстовых элементов зависит от версии, и её нельзя менять молча.
Затем в `package.json` заменить `"pdfjs-dist": "^4.10.38"` на `"pdfjs-dist": "4.10.38"`.

- [ ] **Step 2: Write the failing test**

```ts
// src/lib/fuel-audit/providers/hoyer-invoice-text.test.ts
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { INVOICE_FIXTURE } from "./__fixtures__/path";
import { NoTextLayerError, readInvoiceTextPages } from "./hoyer-invoice-text";

describe("readInvoiceTextPages", () => {
  it("две страницы опоры, строки сверху вниз, ячейки слева направо", async () => {
    const pages = await readInvoiceTextPages(readFileSync(INVOICE_FIXTURE));
    expect(pages).toHaveLength(2);
    const ys = pages[0].rows.map((r) => r.y);
    expect([...ys].sort((a, b) => b - a)).toEqual(ys);
    for (const row of pages[0].rows) {
      const xs = row.cells.map((c) => c.x);
      expect([...xs].sort((a, b) => a - b)).toEqual(xs);
    }
  });

  it("ячейки строки заправки НЕ склеены — каждая своим элементом", async () => {
    const pages = await readInvoiceTextPages(readFileSync(INVOICE_FIXTURE));
    const row = pages[0].rows.find((r) => r.cells[0]?.s === "03.09.26");
    expect(row).toBeDefined();
    expect(row!.cells.map((c) => c.s)).toEqual([
      "03.09.26", "16:27", "Großbeeren", "Diesel", "48,05", "Liter",
      "1,9134", "2,2769", "19,00", "91,94", "109,41",
    ]);
  });

  it("шапка таблицы на месте — по ней калибруются колонки", async () => {
    const pages = await readInvoiceTextPages(readFileSync(INVOICE_FIXTURE));
    const head = pages[0].rows.find((r) => r.cells[0]?.s === "Datum");
    expect(head!.cells.map((c) => c.s)).toEqual([
      "Datum", "Zeit", "Tankstelle", "Bezeichnung", "Menge", "EP-netto",
      "EP-brutto", "Mwst", "Netto", "Brutto",
    ]);
  });

  it("PDF без текстового слоя — NoTextLayerError, а не пустой разбор", async () => {
    // Минимальный PDF из одной пустой страницы: текста нет вовсе.
    const empty = Buffer.from(
      "%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n" +
      "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n" +
      "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>\nendobj\n" +
      "trailer\n<< /Size 4 /Root 1 0 R >>\n%%EOF\n", "latin1");
    await expect(readInvoiceTextPages(empty)).rejects.toBeInstanceOf(NoTextLayerError);
  });

  it("не PDF вовсе — тоже NoTextLayerError, без падения", async () => {
    await expect(readInvoiceTextPages(Buffer.from("это не pdf"))).rejects.toBeInstanceOf(NoTextLayerError);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run src/lib/fuel-audit/providers/hoyer-invoice-text.test.ts`
Expected: FAIL — «Failed to resolve import "./hoyer-invoice-text"».

- [ ] **Step 4: Write the implementation**

```ts
// src/lib/fuel-audit/providers/hoyer-invoice-text.ts — текстовый слой счёта.
//
// Единственное место, где мы имеем дело с PDF. Наружу отдаём строки,
// сгруппированные по вертикальной координате, и ячейки, упорядоченные по
// горизонтальной: дальше работает чистая логика без всякого знания о PDF.
//
// Версия pdfjs закреплена ТОЧНО: сегментация текстовых элементов от неё
// зависит, а на ней стоит разбор колонок.
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

export type TextCell = { x: number; s: string };
export type TextRow = { y: number; cells: TextCell[] };
export type TextPage = { page: number; rows: TextRow[] };

/** Скан, фотография, битый файл — читать нечего. Отказ, а не догадка. */
export class NoTextLayerError extends Error {
  constructor() {
    super("no_text_layer");
    this.name = "NoTextLayerError";
  }
}

/** Координаты у чисел плавают на десятые — округляем, иначе строка распадётся. */
const roundY = (v: number) => Math.round(v * 2) / 2;
const roundX = (v: number) => Math.round(v * 10) / 10;

export async function readInvoiceTextPages(buffer: Buffer): Promise<TextPage[]> {
  let doc;
  try {
    doc = await getDocument({
      data: new Uint8Array(buffer),
      // Никакого eval и никаких сетевых запросов за шрифтами: файл приходит
      // извне, и разбор не должен исполнять то, что в нём лежит.
      isEvalSupported: false,
      useSystemFonts: false,
    }).promise;
  } catch {
    throw new NoTextLayerError();
  }

  const pages: TextPage[] = [];
  let cellsSeen = 0;
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const byY = new Map<number, TextCell[]>();
    for (const item of content.items as { str?: string; transform?: number[] }[]) {
      const s = item.str?.trim();
      if (!s || !item.transform) continue;
      const y = roundY(item.transform[5]);
      const list = byY.get(y) ?? [];
      list.push({ x: roundX(item.transform[4]), s });
      byY.set(y, list);
      cellsSeen++;
    }
    const rows = [...byY.entries()]
      .sort((a, b) => b[0] - a[0])
      .map(([y, cells]) => ({ y, cells: cells.sort((a, b) => a.x - b.x) }));
    pages.push({ page: p, rows });
  }
  if (cellsSeen === 0) throw new NoTextLayerError();
  return pages;
}
```

- [ ] **Step 5: Declare pdfjs as a server-external package**

В `next.config.ts` добавить (рядом с `outputFileTracingIncludes`):

```ts
  // pdfjs грузится только на сервере и не должен проходить через бандлер:
  // legacy-сборка обращается к node:fs и к своим воркерам.
  serverExternalPackages: ["pdfjs-dist"],
```

- [ ] **Step 6: Run test to verify it passes**

Run: `npx vitest run src/lib/fuel-audit/providers/hoyer-invoice-text.test.ts && npx tsc --noEmit`
Expected: PASS и типы чисто.

- [ ] **Step 7: Commit**

```bash
git add package.json package-lock.json next.config.ts src/lib/fuel-audit/providers/hoyer-invoice-text.ts src/lib/fuel-audit/providers/hoyer-invoice-text.test.ts
git commit -m "feat(fuel): чтение текстового слоя счёта с координатами"
```

---

### Task 4: Строки текста → структура документа

**Files:**
- Create: `src/lib/fuel-audit/providers/hoyer-invoice-doc.ts`
- Test: `src/lib/fuel-audit/providers/hoyer-invoice-doc.test.ts`

**Interfaces:**
- Consumes: `TextPage` из задачи 3; `parseDe` из задачи 1.
- Produces:
  `type InvoiceRow = { page: number; card: string; date: string; time: string; stationRaw: string; productRaw: string; unitRaw: string; liters: bigint; netPrice: bigint; grossPrice: bigint | null; vatRate: bigint; net: bigint; gross: bigint }`,
  `type InvoiceFee = { page: number; card: string; labelRaw: string; net: bigint; gross: bigint; vatRate: bigint }`,
  `type InvoiceBlock = { page: number; card: string; rows: InvoiceRow[]; fees: InvoiceFee[]; subtotals: { productRaw: string; liters: bigint; net: bigint; gross: bigint }[]; cardTotal: { net: bigint; gross: bigint } | null }`,
  `type InvoiceCarry = { page: number; net: bigint; gross: bigint }`,
  `type InvoiceGroup = { code: string; nameRaw: string; liters: bigint; net: bigint; gross: bigint }`,
  `type InvoiceDoc = { invoiceNo: string; partnerNo: string; invoiceDate: string; docPeriodFrom: string; docPeriodTo: string; blocks: InvoiceBlock[]; carries: InvoiceCarry[]; groups: InvoiceGroup[]; totals: { net: bigint | null; vat: bigint | null; gross: bigint | null }; pages: number }`,
  `class InvoiceLayoutError extends Error` (несовпадение шапки),
  `class CreditNoteError extends Error` (Storno/Gutschrift),
  `buildInvoiceDoc(pages: TextPage[]): InvoiceDoc`.

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/fuel-audit/providers/hoyer-invoice-doc.test.ts
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { INVOICE_FIXTURE } from "./__fixtures__/path";
import { readInvoiceTextPages, type TextPage } from "./hoyer-invoice-text";
import { CreditNoteError, InvoiceLayoutError, buildInvoiceDoc } from "./hoyer-invoice-doc";

const doc = async () => buildInvoiceDoc(await readInvoiceTextPages(readFileSync(INVOICE_FIXTURE)));

describe("buildInvoiceDoc", () => {
  it("шапка документа: номер, партнёр, дата", async () => {
    const d = await doc();
    expect(d.invoiceNo).toBe("D900001");
    expect(d.partnerNo).toBe("925131");
    expect(d.invoiceDate).toBe("2026-09-15");
    expect(d.pages).toBe(2);
  });

  it("блоки карт со своими строками и подытогами", async () => {
    const d = await doc();
    expect(d.blocks.map((b) => b.card)).toEqual(["482682", "482922", "482924"]);
    expect(d.blocks[0].rows).toHaveLength(2);
    expect(d.blocks[0].subtotals).toEqual([
      { productRaw: "Diesel", liters: 104_390_000n, net: 199_740_000n, gross: 237_690_000n },
    ]);
    expect(d.blocks[0].cardTotal).toEqual({ net: 199_740_000n, gross: 237_690_000n });
  });

  it("строка заправки разобрана по колонкам, включая обе записи единицы", async () => {
    const d = await doc();
    const first = d.blocks[0].rows[0];
    expect(first).toMatchObject({
      date: "2026-09-03", time: "16:27", stationRaw: "Großbeeren", productRaw: "Diesel",
      unitRaw: "Liter", liters: 48_050_000n, netPrice: 1_913_400n, vatRate: 19_000_000n,
      net: 91_940_000n, gross: 109_410_000n,
    });
    expect(d.blocks[1].rows[0].unitRaw).toBe("l");
  });

  it("строка сбора не заправка: без литров, в fees, а не в rows", async () => {
    const d = await doc();
    const block = d.blocks.find((b) => b.card === "482924")!;
    expect(block.rows).toHaveLength(1);
    expect(block.fees).toHaveLength(1);
    expect(block.fees[0]).toMatchObject({ net: 2_000_000n, gross: 2_380_000n });
  });

  it("перенос страницы и итоги документа", async () => {
    const d = await doc();
    expect(d.carries).toEqual([{ page: 2, net: 287_600_000n, gross: 342_250_000n }]);
    expect(d.totals).toEqual({ net: 297_250_000n, vat: 56_480_000n, gross: 353_730_000n });
  });

  it("товарные группы — все строки Warengruppensummen", async () => {
    const d = await doc();
    expect(d.groups).toEqual([
      { code: "3", nameRaw: "DIESEL", liters: 150_190_000n, net: 287_600_000n, gross: 342_250_000n },
      { code: "4", nameRaw: "ADBLUE", liters: 9_000_000n, net: 7_650_000n, gross: 9_100_000n },
    ]);
  });

  it("период документа — крайние даты строк, а не календарь", async () => {
    const d = await doc();
    expect(d.docPeriodFrom).toBe("2026-09-03");
    expect(d.docPeriodTo).toBe("2026-09-09");
  });

  it("корректировочный счёт отклоняется по имени", () => {
    const pages: TextPage[] = [{ page: 1, rows: [
      { y: 800, cells: [{ x: 45, s: "Stornorechnung" }] },
      { y: 780, cells: [{ x: 45, s: "Rechnungs-Nr. D900002" }] },
    ] }];
    expect(() => buildInvoiceDoc(pages)).toThrow(CreditNoteError);
  });

  it("незнакомая шапка — отказ с перечнем ожидаемых колонок", () => {
    const pages: TextPage[] = [{ page: 1, rows: [
      { y: 800, cells: [{ x: 45, s: "Rechnungs-Nr. D900003" }] },
      { y: 545, cells: [{ x: 45, s: "Datum" }, { x: 90, s: "Menge" }] },
    ] }];
    expect(() => buildInvoiceDoc(pages)).toThrow(InvoiceLayoutError);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/lib/fuel-audit/providers/hoyer-invoice-doc.test.ts`
Expected: FAIL — модуля нет.

- [ ] **Step 3: Write the implementation**

```ts
// src/lib/fuel-audit/providers/hoyer-invoice-doc.ts — строки текста → документ.
//
// Чистая функция: на входе координаты из текстового слоя, на выходе структура
// счёта. Никакого PDF здесь больше нет, поэтому всё покрывается тестами без
// файлов — кроме опоры, которая читается один раз в тесте.
//
// Колонки КАЛИБРУЮТСЯ ПО ШАПКЕ, а не зашиты: числа в счёте выровнены по
// правому краю, их X плавает на несколько единиц в зависимости от количества
// цифр, а в строке переноса стоит левее. Поэтому ячейка относится к той
// колонке, чей центр к ней ближе, в пределах допуска.
import { parseDe } from "../money";
import type { TextPage } from "./hoyer-invoice-text";

export const HOYER_INVOICE_HEADERS = [
  "Datum", "Zeit", "Tankstelle", "Bezeichnung", "Menge",
  "EP-netto", "EP-brutto", "Mwst", "Netto", "Brutto",
] as const;

export type InvoiceRow = {
  page: number; card: string; date: string; time: string;
  stationRaw: string; productRaw: string; unitRaw: string;
  liters: bigint; netPrice: bigint; grossPrice: bigint | null;
  vatRate: bigint; net: bigint; gross: bigint;
};
export type InvoiceFee = {
  page: number; card: string; labelRaw: string;
  net: bigint; gross: bigint; vatRate: bigint;
};
export type InvoiceSubtotal = { productRaw: string; liters: bigint; net: bigint; gross: bigint };
export type InvoiceBlock = {
  page: number; card: string; rows: InvoiceRow[]; fees: InvoiceFee[];
  subtotals: InvoiceSubtotal[]; cardTotal: { net: bigint; gross: bigint } | null;
};
export type InvoiceCarry = { page: number; net: bigint; gross: bigint };
export type InvoiceGroup = { code: string; nameRaw: string; liters: bigint; net: bigint; gross: bigint };
export type InvoiceDoc = {
  invoiceNo: string; partnerNo: string; invoiceDate: string;
  docPeriodFrom: string; docPeriodTo: string;
  blocks: InvoiceBlock[]; carries: InvoiceCarry[]; groups: InvoiceGroup[];
  totals: { net: bigint | null; vat: bigint | null; gross: bigint | null };
  pages: number;
};

/** Шапка не та — читать нечем. Перечень колонок уходит человеку в отказ. */
export class InvoiceLayoutError extends Error {
  constructor(public readonly expected: string[], public readonly got: string[]) {
    super("invoice_layout");
    this.name = "InvoiceLayoutError";
  }
}
/** Storno и Gutschrift: отрицательных строк модель не держит (см. спек). */
export class CreditNoteError extends Error {
  constructor(public readonly kindRaw: string) {
    super("credit_note");
    this.name = "CreditNoteError";
  }
}

type Column = "date" | "time" | "station" | "product" | "menge" | "unit"
  | "epnet" | "epgross" | "vat" | "net" | "gross";

/** Порядок колонок в шапке → наши имена. «Menge» несёт ещё и единицу справа. */
const HEADER_TO_COLUMN: Record<string, Column> = {
  Datum: "date", Zeit: "time", Tankstelle: "station", Bezeichnung: "product",
  Menge: "menge", "EP-netto": "epnet", "EP-brutto": "epgross",
  Mwst: "vat", Netto: "net", Brutto: "gross",
};

/** «03.09.26» → «2026-09-03». Век у Hoyer двузначный, всегда 20xx. */
function dateOf(raw: string): string | null {
  const m = /^(\d{2})\.(\d{2})\.(\d{2})$/.exec(raw);
  return m ? `20${m[3]}-${m[2]}-${m[1]}` : null;
}
function fullDateOf(raw: string): string | null {
  const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(raw);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

/** Ячейки строки, отнесённые к колонкам по калибровке шапки. */
function assign(cells: { x: number; s: string }[], anchors: Map<Column, number>): Map<Column, string[]> {
  const out = new Map<Column, string[]>();
  for (const cell of cells) {
    let best: Column | null = null;
    let bestDist = Infinity;
    for (const [col, x] of anchors) {
      const d = Math.abs(cell.x - x);
      if (d < bestDist) { bestDist = d; best = col; }
    }
    // Допуск 26 единиц: шире — это чужая колонка (шаг между соседними ≥ 27).
    if (best && bestDist <= 26) {
      const list = out.get(best) ?? [];
      list.push(cell.s);
      out.set(best, list);
    }
  }
  return out;
}

export function buildInvoiceDoc(pages: TextPage[]): InvoiceDoc {
  const flat = pages.flatMap((p) => p.rows.flatMap((r) => r.cells.map((c) => c.s)));
  const head = flat.join(" ");

  const credit = /\b(Stornorechnung|Storno|Gutschrift|Korrekturrechnung)\b/i.exec(head);
  if (credit) throw new CreditNoteError(credit[1]);

  const invoiceNo = /Rechnungs-Nr\.\s*(\S+)/.exec(head)?.[1] ?? "";
  const partnerNo = /Geschäftspartner-Nr\.\s*(\d+)/.exec(head)?.[1] ?? "";
  const invoiceDate = fullDateOf(/Rechnungsdatum\s*(\d{2}\.\d{2}\.\d{4})/.exec(head)?.[1] ?? "") ?? "";

  // ── Калибровка колонок по первой найденной шапке таблицы ───────────────────
  let anchors: Map<Column, number> | null = null;
  for (const page of pages) {
    for (const row of page.rows) {
      const names = row.cells.map((c) => c.s);
      if (names[0] !== "Datum") continue;
      const missing = HOYER_INVOICE_HEADERS.filter((h) => !names.includes(h));
      if (missing.length) throw new InvoiceLayoutError([...HOYER_INVOICE_HEADERS], names);
      const map = new Map<Column, number>();
      for (const cell of row.cells) {
        const col = HEADER_TO_COLUMN[cell.s];
        if (col) map.set(col, cell.x);
      }
      // Единица стоит сразу правее количества, своей колонки в шапке у неё нет.
      map.set("unit", (map.get("menge") ?? 0) + 21);
      anchors = map;
      break;
    }
    if (anchors) break;
  }
  if (!anchors) throw new InvoiceLayoutError([...HOYER_INVOICE_HEADERS], []);

  const blocks: InvoiceBlock[] = [];
  const carries: InvoiceCarry[] = [];
  const groups: InvoiceGroup[] = [];
  const totals: InvoiceDoc["totals"] = { net: null, vat: null, gross: null };
  let block: InvoiceBlock | null = null;
  let inGroups = false;

  for (const page of pages) {
    for (const row of page.rows) {
      const lead = row.cells[0]?.s ?? "";
      const cols = assign(row.cells, anchors);
      const one = (c: Column) => cols.get(c)?.[0] ?? "";

      if (/^Warengruppensummen$/i.test(lead.replace(/\s+/g, ""))) { inGroups = true; continue; }

      const cardStart = /^Karte:\s*(\S+)/.exec(lead);
      if (cardStart) {
        block = { page: page.page, card: cardStart[1], rows: [], fees: [], subtotals: [], cardTotal: null };
        blocks.push(block);
        continue;
      }

      const asDate = dateOf(lead);
      if (asDate && block) {
        const liters = parseDe(one("menge"));
        const netPrice = parseDe(one("epnet"));
        const net = parseDe(one("net"));
        const gross = parseDe(one("gross"));
        const vatRate = parseDe(one("vat"));
        if (net === null || gross === null || vatRate === null) continue;
        if (liters === null || netPrice === null) {
          // Сбор (Servicegebühr, Kartengebühr, Maut): без литров и без цены.
          block.fees.push({ page: page.page, card: block.card, labelRaw: one("station") || one("product"), net, gross, vatRate });
          continue;
        }
        block.rows.push({
          page: page.page, card: block.card, date: asDate, time: one("time"),
          stationRaw: one("station"), productRaw: one("product"), unitRaw: one("unit"),
          liters, netPrice, grossPrice: parseDe(one("epgross")), vatRate, net, gross,
        });
        continue;
      }

      if (/^Zw\.-Summe/.test(lead) && block) {
        const liters = parseDe(one("menge"));
        const net = parseDe(one("net"));
        const gross = parseDe(one("gross"));
        if (liters !== null && net !== null && gross !== null) {
          block.subtotals.push({ productRaw: one("product"), liters, net, gross });
        }
        continue;
      }

      if (/^Summe$/.test(lead) && block) {
        const net = parseDe(one("net"));
        const gross = parseDe(one("gross"));
        if (net !== null && gross !== null) block.cardTotal = { net, gross };
        continue;
      }

      if (/^Übertrag$/.test(lead)) {
        // Колонка налога в переносе ОБРЕЗАНА вёрсткой («1.102,6»), её не берём.
        const net = parseDe(one("net"));
        const gross = parseDe(one("gross"));
        if (net !== null && gross !== null) carries.push({ page: page.page, net, gross });
        continue;
      }

      if (/^Warenwert/.test(lead)) {
        totals.net = parseDe(row.cells[1]?.s ?? "");
        continue;
      }
      if (/^Umsatzsteuer/.test(lead)) {
        const nums = row.cells.map((c) => parseDe(c.s)).filter((v): v is bigint => v !== null);
        totals.vat = nums.length ? nums[nums.length - 1] : null;
        continue;
      }
      if (/^Rechnungsbetrag/.test(lead)) {
        totals.gross = parseDe(row.cells[1]?.s ?? "");
        continue;
      }

      if (inGroups && /^\d+$/.test(lead)) {
        const nums = row.cells.map((c) => parseDe(c.s)).filter((v): v is bigint => v !== null);
        const nameRaw = row.cells[1]?.s ?? "";
        // Первое число — код группы, дальше литры, нетто, брутто.
        if (nums.length >= 4) {
          groups.push({ code: lead, nameRaw, liters: nums[1], net: nums[2], gross: nums[3] });
        }
      }
    }
  }

  const dates = blocks.flatMap((b) => b.rows.map((r) => r.date)).sort();
  return {
    invoiceNo, partnerNo, invoiceDate,
    docPeriodFrom: dates[0] ?? "", docPeriodTo: dates[dates.length - 1] ?? "",
    blocks, carries, groups, totals, pages: pages.length,
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/lib/fuel-audit/providers/hoyer-invoice-doc.test.ts`
Expected: PASS. Если ожидания по координатам не совпали — НЕ подгонять допуск
под опору, а сверить с настоящим счётом скриптом из задачи 12.

- [ ] **Step 5: Commit**

```bash
git add src/lib/fuel-audit/providers/hoyer-invoice-doc.ts src/lib/fuel-audit/providers/hoyer-invoice-doc.test.ts
git commit -m "feat(fuel): разбор счёта Hoyer в структуру документа"
```

---

### Task 5: Шлагбаум контрольных сумм

**Files:**
- Create: `src/lib/fuel-audit/providers/hoyer-invoice-verify.ts`
- Test: `src/lib/fuel-audit/providers/hoyer-invoice-verify.test.ts`

**Interfaces:**
- Consumes: `InvoiceDoc` из задачи 4; `MICRO`, `mulMicro`, `toCents`, `fmtDe` из задачи 1.
- Produces:
  `type VerifyIssue = { level: 1 | 2 | 3 | 4 | 5; code: string; where: string; expected: string; got: string }`,
  `verifyInvoiceDoc(doc: InvoiceDoc): VerifyIssue[]`,
  `const ROW_CENT_TOLERANCE = 10_000n`, `const TOTAL_NET_TOLERANCE = 20_000n`.

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/fuel-audit/providers/hoyer-invoice-verify.test.ts
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { INVOICE_FIXTURE } from "./__fixtures__/path";
import { readInvoiceTextPages } from "./hoyer-invoice-text";
import { buildInvoiceDoc, type InvoiceDoc } from "./hoyer-invoice-doc";
import { verifyInvoiceDoc } from "./hoyer-invoice-verify";

const load = async (): Promise<InvoiceDoc> =>
  buildInvoiceDoc(await readInvoiceTextPages(readFileSync(INVOICE_FIXTURE)));
/** Глубокая копия структуры с bigint: JSON её не умеет. */
const clone = (d: InvoiceDoc): InvoiceDoc => structuredClone(d);

describe("verifyInvoiceDoc", () => {
  it("целый счёт проходит все пять уровней", async () => {
    expect(verifyInvoiceDoc(await load())).toEqual([]);
  });

  it("уровень 1: сдвиг количества ловится по правдоподобию строки", async () => {
    const d = clone(await load());
    d.blocks[0].rows[0].liters += 1_000_000n;
    const issues = verifyInvoiceDoc(d);
    expect(issues.some((i) => i.level === 1)).toBe(true);
  });

  it("уровень 1: расхождение в ОДИН цент — не ошибка (kaufmännische Rundung)", async () => {
    const d = clone(await load());
    d.blocks[0].rows[0].net += 10_000n; // ровно цент
    expect(verifyInvoiceDoc(d).some((i) => i.level === 1)).toBe(false);
  });

  it("уровень 2: сдвиг на цент ловится подытогом блока", async () => {
    const d = clone(await load());
    d.blocks[0].rows[0].gross += 10_000n;
    const issues = verifyInvoiceDoc(d);
    expect(issues.some((i) => i.level === 2)).toBe(true);
  });

  it("уровень 2: потерянная строка", async () => {
    const d = clone(await load());
    d.blocks[0].rows.splice(1, 1);
    expect(verifyInvoiceDoc(d).some((i) => i.level === 2)).toBe(true);
  });

  it("уровень 3: потерянный блок ломает перенос страницы", async () => {
    const d = clone(await load());
    d.blocks.splice(1, 1);
    expect(verifyInvoiceDoc(d).some((i) => i.level === 3)).toBe(true);
  });

  it("уровень 4: литры сверяются ПО КАЖДОЙ товарной группе", async () => {
    const d = clone(await load());
    d.groups[1].liters += 1_000_000n; // AdBlue
    const issues = verifyInvoiceDoc(d);
    expect(issues.some((i) => i.level === 4 && i.where.includes("ADBLUE"))).toBe(true);
  });

  it("уровень 4: сборы входят в итог документа, но не в литры", async () => {
    const d = clone(await load());
    d.blocks[2].fees = [];
    expect(verifyInvoiceDoc(d).some((i) => i.level === 4)).toBe(true);
  });

  it("уровень 5: НДС от нетто документа", async () => {
    const d = clone(await load());
    d.totals.vat = 99_990_000n;
    expect(verifyInvoiceDoc(d).some((i) => i.level === 5)).toBe(true);
  });

  it("итог нетто: допуск два цента, больше — ошибка", async () => {
    const ok = clone(await load());
    ok.totals.net! += 20_000n;
    expect(verifyInvoiceDoc(ok).some((i) => i.level === 4 && i.code === "totalNet")).toBe(false);
    const bad = clone(await load());
    bad.totals.net! += 30_000n;
    expect(verifyInvoiceDoc(bad).some((i) => i.code === "totalNet")).toBe(true);
  });

  it("итог брутто: допуска нет вовсе", async () => {
    const d = clone(await load());
    d.totals.gross! += 10_000n;
    expect(verifyInvoiceDoc(d).some((i) => i.code === "totalGross")).toBe(true);
  });

  it("нет итогов вовсе — это тоже расхождение, а не «всё хорошо»", async () => {
    const d = clone(await load());
    d.totals = { net: null, vat: null, gross: null };
    expect(verifyInvoiceDoc(d).length).toBeGreaterThan(0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/lib/fuel-audit/providers/hoyer-invoice-verify.test.ts`
Expected: FAIL — модуля нет.

- [ ] **Step 3: Write the implementation**

```ts
// src/lib/fuel-audit/providers/hoyer-invoice-verify.ts — шлагбаум счёта.
//
// Счёт проверяет себя сам, и это главная причина, по которой он стал первичным
// источником. Пять уровней; любое расхождение отклоняет файл ЦЕЛИКОМ.
//
// Деньги строки берём как напечатано — они и есть счёт. Пересчёт служит
// проверкой правдоподобия с допуском ОДИН ЦЕНТ: на настоящем счёте две строки
// из 97 расходятся с точным произведением ровно на цент, и Hoyer это
// оговаривает («Rechnungsdifferenzen … kaufmännischer Rundung»). Точность
// держат уровни 2–5, они сходятся без допуска.
import { MICRO, fmtDe, mulMicro, toCents } from "../money";
import type { InvoiceDoc } from "./hoyer-invoice-doc";

export const ROW_CENT_TOLERANCE = 10_000n;
export const TOTAL_NET_TOLERANCE = 20_000n;

export type VerifyIssue = {
  level: 1 | 2 | 3 | 4 | 5;
  code: string;
  where: string;
  expected: string;
  got: string;
};

const off = (a: bigint, b: bigint, tol = 0n) => (a > b ? a - b : b - a) > tol;
const sum = (xs: bigint[]) => xs.reduce((s, x) => s + x, 0n);

export function verifyInvoiceDoc(doc: InvoiceDoc): VerifyIssue[] {
  const issues: VerifyIssue[] = [];
  const add = (level: VerifyIssue["level"], code: string, where: string, expected: bigint | string, got: bigint | string) =>
    issues.push({
      level, code, where,
      expected: typeof expected === "string" ? expected : fmtDe(expected),
      got: typeof got === "string" ? got : fmtDe(got),
    });

  // ── Уровень 1: строка сама по себе ─────────────────────────────────────────
  for (const b of doc.blocks) {
    for (const r of b.rows) {
      const where = `${r.card} · ${r.date} ${r.time}`;
      const expNet = toCents(mulMicro(r.liters, r.netPrice));
      const expGross = toCents(mulMicro(mulMicro(r.liters, r.netPrice), MICRO + r.vatRate / 100n));
      if (off(expNet, r.net, ROW_CENT_TOLERANCE)) add(1, "rowNet", where, expNet, r.net);
      if (off(expGross, r.gross, ROW_CENT_TOLERANCE)) add(1, "rowGross", where, expGross, r.gross);
    }
  }

  // ── Уровень 2: блок карты ──────────────────────────────────────────────────
  for (const b of doc.blocks) {
    const byProduct = new Map<string, bigint[]>();
    for (const r of b.rows) {
      const list = byProduct.get(r.productRaw) ?? [];
      list.push(r.liters);
      byProduct.set(r.productRaw, list);
    }
    for (const st of b.subtotals) {
      const liters = sum(byProduct.get(st.productRaw) ?? []);
      if (off(liters, st.liters)) add(2, "subLiters", `${b.card} · ${st.productRaw}`, st.liters, liters);
      const rows = b.rows.filter((r) => r.productRaw === st.productRaw);
      const net = sum(rows.map((r) => r.net));
      const gross = sum(rows.map((r) => r.gross));
      if (off(net, st.net)) add(2, "subNet", `${b.card} · ${st.productRaw}`, st.net, net);
      if (off(gross, st.gross)) add(2, "subGross", `${b.card} · ${st.productRaw}`, st.gross, gross);
    }
    if (b.subtotals.length === 0) add(2, "subMissing", b.card, "Zw.-Summe", "—");
    // Итог карты включает сборы.
    const cardNet = sum([...b.rows.map((r) => r.net), ...b.fees.map((f) => f.net)]);
    const cardGross = sum([...b.rows.map((r) => r.gross), ...b.fees.map((f) => f.gross)]);
    if (!b.cardTotal) add(2, "cardTotalMissing", b.card, "Summe Karte", "—");
    else {
      if (off(cardNet, b.cardTotal.net)) add(2, "cardNet", b.card, b.cardTotal.net, cardNet);
      if (off(cardGross, b.cardTotal.gross)) add(2, "cardGross", b.card, b.cardTotal.gross, cardGross);
    }
  }

  // ── Уровень 3: переносы страниц ────────────────────────────────────────────
  for (const carry of doc.carries) {
    const before = doc.blocks.filter((b) => b.page < carry.page);
    const net = sum(before.map((b) => b.cardTotal?.net ?? 0n));
    const gross = sum(before.map((b) => b.cardTotal?.gross ?? 0n));
    if (off(net, carry.net)) add(3, "carryNet", `стр. ${carry.page}`, carry.net, net);
    if (off(gross, carry.gross)) add(3, "carryGross", `стр. ${carry.page}`, carry.gross, gross);
  }

  // ── Уровень 4: итоги документа ─────────────────────────────────────────────
  const allRows = doc.blocks.flatMap((b) => b.rows);
  const allFees = doc.blocks.flatMap((b) => b.fees);
  const exactNet = toCents(sum(allRows.map((r) => mulMicro(r.liters, r.netPrice)))) + sum(allFees.map((f) => f.net));
  const printedGross = sum([...allRows.map((r) => r.gross), ...allFees.map((f) => f.gross)]);

  if (doc.totals.net === null) add(4, "totalNetMissing", "Warenwert (netto)", "число", "—");
  else if (off(exactNet, doc.totals.net, TOTAL_NET_TOLERANCE)) add(4, "totalNet", "Warenwert (netto)", doc.totals.net, exactNet);

  if (doc.totals.gross === null) add(4, "totalGrossMissing", "Rechnungsbetrag", "число", "—");
  else if (off(printedGross, doc.totals.gross)) add(4, "totalGross", "Rechnungsbetrag", doc.totals.gross, printedGross);

  if (doc.groups.length === 0) add(4, "groupsMissing", "Warengruppensummen", "строки", "—");
  for (const g of doc.groups) {
    // Товарная группа сверяется с литрами ПО СВОЕМУ продукту: дизель и AdBlue
    // не складываются (решение 1 фазы 1).
    const liters = sum(allRows.filter((r) => r.productRaw.toUpperCase() === g.nameRaw.toUpperCase()).map((r) => r.liters));
    if (off(liters, g.liters)) add(4, "groupLiters", `${g.nameRaw}`, g.liters, liters);
  }

  // ── Уровень 5: НДС ─────────────────────────────────────────────────────────
  const rate = allRows[0]?.vatRate ?? allFees[0]?.vatRate ?? null;
  if (doc.totals.vat === null) add(5, "vatMissing", "Umsatzsteuer", "число", "—");
  else if (doc.totals.net !== null && rate !== null) {
    const expVat = toCents(mulMicro(doc.totals.net, rate / 100n));
    if (off(expVat, doc.totals.vat)) add(5, "vat", "Umsatzsteuer", doc.totals.vat, expVat);
  }

  return issues;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/lib/fuel-audit/providers/hoyer-invoice-verify.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/fuel-audit/providers/hoyer-invoice-verify.ts src/lib/fuel-audit/providers/hoyer-invoice-verify.test.ts
git commit -m "feat(fuel): пять уровней контрольных сумм счёта Hoyer"
```

---

### Task 6: Адаптер провайдера и реестр источников

**Files:**
- Create: `src/lib/fuel-audit/providers/hoyer-invoice.ts`
- Modify: `src/lib/fuel-audit/providers/index.ts`
- Test: `src/lib/fuel-audit/providers/hoyer-invoice.test.ts`

**Interfaces:**
- Consumes: задачи 3, 4, 5.
- Produces:
  `type ParsedInvoiceRow = { row: number; cardNumber: string; cardLabel: string; occurredLocal: string; liters: number; product: FuelProduct; productRaw: string; stationRaw: string; docNetPrice: string; docNetAmount: string; docGrossAmount: string; docVatRate: string }`,
  `type ParsedInvoice = { provider: "hoyer"; sourceKind: "invoice_pdf"; invoiceNo: string; invoiceDate: string; docPeriodFrom: string; docPeriodTo: string; rows: ParsedInvoiceRow[]; feeTotal: string; totals: { net: string; vat: string; gross: string }; litersByProduct: Record<string, string> }`,
  `class InvoiceVerifyError extends Error { issues: VerifyIssue[] }`,
  `parseHoyerInvoicePdf(buffer: Buffer): Promise<ParsedInvoice>`,
  `type StatementSourceKind = "umsatzliste_xlsx" | "invoice_pdf"`,
  `sourceKindOf(fileName: string, mimeType: string): StatementSourceKind | null`.

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/fuel-audit/providers/hoyer-invoice.test.ts
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { INVOICE_FIXTURE } from "./__fixtures__/path";
import { InvoiceVerifyError, parseHoyerInvoicePdf } from "./hoyer-invoice";
import { sourceKindOf } from "./index";

describe("parseHoyerInvoicePdf", () => {
  it("отдаёт строки, готовые к записи: минуты, литры числом, деньги строками", async () => {
    const inv = await parseHoyerInvoicePdf(readFileSync(INVOICE_FIXTURE));
    expect(inv.invoiceNo).toBe("D900001");
    expect(inv.sourceKind).toBe("invoice_pdf");
    expect(inv.rows).toHaveLength(4);
    expect(inv.rows[0]).toMatchObject({
      cardNumber: "482682", occurredLocal: "2026-09-03T16:27", liters: 48.05,
      product: "diesel", stationRaw: "Großbeeren",
      docNetPrice: "1.9134", docNetAmount: "91.94", docGrossAmount: "109.41", docVatRate: "19.00",
    });
  });

  it("AdBlue не смешивается с дизелем", async () => {
    const inv = await parseHoyerInvoicePdf(readFileSync(INVOICE_FIXTURE));
    expect(inv.rows.find((r) => r.product === "adblue")?.liters).toBe(9);
    expect(inv.litersByProduct).toEqual({ diesel: "150.19", adblue: "9.00" });
  });

  it("сборы не заправки, но попадают в итог сборов", async () => {
    const inv = await parseHoyerInvoicePdf(readFileSync(INVOICE_FIXTURE));
    expect(inv.rows.every((r) => r.liters > 0)).toBe(true);
    expect(inv.feeTotal).toBe("2.00");
  });

  it("период документа и итоги", async () => {
    const inv = await parseHoyerInvoicePdf(readFileSync(INVOICE_FIXTURE));
    expect(inv.docPeriodFrom).toBe("2026-09-03");
    expect(inv.docPeriodTo).toBe("2026-09-09");
    expect(inv.totals).toEqual({ net: "297.25", vat: "56.48", gross: "353.73" });
  });
});

describe("sourceKindOf", () => {
  it("по расширению и типу файла", () => {
    expect(sourceKindOf("D900001.pdf", "application/pdf")).toBe("invoice_pdf");
    expect(sourceKindOf("liste.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")).toBe("umsatzliste_xlsx");
    expect(sourceKindOf("scan.jpg", "image/jpeg")).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/lib/fuel-audit/providers/hoyer-invoice.test.ts`
Expected: FAIL.

- [ ] **Step 3: Write the adapter**

```ts
// src/lib/fuel-audit/providers/hoyer-invoice.ts — счёт Hoyer как источник заправок.
//
// Тонкий слой: читает текст, строит документ, прогоняет шлагбаум и переводит
// проверенный документ в строки, готовые к записи. Ни одной проверки здесь нет
// самой по себе — они все в hoyer-invoice-verify.
import { microToDbNumber } from "../money";
import { normalizeProduct } from "../normalize";
import type { FuelProduct } from "@/types/database";
import { buildInvoiceDoc } from "./hoyer-invoice-doc";
import { readInvoiceTextPages } from "./hoyer-invoice-text";
import { verifyInvoiceDoc, type VerifyIssue } from "./hoyer-invoice-verify";

export type ParsedInvoiceRow = {
  row: number;
  cardNumber: string;
  cardLabel: string;
  occurredLocal: string;
  liters: number;
  product: FuelProduct;
  productRaw: string;
  stationRaw: string;
  docNetPrice: string;
  docNetAmount: string;
  docGrossAmount: string;
  docVatRate: string;
};
export type ParsedInvoice = {
  provider: "hoyer";
  sourceKind: "invoice_pdf";
  invoiceNo: string;
  invoiceDate: string;
  docPeriodFrom: string;
  docPeriodTo: string;
  rows: ParsedInvoiceRow[];
  feeTotal: string;
  totals: { net: string; vat: string; gross: string };
  litersByProduct: Record<string, string>;
};

/** Счёт не сошёлся. Наружу уходят все расхождения: человек увидит, где именно. */
export class InvoiceVerifyError extends Error {
  constructor(public readonly issues: VerifyIssue[]) {
    super("invoice_not_verified");
    this.name = "InvoiceVerifyError";
  }
}

export async function parseHoyerInvoicePdf(buffer: Buffer): Promise<ParsedInvoice> {
  const doc = buildInvoiceDoc(await readInvoiceTextPages(buffer));
  const issues = verifyInvoiceDoc(doc);
  if (issues.length) throw new InvoiceVerifyError(issues);

  const rows: ParsedInvoiceRow[] = [];
  let n = 0;
  const litersByProduct = new Map<FuelProduct, bigint>();
  for (const b of doc.blocks) {
    for (const r of b.rows) {
      const product = normalizeProduct(r.productRaw);
      litersByProduct.set(product, (litersByProduct.get(product) ?? 0n) + r.liters);
      rows.push({
        row: ++n,
        cardNumber: r.card,
        // Метка карты из документа в базу пишется, на экранах не показывается
        // (решение владельца 21.09) — строка заправки это копия документа.
        cardLabel: "",
        occurredLocal: `${r.date}T${r.time}`,
        liters: Number(microToDbNumber(r.liters, 2)),
        product,
        productRaw: r.productRaw,
        stationRaw: r.stationRaw,
        docNetPrice: microToDbNumber(r.netPrice, 4),
        docNetAmount: microToDbNumber(r.net, 2),
        docGrossAmount: microToDbNumber(r.gross, 2),
        docVatRate: microToDbNumber(r.vatRate, 2),
      });
    }
  }
  const feeTotal = doc.blocks.flatMap((b) => b.fees).reduce((s, f) => s + f.net, 0n);
  return {
    provider: "hoyer",
    sourceKind: "invoice_pdf",
    invoiceNo: doc.invoiceNo,
    invoiceDate: doc.invoiceDate,
    docPeriodFrom: doc.docPeriodFrom,
    docPeriodTo: doc.docPeriodTo,
    rows,
    feeTotal: microToDbNumber(feeTotal, 2),
    totals: {
      net: microToDbNumber(doc.totals.net ?? 0n, 2),
      vat: microToDbNumber(doc.totals.vat ?? 0n, 2),
      gross: microToDbNumber(doc.totals.gross ?? 0n, 2),
    },
    litersByProduct: Object.fromEntries(
      [...litersByProduct.entries()].map(([p, v]) => [p, microToDbNumber(v, 2)]),
    ),
  };
}
```

- [ ] **Step 4: Extend the provider registry**

В `src/lib/fuel-audit/providers/index.ts` добавить, не ломая существующий экспорт:

```ts
export { parseHoyerInvoicePdf, InvoiceVerifyError, type ParsedInvoice, type ParsedInvoiceRow } from "./hoyer-invoice";
export { InvoiceLayoutError, CreditNoteError } from "./hoyer-invoice-doc";
export { NoTextLayerError } from "./hoyer-invoice-text";
export type { VerifyIssue } from "./hoyer-invoice-verify";

export type StatementSourceKind = "umsatzliste_xlsx" | "invoice_pdf";

/**
 * Что за файл принесли. По расширению И по типу: браузер иногда не ставит тип,
 * а расширение человек может переименовать — совпасть должно хотя бы одно.
 */
export function sourceKindOf(fileName: string, mimeType: string): StatementSourceKind | null {
  const name = fileName.toLowerCase();
  if (name.endsWith(".pdf") || mimeType === "application/pdf") return "invoice_pdf";
  if (name.endsWith(".xlsx") || mimeType === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") {
    return "umsatzliste_xlsx";
  }
  return null;
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run src/lib/fuel-audit/providers && npx tsc --noEmit`
Expected: PASS и типы чисто.

- [ ] **Step 6: Commit**

```bash
git add src/lib/fuel-audit/providers/hoyer-invoice.ts src/lib/fuel-audit/providers/hoyer-invoice.test.ts src/lib/fuel-audit/providers/index.ts
git commit -m "feat(fuel): адаптер счёта Hoyer и определение вида источника"
```

---

### Task 7: Миграция 168 и типы

**Files:**
- Create: `supabase/migrations/20260922100000_168_fuel_invoice_pdf.sql`
- Modify: `src/types/database.ts`
- Test: `src/lib/fuel-audit/invoice-rollback.sql.test.ts` не пишем — SQL проверяется прогоном
  `db:reset` и запросами из шага 5; сторож мультиарендности — агент `migration-guard`.

**Interfaces:**
- Consumes: ничего.
- Produces: колонки `fuel_statements.source_kind | invoice_no | invoice_date | doc_period_from | doc_period_to`,
  `fuel_transactions.doc_statement_id | doc_net_price | doc_net_amount | doc_gross_amount | doc_vat_rate`,
  `fuel_invoices.statement_id | source | fee_total | liters_by_product`,
  функция `public.delete_fuel_invoice(p_statement uuid) returns integer`.
  Типы: `StatementSourceKind`, поля в `FuelStatement`, `FuelTransaction`, `FuelInvoice`.

- [ ] **Step 1: Write the migration**

```sql
-- supabase/migrations/20260922100000_168_fuel_invoice_pdf.sql
-- 168. Счёт Hoyer (PDF) как первичный источник заправок.
--
-- Зачем: выписка xlsx нарезана по календарю, счёт — по своему периоду, и
-- заправка последнего дня уезжает в соседний счёт; сведение в ноль не сходится.
-- У счёта, в отличие от выписки, есть четыре уровня контрольных сумм.
-- Решение: счёт НИЧЕГО не перевешивает. Строка помнит свой `statement_id`, а
-- счёт дописывает ей денежные колонки `doc_*` — ОДИН РАЗ (write-once), и
-- обнуляет их только откат счёта. Иначе откат счёта уносил бы строки выписки,
-- вернуть которые нечем. Спек: docs/superpowers/specs/2026-09-21-hoyer-invoice-import-design.md
-- Модуль доступа: 'fuel'. Политики — как в 151, через хелперы 116.

begin;
set local lock_timeout = '5s';

-- ── Выписка/счёт ─────────────────────────────────────────────────────────────
alter table public.fuel_statements
  add column if not exists source_kind text not null default 'umsatzliste_xlsx'
    check (source_kind in ('umsatzliste_xlsx', 'invoice_pdf')),
  add column if not exists invoice_no text not null default '',
  add column if not exists invoice_date date,
  add column if not exists doc_period_from date,
  add column if not exists doc_period_to date;

comment on column public.fuel_statements.doc_period_from is
  'Дата первой строки ДОКУМЕНТА (справочно). Ось модуля — календарные половины месяца, см. invoicePeriodFor.';

-- Номер счёта уникален в организации, но только там, где он есть: у старых
-- выписок его нет вовсе, и полный уникальный индекс запретил бы вторую.
create unique index if not exists fuel_statements_invoice_no_uq
  on public.fuel_statements (organization_id, invoice_no)
  where invoice_no <> '';

-- Путь архива: расширение по виду источника. Прежнее ограничение зашивало .xlsx.
alter table public.fuel_statements
  drop constraint if exists fuel_statements_archive_path_own;
alter table public.fuel_statements
  add constraint fuel_statements_archive_path_own check (
    archive_path is null
    or archive_path = organization_id::text || '/fuel-statements/' || id::text
       || case when source_kind = 'invoice_pdf' then '.pdf' else '.xlsx' end);

-- Страж update сверяет ЯВНЫЙ список колонок — новые пять обязаны в него войти,
-- иначе сессия человека переписала бы invoice_no и обошла проверку «уже загружен».
create or replace function public.fuel_statements_guard_update()
returns trigger language plpgsql set search_path = public as $$
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') = 'service_role' then
    return new;
  end if;
  if row(new.id, new.organization_id, new.provider, new.file_name, new.file_sha256, new.period_from, new.period_to,
         new.rows_total, new.rows_new, new.rows_known, new.uploaded_by, new.uploaded_at,
         new.source_kind, new.invoice_no, new.invoice_date, new.doc_period_from, new.doc_period_to)
     is distinct from
     row(old.id, old.organization_id, old.provider, old.file_name, old.file_sha256, old.period_from, old.period_to,
         old.rows_total, old.rows_new, old.rows_known, old.uploaded_by, old.uploaded_at,
         old.source_kind, old.invoice_no, old.invoice_date, old.doc_period_from, old.doc_period_to) then
    raise exception 'fuel_statements: only archive_path is mutable' using errcode = '42501';
  end if;
  if new.archive_path is distinct from old.archive_path
     and (old.archive_path is not null
       or new.archive_path is distinct from new.organization_id::text || '/fuel-statements/' || new.id::text
          || case when new.source_kind = 'invoice_pdf' then '.pdf' else '.xlsx' end) then
    raise exception 'fuel_statements: archive_path is set once to its own path' using errcode = '42501';
  end if;
  return new;
end $$;

-- Политика загрузки файла тоже зашивала .xlsx: без правки PDF молча отказывает RLS.
drop policy if exists "fuel statements upload files" on storage.objects;
create policy "fuel statements upload files" on storage.objects for insert to authenticated
  with check (bucket_id = 'imports'
    and (storage.foldername(name))[2] = 'fuel-statements'
    and public.try_cast_uuid((storage.foldername(name))[1]) in (select public.member_org_ids())
    and (public.try_cast_uuid((storage.foldername(name))[1]) in (select public.admin_org_ids())
      or public.try_cast_uuid((storage.foldername(name))[1]) in (select public.edit_org_ids('fuel')))
    and exists (
      select 1 from public.fuel_statements s
       where s.organization_id = public.try_cast_uuid((storage.foldername(name))[1])
         and s.archive_path is null
         and name = s.organization_id::text || '/fuel-statements/' || s.id::text
                 || case when s.source_kind = 'invoice_pdf' then '.pdf' else '.xlsx' end));

-- ── Заправки: денежные колонки документа ─────────────────────────────────────
-- Цены на колонке (Säulenpreis) в счёте нет вовсе: колонка становится nullable,
-- и все её читатели обязаны отличать «нет значения» от нуля.
alter table public.fuel_transactions alter column pump_amount_gross drop not null;

alter table public.fuel_transactions
  add column if not exists doc_statement_id uuid references public.fuel_statements (id) on delete set null,
  add column if not exists doc_net_price numeric(8, 4),
  add column if not exists doc_net_amount numeric(10, 2),
  add column if not exists doc_gross_amount numeric(10, 2),
  add column if not exists doc_vat_rate numeric(5, 2);

create index if not exists fuel_transactions_doc_statement_idx
  on public.fuel_transactions (organization_id, doc_statement_id);

comment on column public.fuel_transactions.doc_statement_id is
  'Счёт, подтвердивший строку. Строка при этом ОСТАЁТСЯ на своём statement_id: счёт не перевешивает (168).';

-- Страж: `doc_*` пишутся один раз. NULL → значение можно, значение → другое нет.
-- Обнуляет только delete_fuel_invoice (security definer, через service_role ветку).
create or replace function public.fuel_transactions_guard_update()
returns trigger language plpgsql set search_path = public as $$
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') = 'service_role' then
    return new;
  end if;
  if new.id is distinct from old.id or new.organization_id is distinct from old.organization_id
     or new.statement_id is distinct from old.statement_id or new.provider is distinct from old.provider
     or new.card_number_raw is distinct from old.card_number_raw or new.card_label_raw is distinct from old.card_label_raw
     or new.occurred_local is distinct from old.occurred_local or new.occurred_at is distinct from old.occurred_at
     or new.liters is distinct from old.liters or new.product is distinct from old.product
     or new.product_raw is distinct from old.product_raw or new.pump_amount_gross is distinct from old.pump_amount_gross
     or new.station_id is distinct from old.station_id or new.created_at is distinct from old.created_at then
    raise exception 'fuel_transactions: statement fields are immutable' using errcode = '42501';
  end if;
  if (old.doc_statement_id is not null and new.doc_statement_id is distinct from old.doc_statement_id)
     or (old.doc_net_price is not null and new.doc_net_price is distinct from old.doc_net_price)
     or (old.doc_net_amount is not null and new.doc_net_amount is distinct from old.doc_net_amount)
     or (old.doc_gross_amount is not null and new.doc_gross_amount is distinct from old.doc_gross_amount)
     or (old.doc_vat_rate is not null and new.doc_vat_rate is distinct from old.doc_vat_rate) then
    raise exception 'fuel_transactions: invoice amounts are written once' using errcode = '42501';
  end if;
  if old.voided_at is not null and (new.voided_at is distinct from old.voided_at
     or new.voided_by is distinct from old.voided_by or new.void_reason is distinct from old.void_reason) then
    raise exception 'fuel_transactions: void cannot be undone' using errcode = '42501';
  end if;
  return new;
end $$;

-- ── Итоги счёта ──────────────────────────────────────────────────────────────
alter table public.fuel_invoices
  add column if not exists statement_id uuid references public.fuel_statements (id) on delete set null,
  add column if not exists source text not null default 'manual' check (source in ('manual', 'invoice_pdf')),
  add column if not exists fee_total numeric(10, 2) not null default 0,
  add column if not exists liters_by_product jsonb not null default '{}'::jsonb;

-- ── Откат счёта ──────────────────────────────────────────────────────────────
-- Удаляет ТОЛЬКО свои строки и снимает подтверждение с чужих: строки выписки,
-- которые счёт лишь дополнил, остаются на месте. Окно — до конца следующего
-- квартала (решение владельца 21.09): бухгалтер проверяет счета при закрытии
-- квартала, и тридцати дней ему не хватает.
create or replace function public.delete_fuel_invoice(p_statement uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_org uuid;
  v_uploaded timestamptz;
  v_kind text;
  v_deadline date;
  v_deleted integer;
begin
  select organization_id, uploaded_at, source_kind
    into v_org, v_uploaded, v_kind
    from public.fuel_statements where id = p_statement;
  if v_org is null then
    raise exception 'statement_not_found' using errcode = '22023';
  end if;
  if v_kind <> 'invoice_pdf' then
    raise exception 'not_an_invoice' using errcode = '22023';
  end if;
  if not public.current_user_can_edit_module(v_org, 'fuel') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- Конец следующего квартала от загрузки.
  v_deadline := (date_trunc('quarter', v_uploaded)::date + interval '6 months' - interval '1 day')::date;
  if current_date > v_deadline then
    raise exception 'statement_too_old' using errcode = '22023';
  end if;

  update public.fuel_transactions
     set doc_statement_id = null, doc_net_price = null, doc_net_amount = null,
         doc_gross_amount = null, doc_vat_rate = null
   where organization_id = v_org and doc_statement_id = p_statement and statement_id <> p_statement;

  delete from public.fuel_transactions where statement_id = p_statement;
  get diagnostics v_deleted = row_count;

  delete from public.fuel_invoices where statement_id = p_statement;
  delete from public.fuel_statements where id = p_statement;
  return v_deleted;
end $$;
revoke all on function public.delete_fuel_invoice(uuid) from public, anon;
grant execute on function public.delete_fuel_invoice(uuid) to authenticated;

comment on function public.delete_fuel_invoice(uuid) is
  'Откат счёта (168): удаляет строки САМОГО счёта, снимает doc_* с дополненных строк выписки, снимает итог. Окно — до конца следующего квартала.';

commit;
```

- [ ] **Step 2: Run the migration-guard agent**

Запустить агента `migration-guard` на новый файл. Ожидание: замечаний по
мультиарендности, RLS и append-only нет; если есть — исправить до шага 3.

- [ ] **Step 3: Reset the local database**

Run: `npm run db:reset && docker restart supabase_kong_kepwise && sleep 4 && npm run seed`
Expected: миграции проходят цепочкой, сид отрабатывает.

- [ ] **Step 4: Verify the guards by hand**

```bash
docker exec supabase_db_kepwise psql -U postgres -c "
  select column_name, is_nullable from information_schema.columns
   where table_name = 'fuel_transactions' and column_name like 'doc_%' or column_name = 'pump_amount_gross'
   order by column_name;"
docker exec supabase_db_kepwise psql -U postgres -c "
  select proname from pg_proc where proname = 'delete_fuel_invoice';"
```
Expected: пять колонок `doc_*` (nullable), `pump_amount_gross` — `YES`,
функция `delete_fuel_invoice` существует.

- [ ] **Step 5: Update the types**

В `src/types/database.ts`: добавить `export type StatementSourceKind = "umsatzliste_xlsx" | "invoice_pdf";`,
в `FuelStatement` — `source_kind: StatementSourceKind; invoice_no: string; invoice_date: string | null; doc_period_from: string | null; doc_period_to: string | null;`,
в `FuelTransaction` — `pump_amount_gross: number | null;` (было `number`) и
`doc_statement_id: string | null; doc_net_price: number | null; doc_net_amount: number | null; doc_gross_amount: number | null; doc_vat_rate: number | null;`,
в `FuelInvoice` — `statement_id: string | null; source: "manual" | "invoice_pdf"; fee_total: number; liters_by_product: Record<string, number>;`.

- [ ] **Step 6: Typecheck and fix the fallout**

Run: `npx tsc --noEmit`
Expected: ошибки ровно там, где `pump_amount_gross` читают как `number` —
это задача 10, здесь достаточно, чтобы список ошибок был коротким и понятным.
Если ошибок нет вовсе, значит тип не поменялся: проверить правку.

- [ ] **Step 7: Run the guard suites**

Run: `npm run qa:grants && npm run qa:rls`
Expected: права сходятся, чужих строк не видно.

- [ ] **Step 8: Commit**

```bash
git add supabase/migrations/20260922100000_168_fuel_invoice_pdf.sql src/types/database.ts
git commit -m "feat(fuel): миграция 168 — счёт PDF, колонки документа write-once, откат счёта"
```

- [ ] **Step 9: Hand the migration to the owner**

Отдать владельцу ПОЛНЫЙ текст файла в чат и запрос-проверку; затем
`npm run qa:cloud`, владелец выполняет в SQL Editor, ответ возвращается через
`pbpaste | npm run qa:cloud`. Зависимый код в main не пушится раньше.

---

### Task 8: План импорта счёта

**Files:**
- Create: `src/lib/fuel-audit/invoice-plan.ts`
- Test: `src/lib/fuel-audit/invoice-plan.test.ts`

**Interfaces:**
- Consumes: `ParsedInvoice`, `ParsedInvoiceRow` из задачи 6; `txKey` из `../normalize`; `PlanCard` из `./import-plan`.
- Produces:
  `type InvoicePlan = { invoiceNo: string; invoiceDate: string; docPeriodFrom: string; docPeriodTo: string; periodFrom: string; periodTo: string; rowsTotal: number; newRows: ParsedInvoiceRow[]; confirmRows: { txKey: string; row: ParsedInvoiceRow }[]; unknownCards: { cardNumber: string; count: number }[]; cardsWithoutHolder: { cardNumber: string; count: number }[]; newStations: string[]; byProduct: { product: FuelProduct; count: number }[]; totals: ParsedInvoice["totals"]; feeTotal: string; litersByProduct: Record<string, string>; overlapWarning: boolean; invoiceConflict: { net: number; gross: number | null } | null }`,
  `planInvoice(parsed: ParsedInvoice, existingKeys: Set<string>, cards: PlanCard[], stationNames: Set<string>, overlap: { hasStatementInPeriod: boolean }, existingInvoice: { net_total: number; gross_total: number | null } | null): InvoicePlan`.

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/fuel-audit/invoice-plan.test.ts
import { describe, expect, it } from "vitest";
import { txKey } from "./normalize";
import { planInvoice } from "./invoice-plan";
import type { ParsedInvoice, ParsedInvoiceRow } from "./providers";

const row = (over: Partial<ParsedInvoiceRow> = {}): ParsedInvoiceRow => ({
  row: 1, cardNumber: "482682", cardLabel: "", occurredLocal: "2026-09-03T16:27",
  liters: 48.05, product: "diesel", productRaw: "Diesel", stationRaw: "Großbeeren",
  docNetPrice: "1.9134", docNetAmount: "91.94", docGrossAmount: "109.41", docVatRate: "19.00",
  ...over,
});
const invoice = (rows: ParsedInvoiceRow[]): ParsedInvoice => ({
  provider: "hoyer", sourceKind: "invoice_pdf", invoiceNo: "D900001", invoiceDate: "2026-09-15",
  docPeriodFrom: "2026-09-03", docPeriodTo: "2026-09-09", rows, feeTotal: "2.00",
  totals: { net: "298.10", vat: "56.64", gross: "354.74" }, litersByProduct: { diesel: "150.19" },
});
const card = { provider: "hoyer", card_number: "482682", status: "active" as const, current_holder_id: "e1" };
const noOverlap = { hasStatementInPeriod: false };

describe("planInvoice", () => {
  it("незнакомая строка — новая, знакомая — на подтверждение, а не пропуск", () => {
    const known = txKey("hoyer", "482682", "2026-09-03T16:27", 48.05);
    const plan = planInvoice(
      invoice([row(), row({ row: 2, occurredLocal: "2026-09-08T16:02", liters: 56.34 })]),
      new Set([known]), [card], new Set(["Großbeeren"]), noOverlap, null,
    );
    expect(plan.newRows.map((r) => r.row)).toEqual([2]);
    expect(plan.confirmRows.map((c) => c.row.row)).toEqual([1]);
  });

  it("период — КАЛЕНДАРНАЯ половина, даты документа хранятся отдельно", () => {
    const plan = planInvoice(invoice([row()]), new Set(), [card], new Set(["Großbeeren"]), noOverlap, null);
    expect(plan.periodFrom).toBe("2026-09-01");
    expect(plan.periodTo).toBe("2026-09-15");
    expect(plan.docPeriodFrom).toBe("2026-09-03");
    expect(plan.docPeriodTo).toBe("2026-09-09");
  });

  it("незнакомые карты и карты без держателя перечислены отдельно", () => {
    const plan = planInvoice(
      invoice([row(), row({ row: 2, cardNumber: "999111" })]),
      new Set(), [{ ...card, current_holder_id: null }], new Set(["Großbeeren"]), noOverlap, null,
    );
    expect(plan.unknownCards).toEqual([{ cardNumber: "999111", count: 1 }]);
    expect(plan.cardsWithoutHolder).toEqual([{ cardNumber: "482682", count: 1 }]);
  });

  it("новые станции — как напечатано, без разбора адреса", () => {
    const plan = planInvoice(invoice([row()]), new Set(), [card], new Set(), noOverlap, null);
    expect(plan.newStations).toEqual(["Großbeeren"]);
  });

  it("ноль новых строк для счёта — нормально, а не отказ", () => {
    const known = txKey("hoyer", "482682", "2026-09-03T16:27", 48.05);
    const plan = planInvoice(invoice([row()]), new Set([known]), [card], new Set(["Großbeeren"]), noOverlap, null);
    expect(plan.newRows).toHaveLength(0);
    expect(plan.confirmRows).toHaveLength(1);
    expect(plan.rowsTotal).toBe(1);
  });

  it("период пересекается с выпиской, а знакомых строк ноль — предупреждение", () => {
    const plan = planInvoice(
      invoice([row()]), new Set(), [card], new Set(["Großbeeren"]),
      { hasStatementInPeriod: true }, null,
    );
    expect(plan.overlapWarning).toBe(true);
  });

  it("совпали хотя бы частично — предупреждения нет", () => {
    const known = txKey("hoyer", "482682", "2026-09-03T16:27", 48.05);
    const plan = planInvoice(
      invoice([row(), row({ row: 2, occurredLocal: "2026-09-08T16:02", liters: 56.34 })]),
      new Set([known]), [card], new Set(["Großbeeren"]), { hasStatementInPeriod: true }, null,
    );
    expect(plan.overlapWarning).toBe(false);
  });

  it("ручной итог за тот же период с другими суммами — расхождение ДО записи", () => {
    const plan = planInvoice(
      invoice([row()]), new Set(), [card], new Set(["Großbeeren"]), noOverlap,
      { net_total: 100, gross_total: 119 },
    );
    expect(plan.invoiceConflict).toEqual({ net: 100, gross: 119 });
  });

  it("ручной итог совпадает — конфликта нет", () => {
    const plan = planInvoice(
      invoice([row()]), new Set(), [card], new Set(["Großbeeren"]), noOverlap,
      { net_total: 298.1, gross_total: 354.74 },
    );
    expect(plan.invoiceConflict).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/lib/fuel-audit/invoice-plan.test.ts`
Expected: FAIL.

- [ ] **Step 3: Write the implementation**

```ts
// src/lib/fuel-audit/invoice-plan.ts — что даст загрузка счёта.
//
// Чистая функция. Отличие от плана выписки (import-plan.ts) в одном, но
// важном: знакомая строка здесь не «пропускается», а идёт на ПОДТВЕРЖДЕНИЕ —
// счёт дописывает ей свои денежные колонки, не меняя владельца строки.
import { invoicePeriodFor } from "./period";
import { txKey } from "./normalize";
import { PRODUCT_ORDER, type PlanCard } from "./import-plan";
import type { ParsedInvoice, ParsedInvoiceRow } from "./providers";
import type { FuelProduct } from "@/types/database";

export type InvoicePlan = {
  invoiceNo: string;
  invoiceDate: string;
  docPeriodFrom: string;
  docPeriodTo: string;
  periodFrom: string;
  periodTo: string;
  rowsTotal: number;
  newRows: ParsedInvoiceRow[];
  confirmRows: { txKey: string; row: ParsedInvoiceRow }[];
  unknownCards: { cardNumber: string; count: number }[];
  cardsWithoutHolder: { cardNumber: string; count: number }[];
  newStations: string[];
  byProduct: { product: FuelProduct; count: number }[];
  totals: ParsedInvoice["totals"];
  feeTotal: string;
  litersByProduct: Record<string, string>;
  /** Период пересекается с уже загруженной выпиской, а совпавших строк ноль. */
  overlapWarning: boolean;
  /** За этот период уже есть итог с ДРУГИМИ суммами (ручной ввод). */
  invoiceConflict: { net: number; gross: number | null } | null;
};

export function planInvoice(
  parsed: ParsedInvoice,
  existingKeys: Set<string>,
  cards: PlanCard[],
  stationNames: Set<string>,
  overlap: { hasStatementInPeriod: boolean },
  existingInvoice: { net_total: number; gross_total: number | null } | null,
): InvoicePlan {
  const provider = parsed.provider.toLowerCase();
  const active = new Map<string, PlanCard>();
  for (const c of cards) {
    if (c.status === "archived" || c.provider.trim().toLowerCase() !== provider) continue;
    const number = c.card_number.trim();
    if (!active.has(number)) active.set(number, c);
  }

  const newRows: ParsedInvoiceRow[] = [];
  const confirmRows: { txKey: string; row: ParsedInvoiceRow }[] = [];
  const unknown = new Map<string, number>();
  const noHolder = new Map<string, number>();
  const stations = new Set<string>();
  const products = new Map<FuelProduct, number>();

  for (const r of parsed.rows) {
    const key = txKey(parsed.provider, r.cardNumber, r.occurredLocal, r.liters);
    if (existingKeys.has(key)) confirmRows.push({ txKey: key, row: r });
    else newRows.push(r);

    const card = active.get(r.cardNumber);
    if (!card) unknown.set(r.cardNumber, (unknown.get(r.cardNumber) ?? 0) + 1);
    else if (!card.current_holder_id) noHolder.set(r.cardNumber, (noHolder.get(r.cardNumber) ?? 0) + 1);

    // Имя станции — как напечатано; разбор адреса к счёту не применяется.
    if (!stationNames.has(r.stationRaw)) stations.add(r.stationRaw);
    products.set(r.product, (products.get(r.product) ?? 0) + 1);
  }

  // Период — КАЛЕНДАРНАЯ половина: на ней стоят пресеты экрана, ключи находок
  // и поиск итогов счёта. Даты документа лежат рядом, справочно.
  const half = invoicePeriodFor(parsed.docPeriodFrom || parsed.invoiceDate);

  const netNum = Number(parsed.totals.net);
  const grossNum = Number(parsed.totals.gross);
  const conflict =
    existingInvoice &&
    (Math.abs(existingInvoice.net_total - netNum) > 0.02 ||
      (existingInvoice.gross_total !== null && Math.abs(existingInvoice.gross_total - grossNum) > 0.005))
      ? { net: existingInvoice.net_total, gross: existingInvoice.gross_total }
      : null;

  return {
    invoiceNo: parsed.invoiceNo,
    invoiceDate: parsed.invoiceDate,
    docPeriodFrom: parsed.docPeriodFrom,
    docPeriodTo: parsed.docPeriodTo,
    periodFrom: half.from,
    periodTo: half.to,
    rowsTotal: parsed.rows.length,
    newRows,
    confirmRows,
    unknownCards: [...unknown.entries()].map(([cardNumber, count]) => ({ cardNumber, count })),
    cardsWithoutHolder: [...noHolder.entries()].map(([cardNumber, count]) => ({ cardNumber, count })),
    newStations: [...stations],
    byProduct: PRODUCT_ORDER.filter((p) => products.has(p)).map((product) => ({ product, count: products.get(product)! })),
    totals: parsed.totals,
    feeTotal: parsed.feeTotal,
    litersByProduct: parsed.litersByProduct,
    // Пересечение есть, а совпало НИ ОДНОЙ строки — скорее всего, время в
    // источниках разное, и загрузка задвоит расход. Спрашиваем до записи.
    overlapWarning: overlap.hasStatementInPeriod && confirmRows.length === 0 && parsed.rows.length > 0,
    invoiceConflict: conflict,
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/lib/fuel-audit/invoice-plan.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/fuel-audit/invoice-plan.ts src/lib/fuel-audit/invoice-plan.test.ts
git commit -m "feat(fuel): план загрузки счёта с подтверждением знакомых строк"
```

---

### Task 9: Server action — предпросмотр, загрузка, откат счёта

**Files:**
- Create: `src/lib/actions/fuel-invoices.ts`
- Test: `src/lib/actions/fuel-invoices.guard.test.ts`
- Modify: `src/lib/fuel-audit/archive-path.ts`

**Interfaces:**
- Consumes: задачи 6, 7, 8.
- Produces: `previewInvoice(form: FormData): Promise<{ ok: true; plan: PreviewInvoicePlan } | InvoiceFail>`,
  `importInvoice(form: FormData, stationShortNames: Record<string, string>, confirmOverlap: boolean): Promise<InvoiceImportResult>`,
  `rollbackInvoice(statementId: string): Promise<{ ok: true; deleted: number } | InvoiceFail>`,
  `type PreviewInvoicePlan = Omit<InvoicePlan, "newRows" | "confirmRows"> & { rowsNew: number; rowsConfirm: number }`,
  `type InvoiceFail = { ok: false; error: string; issues?: VerifyIssue[]; expected?: string[]; got?: string[] }`.

- [ ] **Step 1: Extend the archive path helper**

```ts
// src/lib/fuel-audit/archive-path.ts
import type { StatementSourceKind } from "./providers";

/** Путь исходника в бакете `imports`. Расширение — по виду источника (168). */
export function fuelStatementArchivePath(
  orgId: string,
  statementId: string,
  kind: StatementSourceKind = "umsatzliste_xlsx",
): string {
  const ext = kind === "invoice_pdf" ? "pdf" : "xlsx";
  return `${orgId}/fuel-statements/${statementId}.${ext}`;
}
```

- [ ] **Step 2: Write the guard test**

```ts
// src/lib/actions/fuel-invoices.guard.test.ts
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * Гарды и порядок проверок читаем по исходнику: поднимать Supabase в unit-тесте
 * дороже, чем сверить, что вход в действие закрыт, а отказ не молчит. Тот же
 * приём, что в fines.guard.test.ts и briefing-templates.guard.test.ts.
 */
const src = readFileSync("src/lib/actions/fuel-invoices.ts", "utf8");

describe("fuel-invoices: гарды", () => {
  it("каждое действие начинается с требования права на запись в топливо", () => {
    for (const fn of ["previewInvoice", "importInvoice", "rollbackInvoice"]) {
      const body = src.slice(src.indexOf(`export async function ${fn}`));
      expect(body.slice(0, 400)).toContain("requireFuelEdit");
    }
  });

  it("не PDF — отказ до всякого разбора", () => {
    expect(src).toContain("sourceKindOf");
    expect(src).toContain("fuelStatementFormat");
  });

  it("счёт, не прошедший шлагбаум, не пишет ни одной строки", () => {
    // Расхождения уходят человеку, и после них функция возвращается.
    expect(src).toContain("InvoiceVerifyError");
    expect(src).toContain("issues");
  });

  it("корректировочный счёт и скан имеют свои коды отказа", () => {
    expect(src).toContain("CreditNoteError");
    expect(src).toContain("fuelInvoiceCreditNote");
    expect(src).toContain("NoTextLayerError");
    expect(src).toContain("fuelInvoiceNoTextLayer");
  });

  it("предупреждение о пересечении не обходится молча", () => {
    expect(src).toContain("confirmOverlap");
    expect(src).toContain("fuelInvoiceOverlapConfirm");
  });

  it("откат идёт через функцию 168, а не через delete из кода", () => {
    expect(src).toContain("delete_fuel_invoice");
    expect(src).not.toMatch(/from\("fuel_transactions"\)[\s\S]{0,80}\.delete\(/);
  });

  it("клиенту уходят только коды словаря, сырой текст БД — в лог сервера", () => {
    expect(src).toContain("console.error");
    expect(src).not.toMatch(/error:\s*\w+\.message/);
  });

  it("договорные цены счёт НЕ создаёт: цена лежит в самой заправке", () => {
    // Спек: у fuel_prices нет ссылки на документ, откат счёта их не убрал бы,
    // а исправленный счёт упёрся бы в fuel_prices_no_overlap (23P01).
    expect(src).not.toContain('from("fuel_prices")');
  });

  it("повторная загрузка того же счёта отклоняется по НОМЕРУ, не только по файлу", () => {
    expect(src).toContain("fuelStatementAlreadyLoaded");
    expect(src).toContain("23505");
  });

  it("размер файла проверяется до разбора", () => {
    expect(src).toContain("MAX_STATEMENT_BYTES");
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run src/lib/actions/fuel-invoices.guard.test.ts`
Expected: FAIL — файла нет.

- [ ] **Step 4: Write the action**

Реализация повторяет порядок `importStatement` из `fuel-statements.ts`
(станции → выписка → строки → архив → пересчёт → находки) с четырьмя отличиями:

1. вид источника определяется `sourceKindOf`; не PDF — `fuelStatementFormat`;
2. `NoTextLayerError` → `fuelInvoiceNoTextLayer`, `CreditNoteError` →
   `fuelInvoiceCreditNote`, `InvoiceLayoutError` → `fuelStatementFormat` с
   перечнем колонок, `InvoiceVerifyError` → `fuelInvoiceNotVerified` плюс
   `issues` (человек видит уровень и место);
3. `plan.newRows` вставляются как обычно, а `plan.confirmRows` **дополняются**:
   `update fuel_transactions set doc_statement_id, doc_net_price, doc_net_amount,
   doc_gross_amount, doc_vat_rate where organization_id = … and tx_key = …`
   с `.select("id")`; число изменённых строк сверяется с длиной `confirmRows`, и
   при расхождении — откат через `delete_fuel_invoice` и отказ (частичный счёт
   не оставляем);
4. `plan.overlapWarning && !confirmOverlap` → `fuelInvoiceOverlapConfirm` до
   любой записи; `plan.invoiceConflict && !confirmOverlap` →
   `fuelInvoiceTotalsConflict`.

Запись итогов: `upsert` в `fuel_invoices` по
`(organization_id, provider, period_from, period_to)` со `source = 'invoice_pdf'`,
`statement_id`, `net_total`, `gross_total`, `fee_total`, `liters_by_product`.

Архив: `contentType: "application/pdf"`, путь через
`fuelStatementArchivePath(orgId, statementId, "invoice_pdf")`.

**Важно:** `fuelStatementNothingNew` на путь счёта НЕ распространяется — счёт с
нулём новых строк заводится (см. спек, «ноль новых строк для счёта нормально»).

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run src/lib/actions/fuel-invoices.guard.test.ts && npx tsc --noEmit`
Expected: PASS и типы чисто.

- [ ] **Step 6: Verify the rollback on live data**

```bash
# Загрузить опору счёта через экран, затем:
docker exec supabase_db_kepwise psql -U postgres -c "
  select count(*) filter (where doc_statement_id is not null) as подтверждено,
         count(*) filter (where statement_id = doc_statement_id) as своих
    from fuel_transactions;"
# Откатить счёт кнопкой и повторить запрос: строки выписки остались, doc_* пусты.
```
Expected: после отката строки выписки на месте, `doc_*` очищены, строки счёта
удалены.

- [ ] **Step 7: Commit**

```bash
git add src/lib/actions/fuel-invoices.ts src/lib/actions/fuel-invoices.guard.test.ts src/lib/fuel-audit/archive-path.ts
git commit -m "feat(fuel): загрузка, предпросмотр и откат счёта Hoyer"
```

---

### Task 10: Сверка периода по документу

**Files:**
- Modify: `src/lib/fuel-audit/totals.ts`
- Modify: `src/lib/fuel-audit/explain-diff.ts`
- Test: `src/lib/fuel-audit/totals.test.ts`, `src/lib/fuel-audit/explain-diff.test.ts`

**Interfaces:**
- Consumes: типы из задачи 7.
- Produces: `TotalsInput` расширяется полями `doc_statement_id`, `doc_net_amount`,
  `doc_gross_amount` в списке `Pick<FuelTransaction, …>` (без этого тест задачи не
  типизируется); `Totals` получает поле `docRows: number`;
  `summarize` перестаёт считать `null` как ноль; `reconcile(totals, invoice)` при
  `totals.docRows > 0` сверяет ДОКУМЕНТНЫЕ суммы; `explainDiff` получает новую
  причину `"documentMatches"`.

- [ ] **Step 1: Write the failing test**

```ts
// добавить в src/lib/fuel-audit/totals.test.ts
import { reconcile, summarize } from "./totals";

const docRow = {
  liters: 48.05, product: "diesel" as const, pump_amount_gross: null,
  net_amount: null, price_id: null, resolution: "resolved" as const,
  station_id: "s1", voided_at: null,
  doc_net_amount: 91.94, doc_gross_amount: 109.41, doc_statement_id: "inv1",
};

describe("суммы по документу", () => {
  it("строка счёта: брутто и нетто берутся из документа, а не из цены", () => {
    const t = summarize([docRow]);
    expect(t.netAmount).toBeCloseTo(91.94, 2);
    expect(t.grossPump).toBeCloseTo(109.41, 2);
    expect(t.docRows).toBe(1);
    expect(t.unpriced).toBe(0);
  });

  it("пустой pump_amount_gross у строки выписки НЕ считается нулём", () => {
    const t = summarize([{ ...docRow, doc_net_amount: null, doc_gross_amount: null, doc_statement_id: null, net_amount: 10 }]);
    expect(Number.isNaN(t.grossPump)).toBe(false);
    expect(t.grossPump).toBe(0);
    expect(t.docRows).toBe(0);
  });

  it("период со счётом сходится в ноль по документу", () => {
    const t = summarize([docRow]);
    const r = reconcile(t, { net_total: 91.94, gross_total: 109.41 });
    expect(r.netDiff).toBe(0);
    expect(r.grossDiff).toBe(0);
  });
});
```

```ts
// добавить в src/lib/fuel-audit/explain-diff.test.ts
it("под проверенным счётом не пишем «не хватает строк»", () => {
  const cause = explainDiff({
    totals: { ...emptyTotals, docRows: 12, netAmount: 91.94, grossPump: 109.41 },
    rec: { netDiff: 0, grossDiff: 0, unpricedCount: 0 },
    invoiceGross: 109.41,
  });
  expect(cause?.code).not.toBe("missing_rows");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/lib/fuel-audit/totals.test.ts src/lib/fuel-audit/explain-diff.test.ts`
Expected: FAIL — поля `docRows` нет, `summarize` считает `null` как ноль.

- [ ] **Step 3: Write the implementation**

В `summarize`:

```ts
    // Строку подтвердил счёт — деньги берём ИЗ ДОКУМЕНТА: он и есть истина за
    // этот период, и пересчёт по договорным ценам расходится с ним на центы
    // (сумма построчных 11 119,80 против Warenwert 11 119,84). Одно число об одном.
    const fromDoc = r.doc_statement_id !== null && r.doc_net_amount !== null;
    if (fromDoc) docRows += 1;
    netHundredths += toHundredths(fromDoc ? r.doc_net_amount! : (r.net_amount ?? 0));
    // `pump_amount_gross` теперь nullable: `toHundredths(null)` даёт NaN и
    // отравляет всю сумму, поэтому «нет значения» — это ноль ЯВНО.
    grossHundredths += toHundredths(fromDoc ? r.doc_gross_amount! : (r.pump_amount_gross ?? 0));
    // Цена документа есть — строка не «без цены».
    if (r.price_id === null && !fromDoc) unpriced += 1;
```

В `reconcile` — ничего не меняется по форме: `totals.netAmount` и
`totals.grossPump` уже посчитаны по документу там, где он есть. Добавить
`docRows` в тип `Totals` и вернуть его из `summarize`.

В `explainDiff` — перед остальными версиями:

```ts
  // Период закрыт счётом, и он сошёлся: молчать здесь правильнее, чем
  // предлагать версию. Раньше нулевое брутто строк счёта давало «не хватает
  // строк» прямо под документом, проверенным до цента.
  if (totals.docRows > 0 && rec.netDiff === 0 && rec.grossDiff === 0) return null;
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/lib/fuel-audit && npx tsc --noEmit`
Expected: PASS. Поправить всех читателей `pump_amount_gross`, которых назовёт
`tsc` (экспорт в Excel, карточка заправки, аналитика): «нет значения» печатается
как пусто, не как ноль.

- [ ] **Step 5: Commit**

```bash
git add src/lib/fuel-audit/totals.ts src/lib/fuel-audit/totals.test.ts src/lib/fuel-audit/explain-diff.ts src/lib/fuel-audit/explain-diff.test.ts
git commit -m "feat(fuel): сверка периода по суммам документа"
```

---

### Task 11: Экран загрузки счёта и текст отказа

**Files:**
- Modify: `src/components/fuel-audit/statement-import.tsx`
- Modify: `src/app/(app)/fuel/transactions/import/page.tsx`
- Modify: `src/components/fuel-audit/statement-list.tsx`

**Interfaces:**
- Consumes: `previewInvoice`, `importInvoice`, `rollbackInvoice` из задачи 9.
- Produces: экран, принимающий и xlsx, и PDF.

- [ ] **Step 1: Widen the file input**

```tsx
            accept=".xlsx,.pdf,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
```

- [ ] **Step 2: Route the preview by file kind**

В обработчике выбора файла определять вид через `sourceKindOf(file.name, file.type)`
и вызывать `previewInvoice` для PDF, `previewStatement` для xlsx. Вид держать в
состоянии: от него зависят и предпросмотр, и кнопка загрузки.

- [ ] **Step 3: Show the invoice preview**

Блоки предпросмотра счёта, сверху вниз:
- шапка: номер счёта, дата, период документа и календарная половина, в которую
  он ляжет;
- строки: всего, новых, «подтвердит уже загруженных»;
- итоги документа: нетто, НДС, брутто, сборы; разбивка литров по продуктам;
- незнакомые карты со ссылкой «Завести карту» (как в выписке);
- карты без держателя;
- новые станции с полем короткого имени и подписью «название из счёта»;
- ПРЕДУПРЕЖДЕНИЕ при `overlapWarning` с галочкой подтверждения;
- расхождение с ручным итогом при `invoiceConflict`.

- [ ] **Step 4: Show the refusal in human words**

При `error === "fuelInvoiceNotVerified"` показать список `issues`: уровень
словами («строка», «блок карты», «перенос страницы», «итог документа», «НДС»),
место, ожидалось и получено. Внизу — обходной путь: «Загрузить выписку xlsx за
этот период» и «Прислать счёт нам» (`mailto` на `LANDING_CONTACT_EMAIL`).

- [ ] **Step 5: Add the invoice rollback to the statements list**

В `statement-list.tsx` у строки со `source_kind === "invoice_pdf"` кнопка
отмены вызывает `rollbackInvoice`, а подпись срока — «до конца следующего
квартала», не «30 дней». Показывать номер счёта рядом с именем файла.

- [ ] **Step 6: Verify in the browser**

```bash
npm run build && kill $(lsof -tnP -iTCP:3100 -sTCP:LISTEN); PORT=3100 npm run start &
```
Пройти: загрузка опоры счёта, предпросмотр, загрузка, сверка периода в ноль,
откат, повторная загрузка того же счёта (отказ по номеру), загрузка скана
(отказ «нет текстового слоя»). Скриншоты — только если владелец просил.

- [ ] **Step 7: Commit**

```bash
git add src/components/fuel-audit/statement-import.tsx "src/app/(app)/fuel/transactions/import/page.tsx" src/components/fuel-audit/statement-list.tsx
git commit -m "feat(fuel): экран загрузки счёта, предпросмотр и внятный отказ"
```

---

### Task 12: Хранение счёта и колонки журнала

**Files:**
- Modify: `src/lib/import/retention-server.ts`
- Modify: `src/lib/fuel-audit/query.ts`
- Test: `src/lib/import/retention-server.test.ts` (если файла нет — создать),
  `src/lib/fuel-audit/query.columns.test.ts`

**Interfaces:**
- Consumes: `StatementSourceKind` и колонки из задачи 7;
  `fuelStatementArchivePath(orgId, statementId, kind)` из задачи 9.
- Produces: `sweepFuelStatementFiles` не трогает счета; `STATEMENT_COLUMNS`
  включает `source_kind, invoice_no, invoice_date, doc_period_from, doc_period_to`.

**Почему своей задачей.** Чистка исходников 90 дней сейчас берёт ВСЕ выписки и
сверяет путь через `fuelStatementArchivePath(org, id)` с расширением xlsx.
После задачи 7 путь счёта кончается на `.pdf`: сверка не сойдётся, и на каждый
счёт в журнал чистки полетит «unexpected archive_path, skipped». Файл при этом
случайно выживет — но по случайности, а не по решению. Решение владельца 21.09:
**счета хранятся бессрочно**, это бухгалтерский документ.

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/import/retention-server.test.ts
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const src = readFileSync("src/lib/import/retention-server.ts", "utf8");

describe("чистка исходников", () => {
  it("счета исключены из чистки: они хранятся бессрочно", () => {
    const fn = src.slice(src.indexOf("export async function sweepFuelStatementFiles"));
    expect(fn).toContain('source_kind", "umsatzliste_xlsx"');
  });

  it("путь сверяется с учётом вида источника", () => {
    const fn = src.slice(src.indexOf("export async function sweepFuelStatementFiles"));
    expect(fn).toContain('"umsatzliste_xlsx"');
  });
});
```

```ts
// src/lib/fuel-audit/query.columns.test.ts
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const src = readFileSync("src/lib/fuel-audit/query.ts", "utf8");

describe("колонки журнала выписок", () => {
  it("журнал знает вид источника и номер счёта — иначе экран не отличит счёт", () => {
    for (const col of ["source_kind", "invoice_no", "invoice_date", "doc_period_from", "doc_period_to"]) {
      expect(src).toContain(col);
    }
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/lib/import/retention-server.test.ts src/lib/fuel-audit/query.columns.test.ts`
Expected: FAIL оба.

- [ ] **Step 3: Exclude invoices from the sweep**

В `sweepFuelStatementFiles` добавить фильтр и поправить сверку пути:

```ts
  const { data, error } = await supabase
    .from("fuel_statements")
    .select("id, organization_id, archive_path, source_kind")
    // Счёт — бухгалтерский документ и хранится БЕССРОЧНО (решение владельца
    // 21.09, HGB): чистка 90 дней касается только выписок Umsatzliste.
    .eq("source_kind", "umsatzliste_xlsx")
    .lte("uploaded_at", cutoff)
    .not("archive_path", "is", null)
    .order("uploaded_at")
    .limit(BATCH);
```

```ts
  const statements = (data ?? []).filter((s) => {
    const ok = s.archive_path === fuelStatementArchivePath(
      s.organization_id as string, s.id as string, "umsatzliste_xlsx",
    );
    if (!ok) result.errors.push(`fuel statement ${s.id as string}: unexpected archive_path, skipped`);
    return ok;
  });
```

Обновить комментарий в шапке файла: срок 90 дней относится к выпискам, счета не
чистятся.

- [ ] **Step 4: Widen the statement columns**

```ts
const STATEMENT_COLUMNS =
  "id, provider, file_name, period_from, period_to, rows_total, rows_new, rows_known, uploaded_at, archive_path, " +
  "source_kind, invoice_no, invoice_date, doc_period_from, doc_period_to";
```

Расширить и тип `StatementRow` теми же полями (`source_kind: StatementSourceKind`,
`invoice_no: string`, `invoice_date: string | null`, `doc_period_from: string | null`,
`doc_period_to: string | null`).

- [ ] **Step 5: Run tests to verify they pass**

Run: `npx vitest run src/lib/import src/lib/fuel-audit && npx tsc --noEmit`
Expected: PASS и типы чисто.

- [ ] **Step 6: Commit**

```bash
git add src/lib/import/retention-server.ts src/lib/import/retention-server.test.ts src/lib/fuel-audit/query.ts src/lib/fuel-audit/query.columns.test.ts
git commit -m "feat(fuel): счета хранятся бессрочно, журнал знает вид источника"
```

---

### Task 13: Тексты, справочник, проверка на настоящем счёте

**Files:**
- Modify: `src/lib/i18n/messages.ts` (через `npm run i18n:add`)
- Modify: `src/lib/assistant/app-guide.ts`
- Modify: `CHANGELOG.md`, `src/lib/whats-new.ts`
- Modify: `qa/decisions.md`
- Create: `scripts/check-real-hoyer-invoice.mjs`

- [ ] **Step 1: Add the dictionary keys**

```bash
npm run i18n:add -- fuelInvoiceTitle "Rechnung" "Счёт" "Factură" "Invoice" "Fatura" "Faktura"
npm run i18n:add -- fuelInvoiceNoTextLayer "Diese PDF hat keine Textebene — ein Scan oder Foto lässt sich nicht lesen. Bitte die Rechnungsdatei von Hoyer laden." "В этом PDF нет текстового слоя — скан или фотографию прочитать нельзя. Загрузи файл счёта от Hoyer." "Acest PDF nu are strat de text — un scan sau o fotografie nu poate fi citită. Încarcă fișierul facturii de la Hoyer." "This PDF has no text layer — a scan or photo cannot be read. Upload the invoice file from Hoyer." "Bu PDF'de metin katmanı yok — tarama veya fotoğraf okunamaz. Hoyer'den gelen fatura dosyasını yükle." "Ten PDF nie ma warstwy tekstowej — skanu ani zdjęcia nie da się odczytać. Wgraj plik faktury od Hoyer."
npm run i18n:add -- fuelInvoiceCreditNote "Das ist eine Storno- oder Gutschriftsrechnung. Solche lesen wir noch nicht — lade die Umsatzliste für diesen Zeitraum und schick uns die Rechnung." "Это корректировочный счёт (Storno или Gutschrift). Такие мы пока не читаем — загрузи выписку за этот период и пришли нам счёт." "Aceasta este o factură de storno sau de credit. Încă nu le citim — încarcă extrasul pentru această perioadă și trimite-ne factura." "This is a reversal or credit note. We do not read those yet — load the statement for this period and send us the invoice." "Bu bir iptal veya alacak faturası. Bunları henüz okumuyoruz — bu dönemin ekstresini yükle ve faturayı bize gönder." "To faktura korygująca lub nota kredytowa. Jeszcze ich nie czytamy — wgraj wyciąg za ten okres i wyślij nam fakturę."
npm run i18n:add -- fuelInvoiceNotVerified "Die Rechnung stimmt mit ihren eigenen Summen nicht überein — wir laden sie nicht teilweise. Unten steht, wo es nicht aufgeht." "Счёт не сходится со своими же суммами — частично мы его не загружаем. Ниже видно, где именно не сошлось." "Factura nu se potrivește cu propriile ei totaluri — nu o încărcăm parțial. Mai jos se vede unde nu iese." "The invoice does not match its own totals — we do not load it partially. Below you see exactly where it breaks." "Fatura kendi toplamlarıyla uyuşmuyor — kısmi olarak yüklemiyoruz. Nerede tutmadığı aşağıda." "Faktura nie zgadza się z własnymi sumami — nie wgrywamy jej częściowo. Poniżej widać, gdzie się nie zgadza."
npm run i18n:add -- fuelInvoiceOverlapConfirm "Für diesen Zeitraum ist schon eine Umsatzliste geladen, und keine einzige Zeile der Rechnung passt dazu. Möglich, dass die Zeiten in beiden Dateien verschieden sind — dann wird der Verbrauch doppelt gezählt. Prüfe eine Zeile und bestätige." "За этот период уже загружена выписка, и ни одна строка счёта с ней не совпала. Возможно, время в файлах разное — тогда расход задвоится. Сверь одну строку и подтверди." "Pentru această perioadă există deja un extras, și nicio linie a facturii nu se potrivește. Poate orele diferă în cele două fișiere — atunci consumul se dublează. Verifică o linie și confirmă." "A statement is already loaded for this period and not a single invoice row matches it. The times in the two files may differ — then consumption is counted twice. Check one row and confirm." "Bu dönem için zaten bir ekstre yüklü ve faturanın hiçbir satırı eşleşmiyor. İki dosyadaki saatler farklı olabilir — o zaman tüketim iki kez sayılır. Bir satırı kontrol et ve onayla." "Za ten okres jest już wgrany wyciąg i żadna linia faktury do niego nie pasuje. Godziny w plikach mogą się różnić — wtedy zużycie policzy się dwa razy. Sprawdź jedną linię i potwierdź."
npm run i18n:add -- fuelInvoiceTotalsConflict "Für diesen Zeitraum sind Rechnungssummen schon von Hand eingetragen, und sie weichen ab. Prüfe, welche stimmen." "За этот период итоги счёта уже введены вручную, и они расходятся. Проверь, какие верные." "Pentru această perioadă totalurile facturii sunt deja introduse manual și diferă. Verifică care sunt corecte." "Invoice totals for this period were already entered by hand and they differ. Check which ones are right." "Bu dönem için fatura toplamları elle girilmiş ve farklı. Hangisinin doğru olduğunu kontrol et." "Sumy faktury za ten okres wpisano już ręcznie i różnią się. Sprawdź, które są poprawne."
npm run i18n:add -- fuelInvoiceFees "Gebühren" "Сборы" "Taxe" "Fees" "Ücretler" "Opłaty"
npm run i18n:add -- fuelInvoiceRowsConfirm "Bestätigt schon geladene Zeilen" "Подтвердит уже загруженные строки" "Confirmă liniile deja încărcate" "Confirms rows already loaded" "Zaten yüklü satırları onaylar" "Potwierdzi już wgrane wiersze"
npm run i18n:add -- fuelInvoiceStationFromInvoice "Name aus der Rechnung" "Название из счёта" "Denumire din factură" "Name from the invoice" "Faturadaki ad" "Nazwa z faktury"
npm run i18n:add -- fuelInvoiceRollbackWindow "Rückgängig bis Ende des nächsten Quartals" "Отменить можно до конца следующего квартала" "Se poate anula până la finalul trimestrului următor" "Can be undone until the end of the next quarter" "Sonraki çeyreğin sonuna kadar geri alınabilir" "Można anulować do końca następnego kwartału"
```

Уровни шлагбаума словами — пять ключей:

```bash
npm run i18n:add -- fuelInvoiceLevel1 "Zeile" "Строка" "Linie" "Row" "Satır" "Wiersz"
npm run i18n:add -- fuelInvoiceLevel2 "Kartenblock" "Блок карты" "Blocul cardului" "Card block" "Kart bloğu" "Blok karty"
npm run i18n:add -- fuelInvoiceLevel3 "Seitenübertrag" "Перенос страницы" "Report de pagină" "Page carry-over" "Sayfa devri" "Przeniesienie strony"
npm run i18n:add -- fuelInvoiceLevel4 "Rechnungssumme" "Итог документа" "Totalul documentului" "Document total" "Belge toplamı" "Suma dokumentu"
npm run i18n:add -- fuelInvoiceLevel5 "Umsatzsteuer" "НДС" "TVA" "VAT" "KDV" "VAT"
```

- [ ] **Step 2: Write the real-invoice check script**

```js
// scripts/check-real-hoyer-invoice.mjs — сверка разбора с НАСТОЯЩИМ счётом.
//
// Настоящий счёт в git не идёт. Скрипт читает файл из «Счета Hoyer/» и печатает
// итоги и список расхождений. Запускать после любой правки разбора: опора
// синтетическая, а истина — документ провайдера.
//
//   node --experimental-strip-types scripts/check-real-hoyer-invoice.mjs "Счета Hoyer/D926382_2026-09-15.pdf"
import { readFileSync } from "node:fs";
import { readInvoiceTextPages } from "../src/lib/fuel-audit/providers/hoyer-invoice-text.ts";
import { buildInvoiceDoc } from "../src/lib/fuel-audit/providers/hoyer-invoice-doc.ts";
import { verifyInvoiceDoc } from "../src/lib/fuel-audit/providers/hoyer-invoice-verify.ts";
import { fmtDe } from "../src/lib/fuel-audit/money.ts";

const file = process.argv[2];
if (!file) { console.error("Укажи путь к счёту"); process.exit(1); }
const doc = buildInvoiceDoc(await readInvoiceTextPages(readFileSync(file)));
const rows = doc.blocks.reduce((n, b) => n + b.rows.length, 0);
console.log(`счёт ${doc.invoiceNo} · партнёр ${doc.partnerNo} · ${doc.invoiceDate}`);
console.log(`страниц ${doc.pages} · блоков ${doc.blocks.length} · строк ${rows}`);
console.log(`нетто ${fmtDe(doc.totals.net ?? 0n)} · НДС ${fmtDe(doc.totals.vat ?? 0n)} · брутто ${fmtDe(doc.totals.gross ?? 0n)}`);
const issues = verifyInvoiceDoc(doc);
console.log(issues.length === 0 ? "✓ все пять уровней сошлись" : `✗ расхождений: ${issues.length}`);
for (const i of issues.slice(0, 20)) console.log(`  · ур.${i.level} ${i.code} ${i.where}: ожидалось ${i.expected}, получено ${i.got}`);
```

- [ ] **Step 3: Run it against the real invoice**

Run: `node --experimental-strip-types scripts/check-real-hoyer-invoice.mjs "Счета Hoyer/D926382_2026-09-15.pdf"`
Expected: `страниц 6 · блоков 35 · строк 97`, нетто `11119,84`, НДС `2112,77`,
брутто `13232,61`, «✓ все пять уровней сошлись». Не сошлось — правится разбор,
а не допуск.

- [ ] **Step 4: Update the assistant guide**

В `src/lib/assistant/app-guide.ts`, раздел про выписки и сверку:
- счёт PDF — первичный источник, выписка xlsx второй;
- счёт принимается только целиком, пять уровней проверок, отказ называет место;
- счёт не перевешивает строки выписки, а подтверждает их; откат счёта строки
  выписки не трогает;
- период сверки закрывается самим счётом, календарные половины остаются осью;
- станция из счёта — отдельная запись реестра, название из счёта;
- договорные цены из счёта не создаются: цена лежит в самой заправке;
- Storno и Gutschrift не читаются;
- счета хранятся бессрочно, отмена — до конца следующего квартала;
- вход в журнал выписок — меню «⋯» на экране заправок.

- [ ] **Step 5: Write the release note**

Скилл `whats-new`: запись в `CHANGELOG.md` под версию (minor), пункты
`whatsNew1…N` во всех шести локалях, `WHATS_NEW_VERSION`. Пункт про счёт пишется
простым языком: «Счёт от Hoyer грузится как есть, в PDF. Программа проверяет его
по собственным суммам до цента и не принимает наполовину».

- [ ] **Step 6: Record the decisions**

В `qa/decisions.md` — запись уже есть от 21.09; дописать, что реализовано и
какими файлами, плюс про синтетическую опору и скрипт сверки с настоящим счётом.

- [ ] **Step 7: Full run**

Run: `npm run lint && npm run test:run && npm run build && npm run qa:routes`
Expected: всё зелёное.

- [ ] **Step 8: Commit**

```bash
git add src/lib/i18n/messages.ts src/lib/assistant/app-guide.ts CHANGELOG.md src/lib/whats-new.ts qa/decisions.md scripts/check-real-hoyer-invoice.mjs
git commit -m "docs(fuel): тексты, справочник и заметка о загрузке счёта Hoyer"
```
