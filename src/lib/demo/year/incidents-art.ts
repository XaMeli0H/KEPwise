// src/lib/demo/year/incidents-art.ts — картинки и документы части «incidents»: письма органов,
// платёжные квитанции, заглушки снимков ДТП и бланк Unfallbericht.
//
// Зачем отдельный файл: основной файл части описывает ДАННЫЕ (что случилось с каким штрафом),
// а здесь — как эти данные выглядят на бумаге. Письма рисуем SVG → JPEG (как скан с телефона):
// настоящих сканов у выдуманной фирмы нет, а пустая карточка штрафа читается как «файлы тут не
// прикладывают». Текст в SVG переводим в контуры (svgForRaster): на функции Vercel нет системных
// шрифтов, и librsvg нарисовал бы пустые места вместо букв.
import sharp from "sharp";
import { svgForRaster } from "@/lib/reports/image-prep";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const FONT = "DejaVu Sans, Helvetica, Arial, sans-serif";

/** Перенос по ширине: у sans-serif средний знак ≈ 0,52 кегля — для бумажного письма хватает. */
function wrap(text: string, size: number, maxWidth: number): string[] {
  const per = Math.floor(maxWidth / (size * 0.52));
  const out: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    if ((line + " " + word).trim().length > per) {
      if (line) out.push(line);
      line = word;
    } else line = (line + " " + word).trim();
  }
  if (line) out.push(line);
  return out;
}

async function toJpeg(svg: string, quality = 74): Promise<Buffer> {
  return sharp(Buffer.from(svgForRaster(svg))).jpeg({ quality }).toBuffer();
}

// ── Письма органов ───────────────────────────────────────────────────────────

export type LetterKind = "verwarnung" | "anhoerung" | "bescheid" | "einspruch" | "antwort";

export interface FineLetterInput {
  kind: LetterKind;
  authority: string;
  caseNumber: string;
  /** Дата письма, уже отформатированная DD.MM.YYYY. */
  letterDate: string;
  company: string;
  plate: string;
  offence: string;
  occurred: string;
  location: string;
  amount: number | null;
  /** «bis 17.11.2026» и т. п. */
  deadline: string | null;
  speedLine: string | null;
  driverName: string | null;
}

const eur = (n: number) => `${n.toFixed(2).replace(".", ",")} EUR`;

const SUBJECT: Record<LetterKind, string> = {
  verwarnung: "Verwarnung mit Verwarnungsgeld",
  anhoerung: "Anhörung zu einer Ordnungswidrigkeit",
  bescheid: "Bußgeldbescheid",
  einspruch: "Einspruch gegen den Bußgeldbescheid",
  antwort: "Benennung des Fahrers / Antwort auf Anhörung",
};

