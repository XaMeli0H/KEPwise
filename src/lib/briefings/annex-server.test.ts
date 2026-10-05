// @vitest-environment node
import { describe, it, expect } from "vitest";
import sharp from "sharp";
import { PDFDocument, degrees } from "pdf-lib";
import {
  appendAnnexes,
  isReadablePdf,
  planAnnexes,
  prepareScanImage,
  wrapText,
  type AnnexPage,
  type AnnexRow,
} from "./annex-server";
import { buildAnnexText } from "./export-server";

const row = (id: string, over: Partial<AnnexRow> = {}): AnnexRow => ({
  id,
  employee_name: `Name ${id}`,
  employee_code: null,
  status: "paper",
  signature_path: `org/briefing/b1/paper-${id}.jpg`,
  ...over,
});

describe("planAnnexes", () => {
  it("номера — по порядку ведомости, один номер на файл; не бумага приложений не получает", () => {
    const sheet = "org/briefing/b1/sheet/list.pdf";
    const plan = planAnnexes(
      [
        row("a", { status: "signed", signature_path: "org/briefing/b1/a.png" }),
        row("b"),
        row("c", { signature_path: sheet }),
        row("d", { signature_path: sheet }),
        row("e", { signature_path: null }),
      ],
      [],
      (p) => p,
    );
    expect(plan.items.map((i) => [i.no, i.people.map((p) => p.id)])).toEqual([
      [1, ["b"]],
      [2, ["c", "d"]],
    ]);
    expect(plan.byParticipant.get("a")).toBeUndefined();
    expect(plan.byParticipant.get("d")).toBe(2);
    expect(plan.byParticipant.get("e")).toBeUndefined();
  });

  it("одинаковые файлы под разными путями (лист, загруженный на каждого до 200) — одно приложение", () => {
    const plan = planAnnexes([row("a"), row("b"), row("c")], [], (p) => (p.includes("paper-c") ? "h2" : "h1"));
    expect(plan.items).toHaveLength(2);
    expect(plan.items[0].people.map((p) => p.id)).toEqual(["a", "b"]);
    expect(plan.byParticipant.get("c")).toBe(2);
  });

  it("отменённая подпись на том же листе — в шапке с пометкой; со своим файлом — без приложения", () => {
    const sheet = "org/briefing/b1/sheet/list.jpg";
    const plan = planAnnexes(
      [row("a", { signature_path: sheet })],
      [
        row("v1", { status: "voided", signature_path: sheet }),
        row("v2", { status: "voided", signature_path: "org/briefing/b1/paper-v2.jpg" }),
      ],
      (p) => p,
    );
    expect(plan.items).toHaveLength(1);
    expect(plan.items[0].revoked.map((r) => r.id)).toEqual(["v1"]);
  });
});

describe("wrapText", () => {
  const measure = (s: string) => s.length;
  it("переносит по словам и обрезает с многоточием сверх предела строк", () => {
    expect(wrapText("aa bb cc dd", 5, measure)).toEqual(["aa bb", "cc dd"]);
    const cut = wrapText("aa bb cc dd ee ff", 5, measure, 2);
    expect(cut).toHaveLength(2);
    expect(cut[1].endsWith("…")).toBe(true);
  });
});

