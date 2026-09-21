import { describe, it, expect } from "vitest";
import { buildBriefingDocument, signatureImageKey, type NachweisData, type NachweisParticipant } from "./export-server";

const participant = (over: Partial<NachweisParticipant> = {}): NachweisParticipant => ({
  id: "p1",
  employee_name: "Ion Popescu",
  employee_code: "K-14",
  job_role: "driver",
  status: "signed",
  signed_at: "2026-09-17T08:30:00Z",
  confirm_locale: "ro",
  cycle_months: 12,
  absent_reason: null,
  void_reason: null,
  signatureKey: signatureImageKey("p1"),
  ...over,
});

const data = (over: Partial<NachweisData> = {}): NachweisData => ({
  company: "GLS Pilot GmbH",
  briefing: {
    id: "b1",
    category: "arbeitsschutz",
    title: "Годовой инструктаж 2026",
    content_summary: "Осмотр перед выездом, крепление груза",
    briefing_date: "2026-09-17",
    duration_minutes: 45,
    instructor_name: "Ruslan Chirtoaca",
    instructor_role: "Geschäftsführer",
    job_roles: ["driver"],
    hire_employee_id: null,
    material_name: "unterweisung-2026.pdf",
    delivery_mode: "praesenz",
    comprehension_checked: true,
    comprehension_note: "",
    questions_logged: true,
    status: "closed",
    closed_at: "2026-09-17T09:00:00Z",
    annulled_at: null,
    annul_reason: null,
    ...over.briefing,
  },
  participants: over.participants ?? [participant()],
  generatedAt: "2026-09-17T10:00:00Z",
  timeZone: "Europe/Berlin",
  ...over,
});

function sectionIds(doc: ReturnType<typeof buildBriefingDocument>): string[] {
  return doc.sections.map((s) => s.id);
}