/** Скан письма A4 (900×1273): шапка органа, номер дела, суть, сумма, срок, реквизиты. */
export function fineLetterJpeg(l: FineLetterInput): Promise<Buffer> {
  const out = l.kind === "einspruch" || l.kind === "antwort";
  const sender = out ? l.company : l.authority;
  const rcpt = out ? l.authority : l.company;
  const rows: string[] = [];
  let y = 470;
  const text = (s: string, size = 25, bold = false, x = 80, fill = "#222") => {
    for (const line of wrap(s, size, 900 - x - 70)) {
      rows.push(`<text x="${x}" y="${y}" font-family="${FONT}" font-size="${size}" ${bold ? 'font-weight="700"' : ""} fill="${fill}">${esc(line)}</text>`);
      y += size * 1.5;
    }
  };
  const gap = (n = 14) => (y += n);

  if (out) {
    text("Sehr geehrte Damen und Herren,");
    gap();
    text(
      l.kind === "einspruch"
        ? `gegen den oben bezeichneten Bescheid legen wir fristgerecht Einspruch ein. Wir bitten um Akteneinsicht und um Übersendung des Messprotokolls und der Beweisfotos.`
        : `zu dem Vorwurf vom ${l.occurred} (${l.offence}) teilen wir mit, dass das Fahrzeug ${l.plate} zum Tatzeitpunkt ${l.driverName ? `von ${l.driverName} geführt wurde. Wir bitten, das Verfahren gegen den Fahrer zu führen.` : "nicht eindeutig einer Person zugeordnet werden kann. Der Fahrer ist nicht feststellbar."}`,
    );
    gap();
    text("Mit freundlichen Grüßen");
    text(`${l.company}, Disposition`);
  } else {
    text("Sehr geehrte Damen und Herren,");
    gap();
    text(
      l.kind === "bescheid"
        ? `gegen Sie als Halter / Betroffenen wird wegen einer Ordnungswidrigkeit im Straßenverkehr folgende Geldbuße festgesetzt:`
        : l.kind === "anhoerung"
          ? `Ihnen wird zur Last gelegt, folgende Ordnungswidrigkeit begangen zu haben. Vor einer Entscheidung geben wir Ihnen Gelegenheit, sich zur Sache zu äußern:`
          : `Sie haben folgende geringfügige Ordnungswidrigkeit begangen. Wir erheben ein Verwarnungsgeld:`,
    );
    gap(10);
    text(`Tatvorwurf: ${l.offence}`, 25, true);
    text(`Tatzeit: ${l.occurred}`);
    text(`Tatort: ${l.location}`);
    text(`Kennzeichen: ${l.plate}`);
    if (l.speedLine) text(l.speedLine);
    gap(10);
    if (l.amount != null) text(`${l.kind === "verwarnung" ? "Verwarnungsgeld" : "Geldbuße"}: ${eur(l.amount)}`, 30, true);
    else text("Die Höhe der Geldbuße wird nach Ihrer Äußerung festgesetzt.", 25, true);
    if (l.deadline) text(l.kind === "anhoerung" ? `Äußerung bis: ${l.deadline}` : `Zahlbar bis: ${l.deadline}`, 25, true, 80, "#8a1c1c");
    gap(8);
    if (l.kind !== "anhoerung") text(`Bitte überweisen Sie den Betrag unter Angabe des Aktenzeichens an die Landeskasse (IBAN DE02 1005 0000 0190 4711 23, BIC BELADEBEXXX).`, 21, false, 80, "#444");
    else text("Bitte nutzen Sie den beiliegenden Zeugenfragebogen. Wird der Fahrer nicht benannt, kann ein Fahrtenbuch angeordnet werden.", 21, false, 80, "#444");
  }

  const stamp = !out && l.kind === "bescheid" ? `<rect x="640" y="400" width="190" height="52" rx="6" fill="none" stroke="#7a2a2a" stroke-width="3" transform="rotate(-4 735 426)"/><text x="735" y="436" text-anchor="middle" font-family="${FONT}" font-size="20" font-weight="700" fill="#7a2a2a" transform="rotate(-4 735 426)">ZUGESTELLT</text>` : "";
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1273">` +
    `<rect width="900" height="1273" fill="#f6f5f0"/><rect x="30" y="30" width="840" height="1213" fill="#fff" stroke="#dcdad2"/>` +
    `<text x="80" y="110" font-family="${FONT}" font-size="30" font-weight="700" fill="#1c2b4a">${esc(sender)}</text>` +
    `<text x="80" y="146" font-family="${FONT}" font-size="19" fill="#777">${esc(out ? "Absender" : "Berlin / Brandenburg · Ordnungswidrigkeitenverfahren")}</text>` +
    `<line x1="80" y1="168" x2="820" y2="168" stroke="#1c2b4a" stroke-width="3"/>` +
    `<text x="80" y="232" font-family="${FONT}" font-size="17" fill="#888">${esc(sender)} · Postfach · Berlin</text>` +
    `<text x="80" y="268" font-family="${FONT}" font-size="25" fill="#222">${esc(rcpt)}</text>` +
    `<text x="80" y="300" font-family="${FONT}" font-size="25" fill="#222">Disposition / Fuhrparkleitung</text>` +
    `<text x="820" y="268" text-anchor="end" font-family="${FONT}" font-size="21" fill="#444">Aktenzeichen: ${esc(l.caseNumber)}</text>` +
    `<text x="820" y="300" text-anchor="end" font-family="${FONT}" font-size="21" fill="#444">Datum: ${esc(l.letterDate)}</text>` +
    `<text x="80" y="402" font-family="${FONT}" font-size="30" font-weight="700" fill="#111">${esc(SUBJECT[l.kind])}</text>` +
    `<line x1="80" y1="420" x2="560" y2="420" stroke="#bbb"/>` +
    stamp +
    rows.join("") +
    `<text x="450" y="1215" text-anchor="middle" font-family="${FONT}" font-size="16" fill="#aaa">Seite 1 von 1</text>` +
    `</svg>`;
  return toJpeg(svg, 70);
}

