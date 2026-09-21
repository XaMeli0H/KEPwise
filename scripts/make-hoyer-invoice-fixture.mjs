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