describe("buildBriefingDocument", () => {
  it("шапка несёт то, что требует образец Nachweis: дату, продолжительность, должности, инструктирующего", () => {
    const doc = buildBriefingDocument(data(), "ru");
    const labels = doc.summary.facts.map((f) => f.label);
    expect(doc.company).toBe("GLS Pilot GmbH");
    // Дата — в формате локали, а не ISO: документ читает человек, а не машина.
    expect(doc.period).toBe("17.09.2026");
    expect(labels).toContain("Дата");
    expect(labels).toContain("Продолжительность, минут");
    expect(labels).toContain("Должности");
    expect(labels).toContain("Кто проводит");
    // Имя файла материала печатается: проверяющий должен знать, по чему учили.
    expect(doc.summary.facts.find((f) => f.value === "unterweisung-2026.pdf")).toBeDefined();
  });

  it("материал из библиотеки печатается с редакцией образца, свой — без неё", () => {
    // Решение владельца: проверяющий должен видеть, по КАКОЙ редакции бланка
    // инструктировали, а не только как назывался файл. «Vorlage» и «Stand» не
    // переводим — строка одна и та же на любом языке ведомости (глоссарий).
    const fromLibrary = buildBriefingDocument(
      data({
        briefing: { ...data().briefing, material_template_version: "2026.1" },
      }),
      "ru",
    );
    expect(
      fromLibrary.summary.facts.find((f) =>
        f.value === "unterweisung-2026.pdf · Vorlage KEPwise, Stand 2026.1",
      ),
    ).toBeDefined();

    const own = buildBriefingDocument(data(), "ru");
    expect(own.summary.facts.some((f) => String(f.value).includes("Vorlage KEPwise"))).toBe(false);

    // Копия образца называется уже по-немецки и с редакцией внутри имени —
    // приписка повторила бы «Stand 2026.1» второй раз (ревью 20.09).
    const copy = buildBriefingDocument(
      data({
        briefing: {
          ...data().briefing,
          material_name: "Gesamtunterweisung Paketzustellung — Vorlage KEPwise (RU), Stand 2026.1",
          material_template_version: "2026.1",
        },
      }),
      "ru",
    );
    const material = copy.summary.facts.find((f) =>
      String(f.value).includes("Vorlage KEPwise"),
    );
    expect(material?.value).toBe(
      "Gesamtunterweisung Paketzustellung — Vorlage KEPwise (RU), Stand 2026.1",
    );
  });

  it("аннулированная ведомость говорит это ПЕРВЫМ разделом и не выглядит действующей", () => {
    const doc = buildBriefingDocument(
      data({
        briefing: {
          ...data().briefing,
          status: "annulled",
          annulled_at: "2026-09-18T07:00:00Z",
          annul_reason: "не та дата",
        },
      }),
      "ru",
    );
    expect(sectionIds(doc)[0]).toBe("annulled");
    const note = doc.sections[0].blocks[0];
    expect(note.kind).toBe("note");
    expect(note.kind === "note" && note.text).toContain("не та дата");
    expect(note.kind === "note" && note.text).toContain("недействительна");
  });

  it("аннулирование видно на ТИТУЛЬНОЙ странице, а не только во втором разделе", () => {
    // Раздела недостаточно: первый лист и есть то, что смотрит проверяющий, —
    // документ без плашки на титуле выглядит действующим (§ 8 спека).
    const doc = buildBriefingDocument(
      data({
        briefing: {
          ...data().briefing,
          status: "annulled",
          annulled_at: "2026-09-18T07:00:00Z",
          annul_reason: "не та дата",
        },
      }),
      "ru",
    );
    expect(doc.summary.tiles).toHaveLength(1);
    expect(doc.summary.tiles[0].tone).toBe("alert");
    expect(doc.summary.tiles[0].value).toBe("18.09.2026");
    expect(doc.summary.tiles[0].note).toBe("не та дата");
  });

  it("без продолжительности строки в документе нет, а не «0 минут»", () => {
    // Поля продолжительности в форме больше нет (156). Напечатать здесь число
    // за человека — вписать в документ для надзора факт, которого никто не
    // подтверждал; пустая строка честнее.
    const doc = buildBriefingDocument(
      data({ briefing: { ...data().briefing, duration_minutes: null } }),
      "ru",
    );
    expect(doc.summary.facts.map((f) => f.label)).not.toContain("Продолжительность, минут");
    // Дата остаётся: она и есть ответ на вопрос «когда провели».
    expect(doc.summary.facts.map((f) => f.label)).toContain("Дата");
  });

  it("действующая ведомость плашек на титуле не несёт", () => {
    expect(buildBriefingDocument(data(), "ru").summary.tiles).toEqual([]);
  });

  it("обычная ведомость объясняет охват должностями, приёмная — одним человеком", () => {
    // Строка охвата — не украшение: она говорит проверяющему, по какому правилу
    // список полон. У ведомости на одного новичка обычный текст («все, кто
    // работал в эту дату с такими должностями») превращается в письменное
    // утверждение, которое опровергается соседним документом той же фирмы.
    const scopeOf = (doc: ReturnType<typeof buildBriefingDocument>) => {
      const roster = doc.sections.find((s) => s.id === "roster")!;
      const note = roster.blocks[0];
      return note.kind === "note" ? note.text : "";
    };

    expect(scopeOf(buildBriefingDocument(data(), "ru"))).toContain("все, кто работал");

    const hire = buildBriefingDocument(
      data({ briefing: { ...data().briefing, hire_employee_id: "e1" } }),
      "ru",
    );
    expect(scopeOf(hire)).toContain("при приёме на работу");
    expect(scopeOf(hire)).not.toContain("все, кто работал");
  });

  it("подпись позже даты инструктажа помечается, иначе расхождение дат выглядит подделкой", () => {
    const doc = buildBriefingDocument(
      data({ participants: [participant({ signed_at: "2026-10-08T06:00:00Z" })] }),
      "ru",
    );
    const table = doc.sections.find((s) => s.id === "roster")!.blocks.find((b) => b.kind === "table");
    expect(table?.kind).toBe("table");
    const cell = table?.kind === "table" ? String(table.rows[0][4]) : "";
    expect(cell).toContain("подписано позже: 08.10.2026");
  });

  it("подпись в день инструктажа пометки не получает", () => {
    const doc = buildBriefingDocument(data(), "ru");
    const table = doc.sections.find((s) => s.id === "roster")!.blocks.find((b) => b.kind === "table");
    const cell = table?.kind === "table" ? String(table.rows[0][4]) : "";
    expect(cell).not.toContain("подписано позже");
  });

  it("дата подписи — по часовому поясу фирмы, а не по UTC", () => {
    // 22:30 UTC — это 00:30 следующего дня по Берлину. Нарезка ISO-строки дала бы
    // день инструктажа и промолчала бы о переносе; в документе для проверки это
    // расхождение с базой, которое объяснять придётся человеку.
    const doc = buildBriefingDocument(
      data({ participants: [participant({ signed_at: "2026-09-17T22:30:00Z" })] }),
      "ru",
    );
    const table = doc.sections.find((s) => s.id === "roster")!.blocks.find((b) => b.kind === "table");
    const cell = table?.kind === "table" ? String(table.rows[0][4]) : "";
    expect(cell).toContain("18.09.2026, 00:30");
    expect(cell).toContain("подписано позже: 18.09.2026");
  });

  it("отменённая подпись не попадает в ведомость, но попадает в «Исправления» с причиной", () => {
    const doc = buildBriefingDocument(
      data({
        participants: [
          participant({ id: "p1", status: "voided", void_reason: "тапнул не того", signatureKey: null }),
          participant({ id: "p2", employee_name: "Dan Enache", signatureKey: signatureImageKey("p2") }),
        ],
      }),
      "ru",
    );
    const roster = doc.sections.find((s) => s.id === "roster")!.blocks.find((b) => b.kind === "table");
    const names = roster?.kind === "table" ? roster.rows.map((r) => String(r[0])) : [];
    expect(names).toEqual(["Dan Enache"]);

    const corrections = doc.sections.find((s) => s.id === "corrections");
    expect(corrections).toBeDefined();
    const table = corrections!.blocks.find((b) => b.kind === "table");
    expect(table?.kind === "table" && String(table.rows[0][2])).toBe("тапнул не того");
  });

  it("раздела «Исправления» нет, когда ничего не правили", () => {
    expect(sectionIds(buildBriefingDocument(data(), "ru"))).not.toContain("corrections");
  });

  it("строка охвата говорит, по какому правилу список полон", () => {
    const doc = buildBriefingDocument(
      data({ participants: [participant(), participant({ id: "p2", employee_name: "Dan Enache" })] }),
      "ru",
    );
    const note = doc.sections.find((s) => s.id === "roster")!.blocks[0];
    expect(note.kind === "note" && note.text).toContain("2 человек");
    expect(note.kind === "note" && note.text).toContain("17.09.2026");
    expect(note.kind === "note" && note.text).toContain("Водитель");
  });

  it("несовершеннолетний помечен полугодовым циклом со ссылкой на норму", () => {
    const doc = buildBriefingDocument(data({ participants: [participant({ cycle_months: 6 })] }), "ru");
    const table = doc.sections.find((s) => s.id === "roster")!.blocks.find((b) => b.kind === "table");
    const cell = table?.kind === "table" ? String(table.rows[0][3]) : "";
    expect(cell).toContain("JArbSchG");
  });

  it("подписи идут картинками по ключу строки участника, а не по сотруднику", () => {
    const doc = buildBriefingDocument(data(), "ru");
    const images = doc.sections.find((s) => s.id === "signatures")!.blocks.find((b) => b.kind === "images");
    // Двоеточие, а не дефис: рендерер отчётов берёт вид картинки из части ключа
    // до двоеточия. С `sig-p1` подпись попадала в ветку фотографии и печаталась
    // в рамке 4:3 с обрезкой по краям. Менять разделитель нельзя.
    expect(images?.kind === "images" && images.images[0].key).toBe("sig:p1");
  });

  it("без подписей раздел не пустой, а объясняет себя", () => {
    const doc = buildBriefingDocument(
      data({ participants: [participant({ status: "absent", signatureKey: null, signed_at: null })] }),
      "ru",
    );
    const block = doc.sections.find((s) => s.id === "signatures")!.blocks[0];
    expect(block.kind).toBe("note");
  });

  it("не приложенная картинка объявляется вслух и человек остаётся в разделе подписей", () => {
    // Файл подписи не скачался. Пропустить строку значило бы отдать документ, в
    // составе которого стоит «Подписал» со временем, а подписи нет и ничто на
    // это не указывает — такой Nachweis выглядит полным.
    const doc = buildBriefingDocument(data({ missingSignatures: 1 }), "ru");
    const blocks = doc.sections.find((s) => s.id === "signatures")!.blocks;
    expect(blocks[0].kind).toBe("note");
    expect(blocks[0].kind === "note" && blocks[0].text).toContain("1");
    expect(blocks[0].kind === "note" && blocks[0].text).toContain("неполный");
    const images = blocks.find((b) => b.kind === "images");
    expect(images?.kind === "images" && images.images[0].key).toBe("sig:p1");
    expect(images?.kind === "images" && images.images[0].caption).toContain("Ion Popescu");
  });

  it("бумажный скан в PDF не печатается картинкой, но объявлен пометкой", () => {
    // PDF картинкой не является: раньше роут объявлял любой файл подписи как PNG,
    // и на таком скане рендерер падал — ведомость не выгружалась ВООБЩЕ. Теперь
    // скан остаётся в системе, а документ говорит, сколько таких и где искать.
    const doc = buildBriefingDocument(
      data({ participants: [participant({ status: "paper", signatureKey: null })], paperPdfScans: 1 }),
      "ru",
    );
    const blocks = doc.sections.find((s) => s.id === "signatures")!.blocks;
    const notes = blocks.filter((b) => b.kind === "note");
    // Ровно одна пометка: «подписей нет» здесь было бы неправдой — они есть.
    expect(notes).toHaveLength(1);
    expect(notes[0].kind === "note" && notes[0].text).toContain("PDF");
    expect(blocks.some((b) => b.kind === "images")).toBe(false);
  });
});