export interface ReceiptInput {
  authority: string;
  caseNumber: string;
  amount: number;
  /** DD.MM.YYYY. */
  paidOn: string;
  company: string;
}

/** Квитанция об оплате: фирма оплатила и приложила подтверждение банка. */
export function fineReceiptJpeg(r: ReceiptInput): Promise<Buffer> {
  const line = (y: number, k: string, v: string, bold = false) =>
    `<text x="70" y="${y}" font-family="${FONT}" font-size="22" fill="#777">${esc(k)}</text>` +
    `<text x="380" y="${y}" font-family="${FONT}" font-size="25" ${bold ? 'font-weight="700"' : ""} fill="#1b1b1b">${esc(v)}</text>`;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="760">` +
    `<rect width="900" height="760" fill="#eef1f5"/><rect x="26" y="26" width="848" height="708" rx="18" fill="#fff"/>` +
    `<rect x="26" y="26" width="848" height="92" rx="18" fill="#0f5fa8"/><rect x="26" y="96" width="848" height="22" fill="#0f5fa8"/>` +
    `<text x="70" y="86" font-family="${FONT}" font-size="34" font-weight="700" fill="#fff">Überweisung ausgeführt</text>` +
    line(200, "Auftraggeber", r.company) +
    line(250, "Empfänger", r.authority) +
    line(300, "IBAN", "DE02 1005 0000 0190 4711 23") +
    line(350, "Verwendungszweck", `Aktenzeichen ${r.caseNumber}`) +
    line(400, "Ausführungsdatum", r.paidOn) +
    `<line x1="70" y1="440" x2="830" y2="440" stroke="#e1e4ea"/>` +
    line(510, "Betrag", eur(r.amount), true) +
    `<rect x="70" y="580" width="250" height="60" rx="10" fill="#e5f4e9"/>` +
    `<text x="195" y="619" text-anchor="middle" font-family="${FONT}" font-size="24" font-weight="700" fill="#1d7a3c">AUSGEFÜHRT</text>` +
    `</svg>`;
  return toJpeg(svg, 72);
}

// ── Снимки ДТП (заглушки, пока владелец не дал настоящие) ────────────────────

export type PhotoArt = "scene" | "own" | "other" | "plate" | "signs";

export interface AccidentPhotoSpec {
  art: PhotoArt;
  label: string;
  sub: string;
}

const ART: Record<PhotoArt, { from: string; to: string; art: string }> = {
  scene: {
    from: "#c9d6e3",
    to: "#6b7684",
    art:
      `<path d="M0 560 L1200 520 L1200 1000 L0 1000 Z" fill="#4a525c"/>` +
      `<path d="M520 520 L700 520 L940 1000 L260 1000 Z" fill="#535b66"/>` +
      `<path d="M0 700 L1200 660" stroke="#f2f2f2" stroke-width="10" stroke-dasharray="60 40"/>` +
      `<rect x="930" y="300" width="12" height="260" fill="#8d96a0"/>` +
      `<circle cx="936" cy="290" r="54" fill="#fff" stroke="#c8352e" stroke-width="16"/>`,
  },
  own: {
    from: "#dfe9f3",
    to: "#9fb4c8",
    art:
      `<path d="M0 700 L1200 700 L1200 1000 L0 1000 Z" fill="#7f8a95"/>` +
      `<path d="M170 640 L170 470 Q172 430 220 420 L330 410 L420 300 Q440 280 480 280 L1010 280 Q1050 280 1052 320 L1056 640 Z" fill="#f4f6f8" stroke="#3a4552" stroke-width="6"/>` +
      `<path d="M350 410 L430 318 L520 318 L520 410 Z" fill="#9ab3c9" stroke="#3a4552" stroke-width="4"/>` +
      `<circle cx="320" cy="650" r="62" fill="#2b3138"/><circle cx="320" cy="650" r="26" fill="#9aa3ad"/>` +
      `<circle cx="900" cy="650" r="62" fill="#2b3138"/><circle cx="900" cy="650" r="26" fill="#9aa3ad"/>` +
      `<path d="M200 470 Q240 500 230 540 Q260 520 300 560" stroke="#c8352e" stroke-width="7" fill="none"/>` +
      `<circle cx="250" cy="520" r="70" fill="none" stroke="#e4a33a" stroke-width="6" stroke-dasharray="14 10"/>`,
  },
  other: {
    from: "#f3e6d8",
    to: "#c3a68a",
    art:
      `<path d="M0 700 L1200 700 L1200 1000 L0 1000 Z" fill="#8a8178"/>` +
      `<path d="M220 640 L220 520 Q225 490 270 480 L400 460 L500 370 Q520 352 560 352 L780 352 Q815 352 840 380 L920 470 L990 486 Q1020 494 1020 530 L1020 640 Z" fill="#5a7da6" stroke="#2c3b4d" stroke-width="6"/>` +
      `<path d="M520 390 L560 372 L660 372 L660 460 L450 460 Z M690 372 L780 372 Q800 372 815 390 L880 460 L690 460 Z" fill="#c5d6e6" stroke="#2c3b4d" stroke-width="4"/>` +
      `<circle cx="360" cy="650" r="58" fill="#2b3138"/><circle cx="360" cy="650" r="24" fill="#9aa3ad"/>` +
      `<circle cx="870" cy="650" r="58" fill="#2b3138"/><circle cx="870" cy="650" r="24" fill="#9aa3ad"/>` +
      `<circle cx="975" cy="540" r="62" fill="none" stroke="#e4a33a" stroke-width="6" stroke-dasharray="14 10"/>`,
  },
  plate: {
    from: "#e6e3da",
    to: "#9a9485",
    art:
      `<rect x="210" y="330" width="780" height="190" rx="22" fill="#f8f8f4" stroke="#2a2a2a" stroke-width="10"/>` +
      `<rect x="210" y="330" width="86" height="190" rx="18" fill="#1d4fa0"/>` +
      `<text x="640" y="470" text-anchor="middle" font-family="${FONT}" font-size="120" font-weight="700" fill="#1a1a1a">B-KL 4412</text>`,
  },
  signs: {
    from: "#d6e4d0",
    to: "#7c8f74",
    art:
      `<rect x="590" y="300" width="20" height="380" fill="#8d96a0"/>` +
      `<path d="M600 140 L760 300 L600 460 L440 300 Z" fill="#f2c200" stroke="#fff" stroke-width="14"/>` +
      `<path d="M600 190 L710 300 L600 410 L490 300 Z" fill="#fff"/>`,
  },
};

export function accidentPhotoJpeg(p: AccidentPhotoSpec): Promise<Buffer> {
  const a = { ...ART[p.art], art: p.art === "plate" ? ART.plate.art.replace("B-KL 4412", esc(p.sub)) : ART[p.art].art };
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="0.4" y2="1"><stop offset="0" stop-color="${a.from}"/><stop offset="1" stop-color="${a.to}"/></linearGradient></defs>` +
    `<rect width="1200" height="900" fill="url(#g)"/><g transform="translate(0,-70)">${a.art}</g>` +
    `<rect x="36" y="690" rx="22" width="${Math.min(1128, Math.max(40 * p.label.length, 21 * p.sub.length) + 90)}" height="174" fill="#000" fill-opacity="0.55"/>` +
    `<text x="76" y="776" font-family="${FONT}" font-size="72" font-weight="700" fill="#fff">${esc(p.label)}</text>` +
    `<text x="76" y="834" font-family="${FONT}" font-size="38" fill="#e8e8e8">${esc(p.sub)}</text>` +
    `<text x="1160" y="70" text-anchor="end" font-family="${FONT}" font-size="34" fill="#fff" fill-opacity="0.85">Demo-Foto</text>` +
    `</svg>`;
  return toJpeg(svg, 72);
}