describe("prepareScanImage", () => {
  it("поворачивает по EXIF и уменьшает до 2000 px по длинной стороне", async () => {
    // Снято телефоном «боком»: пиксели 3000×1000, EXIF 6 — на экране портрет.
    const raw = await sharp({ create: { width: 3000, height: 1000, channels: 3, background: "#ddd" } })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    const out = await prepareScanImage(raw);
    expect(out.width).toBeLessThan(out.height);
    expect(Math.max(out.width, out.height)).toBe(2000);
    expect((await sharp(out.data).metadata()).format).toBe("jpeg");
  });

  it("прозрачный PNG ложится на белое, а не на чёрное", async () => {
    const png = await sharp({ create: { width: 40, height: 40, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .png()
      .toBuffer();
    const out = await prepareScanImage(png);
    const { data } = await sharp(out.data).raw().toBuffer({ resolveWithObject: true });
    expect(data[0]).toBeGreaterThan(240);
  });
});

describe("isReadablePdf", () => {
  it("настоящий PDF — да; мусор с заголовком %PDF — нет", async () => {
    const doc = await PDFDocument.create();
    doc.addPage().drawText("x");
    expect(await isReadablePdf(await doc.save())).toBe(true);
    // Одни пустые страницы — вклеивать нечего.
    const empty = await PDFDocument.create();
    empty.addPage();
    expect(await isReadablePdf(await empty.save())).toBe(false);
    expect(await isReadablePdf(Buffer.from("%PDF-1.7\nnot really a pdf"))).toBe(false);
  });
});

describe("appendAnnexes", () => {
  const page = (no: number, content: AnnexPage["content"]): AnnexPage => ({
    no,
    title: `Anlage ${no} · Papierunterschrift`,
    lines: ["Unterweisung: Test · 28.09.2026", "Beschäftigte/r: Țurcan Mihail · K-35"],
    alert: null,
    note: "Darstellung angepasst.",
    content,
    footerLeft: "KEPwise · Test",
    footerRight: (k, m) => `Anlage ${no} · Blatt ${k} von ${m}`,
  });

  it("фото — страница, PDF — его страницы с учётом /Rotate, невклеиваемое — страница-объяснение", async () => {
    const main = await PDFDocument.create();
    main.addPage();
    const photo = await prepareScanImage(
      await sharp({ create: { width: 800, height: 1100, channels: 3, background: "#eee" } }).jpeg().toBuffer(),
    );
    const scan = await PDFDocument.create();
    scan.addPage([595, 842]).drawText("Blatt 1", { x: 50, y: 700 });
    const turned = scan.addPage([595, 842]);
    turned.drawText("Blatt 2", { x: 50, y: 700 });
    turned.setRotation(degrees(90));
    // Только пустые страницы (без потока содержимого): вклеить нечего — объяснение вместо падения.
    const blank = await PDFDocument.create();
    blank.addPage();
    // Скан с пустой страницей среди настоящих (оборот при двусторонней
    // съёмке): файл вклеивается, пустая страница — пустой рамкой.
    const mixed = await PDFDocument.create();
    mixed.addPage().drawText("Blatt 1", { x: 50, y: 700 });
    mixed.addPage();
    const out = await appendAnnexes(
      Buffer.from(await main.save()),
      [
        page(2, { kind: "pdf", data: Buffer.from(await scan.save()) }),
        page(1, { kind: "image", ...photo }),
        page(3, { kind: "text", text: "Die Datei liegt im System." }),
        page(4, { kind: "pdf", data: Buffer.from("%PDF-1.7 broken") }),
        page(5, { kind: "pdf", data: Buffer.from(await blank.save()) }),
        page(6, { kind: "pdf", data: Buffer.from(await mixed.save()) }),
      ],
      "fallback",
    );
    const doc = await PDFDocument.load(out);
    // 1 основная + 1 фото + 2 страницы PDF + объяснение + битый и пустой PDF → объяснения
    // + смешанный PDF своими двумя страницами.
    expect(doc.getPageCount()).toBe(9);
    const sizes = doc.getPages().map((p) => p.getSize());
    // Повёрнутая страница скана в просмотрщике альбомная — и лист приложения тоже.
    expect(sizes[3].width).toBeGreaterThan(sizes[3].height);
    expect(sizes[2].width).toBeLessThan(sizes[2].height);
  });

  it("без приложений документ не трогается", async () => {
    const main = Buffer.from("not touched");
    expect(await appendAnnexes(main, [], "x")).toBe(main);
  });
});

describe("buildAnnexText", () => {
  const base = {
    no: 3,
    people: [{ employee_name: "Selivestru Vadim", employee_code: "K-27", signed_at: "2026-09-28T16:42:00Z" }],
    revoked: [],
    hash: "ab".repeat(32),
    kind: "image" as const,
    exportId: "exp-1",
    briefing: {
      title: "Jährliche Unterweisung",
      briefing_date: "2026-09-28",
      status: "closed" as const,
      annulled_at: null,
      annul_reason: null,
    },
    timeZone: "Europe/Berlin",
  };

  it("шапка: инструктаж, человек, загрузка, хеш, Dok-ID; пояснение про показ", () => {
    const text = buildAnnexText(base, "de");
    expect(text.title).toBe("Anlage 3 · Papierunterschrift");
    expect(text.lines).toEqual([
      "Unterweisung: Jährliche Unterweisung · 28.09.2026",
      "Beschäftigte/r: Selivestru Vadim · K-27",
      expect.stringContaining("Hochgeladen: 28.09.2026"),
      `SHA-256 der Originaldatei: ${"ab".repeat(32)}`,
      "Dokument-ID: exp-1",
    ]);
    expect(text.lines[2]).toContain("18:42");
    expect(text.alert).toBeNull();
    expect(text.note).toContain("Originaldatei ist unverändert");
  });

  it("лист: все люди и отменённые с пометкой; аннулированная ведомость — тревогой", () => {
    const text = buildAnnexText(
      {
        ...base,
        people: [...base.people, { employee_name: "Rusu Petru", employee_code: null, signed_at: "2026-09-28T16:42:00Z" }],
        revoked: [{ employee_name: "Popa Ion", employee_code: null }],
        kind: "pdf",
        briefing: { ...base.briefing, status: "annulled", annulled_at: "2026-10-01T08:00:00Z", annul_reason: "falsches Datum" },
      },
      "de",
    );
    expect(text.lines[1]).toBe("Unterschriftenliste, 2 Personen: Selivestru Vadim, Rusu Petru, Popa Ion (widerrufen)");
    expect(text.alert).toContain("falsches Datum");
    expect(text.note).toContain("unverändert eingefügt");
  });

  it("файла в документе нет — пояснения про контраст нет", () => {
    expect(buildAnnexText({ ...base, kind: "none" }, "de").note).toBe("");
  });
});
