import { describe, it, expect } from "vitest";
import { buildBriefingDocument, signatureImageKey, type NachweisData, type NachweisParticipant } from "./export-server";
import { isImageCell, type ImageCell } from "@/lib/reports/document";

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

type Doc = ReturnType<typeof buildBriefingDocument>;

/** Ведомость: Nr. · Name, Vorname · Datum · Unterschrift (бланк фирмы). */
const COL = { no: 0, name: 1, date: 2, signature: 3 } as const;

function rosterTable(doc: Doc) {
  const block = doc.sections.find((s) => s.id === "roster")!.blocks.find((b) => b.kind === "table");
  if (block?.kind !== "table") throw new Error("в разделе состава нет таблицы");
  return block;
}

/** Клетка подписи: картинка или объяснение, почему её нет. */
function signatureCell(doc: Doc, row = 0): ImageCell {
  const cell = rosterTable(doc).rows[row][COL.signature];
  if (!isImageCell(cell)) throw new Error("в колонке подписи не клетка с картинкой");
  return cell;
}

function rosterNotes(doc: Doc): string[] {
  return doc.sections
    .find((s) => s.id === "roster")!
    .blocks.filter((b) => b.kind === "note")
    .map((b) => (b.kind === "note" ? b.text : ""));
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
    const scopeOf = (doc: Doc) => rosterNotes(doc).join(" ");

    expect(scopeOf(buildBriefingDocument(data(), "ru"))).toContain("все, кто работал");

    const hire = buildBriefingDocument(
      data({ briefing: { ...data().briefing, hire_employee_id: "e1" } }),
      "ru",
    );
    expect(scopeOf(hire)).toContain("при приёме на работу");
    expect(scopeOf(hire)).not.toContain("все, кто работал");
  });

  it("поимённая ведомость говорит «выбраны поимённо», а не «все, кто работал» (находка F1)", () => {
    const scopeOf = (doc: Doc) => rosterNotes(doc).join(" ");
    const people = buildBriefingDocument(
      data({ briefing: { ...data().briefing, participant_mode: "people" } }),
      "ru",
    );
    expect(scopeOf(people)).toContain("выбраны поимённо");
    expect(scopeOf(people)).not.toContain("все, кто работал");
    // Документ для немецкого проверяющего — формулировка спека.
    const de = buildBriefingDocument(
      data({ briefing: { ...data().briefing, participant_mode: "people" } }),
      "de",
    );
    expect(scopeOf(de)).toContain("namentlich ausgewählte Beschäftigte");
  });

  it("сканы бумажных подписей — приложения в конце: пометка с диапазоном и где оригиналы", () => {
    const doc = buildBriefingDocument(
      data({ participants: [participant({ status: "paper", signatureKey: null, annex: 1 })], annexCount: 3 }),
      "ru",
    );
    const notes = doc.sections.find((s) => s.id === "signatures")!.blocks;
    // Ровно одна пометка: «подписей нет» здесь было бы неправдой — они в приложениях.
    expect(notes).toHaveLength(1);
    expect(notes[0].kind === "note" && notes[0].text).toContain("Приложения 1–3");
    expect(notes[0].kind === "note" && notes[0].text).toContain("оригиналы хранятся в компании");
  });

  it("подпись позже даты инструктажа помечается, иначе расхождение дат выглядит подделкой", () => {
    const doc = buildBriefingDocument(
      data({ participants: [participant({ signed_at: "2026-10-08T06:00:00Z" })] }),
      "ru",
    );
    expect(String(rosterTable(doc).rows[0][COL.date])).toContain("подписано позже: 08.10.2026");
  });

  it("подпись в день инструктажа пометки не получает", () => {
    const doc = buildBriefingDocument(data(), "ru");
    expect(String(rosterTable(doc).rows[0][COL.date])).not.toContain("подписано позже");
  });

  it("в колонке «Дата» стоят и дата, и время: юридически важно, когда именно подписал", () => {
    const doc = buildBriefingDocument(data(), "ru");
    // 08:30 UTC = 10:30 по Берлину.
    expect(String(rosterTable(doc).rows[0][COL.date])).toContain("17.09.2026, 10:30");
  });

  it("дата подписи — по часовому поясу фирмы, а не по UTC", () => {
    // 22:30 UTC — это 00:30 следующего дня по Берлину. Нарезка ISO-строки дала бы
    // день инструктажа и промолчала бы о переносе; в документе для проверки это
    // расхождение с базой, которое объяснять придётся человеку.
    const doc = buildBriefingDocument(
      data({ participants: [participant({ signed_at: "2026-09-17T22:30:00Z" })] }),
      "ru",
    );
    const cell = String(rosterTable(doc).rows[0][COL.date]);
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
    const names = rosterTable(doc).rows.map((r) => String(r[COL.name]));
    expect(names).toEqual(["Dan Enache · K-14"]);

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
    const notes = rosterNotes(doc).join(" ");
    expect(notes).toContain("2 человек");
    expect(notes).toContain("17.09.2026");
    expect(notes).toContain("Водитель");
  });

  it("несовершеннолетний помечен полугодовым циклом со ссылкой на норму", () => {
    // Колонок у бланка четыре, и отдельной колонки «Статус» больше нет: пометка
    // про человека стоит рядом с его именем.
    const doc = buildBriefingDocument(data({ participants: [participant({ cycle_months: 6 })] }), "ru");
    expect(String(rosterTable(doc).rows[0][COL.name])).toContain("JArbSchG");
  });

  it("подпись — картинка В КЛЕТКЕ строки, по ключу участника, а не по сотруднику", () => {
    const doc = buildBriefingDocument(data(), "ru");
    // Двоеточие, а не дефис: рендерер отчётов берёт вид картинки из части ключа
    // до двоеточия. С `sig-p1` подпись попадала в ветку фотографии и печаталась
    // в рамке 4:3 с обрезкой по краям. Менять разделитель нельзя.
    expect(signatureCell(doc).image?.key).toBe("sig:p1");
    // Место под картинку задано таблицей: строка обязана вместить подпись.
    expect(rosterTable(doc).rowHeight).toBeGreaterThan(20);
    expect(rosterTable(doc).colWidths).toHaveLength(4);
  });

  it("ведомость идёт четырьмя колонками бумажного бланка и нумерует строки с единицы", () => {
    const doc = buildBriefingDocument(
      data({
        participants: [
          participant({ id: "p1", employee_name: "Vasile Marin" }),
          participant({ id: "p2", employee_name: "Andrei Stan" }),
          participant({ id: "p3", employee_name: "Ion Popescu" }),
        ],
      }),
      "ru",
    );
    const table = rosterTable(doc);
    expect(table.columns).toEqual(["№", "Фамилия, имя", "Дата", "Подпись"]);
    expect(table.rows.map((r) => String(r[COL.no]))).toEqual(["1", "2", "3"]);
    // Порядок — по фамилии: проверяющий ищет человека, которого назвал.
    expect(table.rows.map((r) => String(r[COL.name]).split(" ·")[0])).toEqual([
      "Andrei Stan",
      "Ion Popescu",
      "Vasile Marin",
    ]);
  });

  it("отменённая подпись номера не занимает — распечатка сходится и после правки", () => {
    // Иначе список перестаёт совпадать сам с собой: человек переподписал, и все
    // номера после него уехали на единицу.
    const doc = buildBriefingDocument(
      data({
        participants: [
          participant({ id: "p1", employee_name: "Andrei Stan" }),
          participant({ id: "p2", employee_name: "Dan Enache", status: "voided", void_reason: "тапнул не того", signatureKey: null }),
          participant({ id: "p3", employee_name: "Ion Popescu" }),
        ],
      }),
      "ru",
    );
    const rows = rosterTable(doc).rows;
    expect(rows.map((r) => String(r[COL.no]))).toEqual(["1", "2"]);
    expect(rows.map((r) => String(r[COL.name]).split(" ·")[0])).toEqual(["Andrei Stan", "Ion Popescu"]);
  });

  it("не подписавший виден со своей причиной, но подписью это не выглядит", () => {
    // Ни пропустить строку (список выглядел бы полным), ни оставить клетку
    // пустой (читается как «забыли приложить») нельзя.
    const doc = buildBriefingDocument(
      data({
        participants: [
          participant({ id: "p1", employee_name: "Andrei Stan", status: "absent", signatureKey: null, signed_at: null, absent_reason: "болел" }),
          participant({ id: "p2", employee_name: "Dan Enache", status: "pending", signatureKey: null, signed_at: null }),
        ],
      }),
      "ru",
    );
    const rows = rosterTable(doc).rows;
    // Оба в списке и с номерами: их ждали.
    expect(rows.map((r) => String(r[COL.no]))).toEqual(["1", "2"]);
    // Картинки нет — вместо неё состояние с причиной.
    expect(signatureCell(doc, 0).image).toBeNull();
    expect(signatureCell(doc, 0).text).toBe("Отсутствовал · болел");
    expect(signatureCell(doc, 1).image).toBeNull();
    expect(signatureCell(doc, 1).text).toBe("Не отмечен");
    // Даты подтверждения у них нет, и выдумывать её нечем.
    expect(String(rows[0][COL.date])).toBe("—");
    // Счёт внизу называет то же самое цифрой.
    expect(rosterNotes(doc).join(" ")).toContain("Подписали: 0 из 2");
  });

  it("шапка ведомости: фирма, дата, кто проводил — без депо", () => {
    // Лист с подписями отрывают и показывают отдельно — он обязан сам отвечать,
    // чей он и от какого числа. Депо не пишем (владелец 28.09): документ фирмы.
    const kv = buildBriefingDocument(data(), "ru")
      .sections.find((s) => s.id === "roster")!
      .blocks.find((b) => b.kind === "kv");
    expect(kv?.kind === "kv" && kv.rows.map((r) => r.label)).toEqual([
      "Предприятие",
      "Дата инструктажа",
      "Проводивший инструктаж",
    ]);
    expect(kv?.kind === "kv" && kv.rows[0].value).toBe("GLS Pilot GmbH");
    expect(kv?.kind === "kv" && kv.rows[2].value).toBe("Ruslan Chirtoaca · Geschäftsführer");
  });

  it("над таблицей стоит фраза о том, что подтверждает подпись, а под ней — линия инструктирующего", () => {
    const blocks = buildBriefingDocument(data(), "ru").sections.find((s) => s.id === "roster")!.blocks;
    const table = blocks.findIndex((b) => b.kind === "table");
    const sentence = blocks.findIndex((b) => b.kind === "note" && b.text.includes("Своей подписью я подтверждаю"));
    expect(sentence).toBeGreaterThan(-1);
    expect(sentence).toBeLessThan(table);
    const sign = blocks[blocks.length - 1];
    expect(sign.kind).toBe("signline");
    expect(sign.kind === "signline" && sign.label).toBe("Подпись проводившего инструктаж");
    expect(sign.kind === "signline" && sign.name).toContain("Ruslan Chirtoaca");
  });

  it("заголовок — название инструктажа, подзаголовок — «список участников», темы один раз", () => {
    const doc = buildBriefingDocument(data(), "ru");
    expect(doc.title).toBe("Годовой инструктаж 2026");
    expect(doc.subject).toContain("подтверждение подписями");
    // Темы — только строкой фактов, на всю ширину; в подзаголовке их нет.
    expect(doc.subject).not.toContain("Осмотр перед выездом");
    const topics = doc.summary.facts.filter((f) => f.value.includes("Осмотр перед выездом, крепление груза"));
    expect(topics).toHaveLength(1);
    expect(topics[0].wide).toBe(true);
  });

  it("без тем подзаголовок называет вид инструктажа", () => {
    const doc = buildBriefingDocument(data({ briefing: { ...data().briefing, content_summary: "" } }), "ru");
    expect(doc.subject).toContain(" — ");
  });

  it("без подписей документ говорит это вслух", () => {
    const doc = buildBriefingDocument(
      data({ participants: [participant({ status: "absent", signatureKey: null, signed_at: null })] }),
      "ru",
    );
    const block = doc.sections.find((s) => s.id === "signatures")!.blocks[0];
    expect(block.kind === "note" && block.text).toContain("нет подписей");
  });

  it("когда всё приложилось, отдельного раздела подписей нет — они стоят в ведомости", () => {
    expect(sectionIds(buildBriefingDocument(data(), "ru"))).not.toContain("signatures");
  });

  it("не приложенная картинка объявляется вслух, а человек остаётся строкой ведомости", () => {
    // Файл подписи не скачался. Пропустить строку значило бы отдать документ, в
    // составе которого стоит «Подписал» со временем, а подписи нет и ничто на
    // это не указывает — такой Nachweis выглядит полным.
    const doc = buildBriefingDocument(data({ missingSignatures: 1 }), "ru");
    const note = doc.sections.find((s) => s.id === "signatures")!.blocks[0];
    expect(note.kind === "note" && note.text).toContain("1");
    expect(note.kind === "note" && note.text).toContain("неполный");
    // Ключ в клетке остаётся: рендерер напечатает на месте подписи плашку.
    expect(signatureCell(doc).image?.key).toBe("sig:p1");
    expect(String(rosterTable(doc).rows[0][COL.name])).toContain("Ion Popescu");
  });

  it("бумажная подпись: в клетке ссылка на приложение, а не картинка листа", () => {
    // Лист A4, ужатый до клетки подписи, был серым пятном (05.10): теперь клетка
    // говорит, где искать, а сам лист — приложением в конце документа.
    const doc = buildBriefingDocument(
      data({ participants: [participant({ status: "paper", signatureKey: null, annex: 2 })], annexCount: 2 }),
      "de",
    );
    expect(signatureCell(doc).image).toBeNull();
    expect(signatureCell(doc).text).toBe("Auf Papier unterschrieben → Anlage 2");
  });

  it("бумажная строка без файла (старая запись) — «На бумаге», без ссылки в никуда", () => {
    const doc = buildBriefingDocument(
      data({ participants: [participant({ status: "paper", signatureKey: null, annex: null })] }),
      "ru",
    );
    expect(signatureCell(doc).image).toBeNull();
    expect(signatureCell(doc).text).toBe("На бумаге");
  });

  it("DT2: подпись на бумажном листе печатается моментом проведения, без «подписано позже», день загрузки — служебной пометкой", () => {
    const doc = buildBriefingDocument(
      data({
        briefing: {
          ...data().briefing,
          briefing_date: "2024-03-05",
          held_at: "2024-03-05T08:00:00Z",
          instructor_signed_at: "2026-09-28T10:00:00Z",
          instructorSignatureKey: signatureImageKey("instructor"),
        },
        participants: [
          participant({ status: "paper", signatureKey: null, onSheet: true, confirm_locale: null, signed_at: "2026-09-28T09:00:00Z" }),
        ],
      }),
      "de",
    );
    const date = String(rosterTable(doc).rows[0][COL.date]);
    expect(date).toContain("05.03.2024");
    expect(date).toContain("09:00");
    expect(date).not.toContain("nachgeholt");
    const notes = rosterNotes(doc).join(" | ");
    expect(notes).toContain("Interner Vermerk");
    expect(notes).toContain("28.09.2026");
    // Подпись проводившего — картинкой, а не пустой линией; и время подписи.
    const roster = doc.sections.find((s) => s.id === "roster")!.blocks;
    expect(roster.some((b) => b.kind === "images" && b.images[0].key === signatureImageKey("instructor"))).toBe(true);
    expect(roster.some((b) => b.kind === "signline")).toBe(false);
    expect(notes).toContain("Elektronisch unterschrieben am");
  });

  it("бумага без момента проведения: дата — когда загружен скан, без «nachgeholt»", () => {
    // «nachgeholt am <день загрузки>» читалось бы как «расписался в тот день»;
    // известно же только, когда загрузили скан, — так и пишем.
    const doc = buildBriefingDocument(
      data({
        participants: [participant({ status: "paper", signatureKey: null, onSheet: true, signed_at: "2026-09-20T09:00:00Z" })],
      }),
      "de",
    );
    const date = String(rosterTable(doc).rows[0][COL.date]);
    expect(date).toContain("Papier · Scan hochgeladen 20.09.2026");
    expect(date).not.toContain("nachgeholt");
  });

  it("DT2: скан на одного (не лист) тоже получает момент проведения", () => {
    const doc = buildBriefingDocument(
      data({
        briefing: { ...data().briefing, briefing_date: "2026-09-17", held_at: "2026-09-17T08:00:00Z" },
        participants: [participant({ status: "paper", signatureKey: null, onSheet: false, signed_at: "2026-09-25T16:00:00Z", annex: 1 })],
        annexCount: 1,
      }),
      "de",
    );
    const date = String(rosterTable(doc).rows[0][COL.date]);
    expect(date).toContain("17.09.2026");
    expect(date).not.toContain("25.09.2026");
    // Служебная пометка о дне загрузки — только про общий лист.
    expect(rosterNotes(doc).join(" ")).not.toContain("Interner Vermerk");
  });

  it("§ 16: id выгрузки и отпечаток печатаются; совпадение — подтверждение, расхождение — плашка на первом листе", () => {
    const h = "a".repeat(64);
    const ok = buildBriefingDocument(data({ seal: { exportId: "exp-1", current: h, sealed: h } }), "de");
    const kv = ok.sections.find((s) => s.id === "roster")!.blocks.filter((b) => b.kind === "kv").pop();
    expect(kv?.kind === "kv" && kv.rows.map((r) => r.value)).toEqual(["exp-1", h]);
    expect(rosterNotes(ok).join(" ")).toContain("stimmt mit dem Stand beim Abschluss");
    expect(ok.summary.tiles).toEqual([]);

    const bad = buildBriefingDocument(data({ seal: { exportId: "exp-2", current: h, sealed: "b".repeat(64) } }), "de");
    expect(rosterNotes(bad).join(" ")).toContain("weichen vom Stand beim Abschluss ab");
    expect(bad.summary.tiles.some((t) => t.tone === "alert")).toBe(true);

    const legacy = buildBriefingDocument(data({ seal: { exportId: "exp-3", current: h, sealed: null } }), "de");
    expect(rosterNotes(legacy).join(" ")).toContain("keine Prüfsumme erfasst");
  });

  // Фото только подписи с бумаги (13.10): в клетке, а не приложением.
  describe("подпись на бумаге — фото подписи в клетке", () => {
    const paperSig = (over: Partial<NachweisParticipant> = {}) =>
      participant({ status: "paper", signatureKey: "sig:p1", paperSignature: true, annex: null, ...over });

    it("картинка в клетке, «бумага» — в колонке даты, приложения нет", () => {
      const doc = buildBriefingDocument(
        data({ briefing: { ...data().briefing, held_at: "2026-09-17T08:00:00Z" }, participants: [paperSig()] }),
        "ru",
      );
      expect(signatureCell(doc).image).toEqual({ key: "sig:p1" });
      // Высокая клетка — только у фото с бумаги: подпись пальцем её не получает.
      expect(signatureCell(doc).tall).toBe(true);
      expect(signatureCell(buildBriefingDocument(data(), "ru")).tall).toBeUndefined();
      const date = String(rosterTable(doc).rows[0][COL.date]);
      expect(date).toContain("бумага");
      expect(date).not.toContain("Приложение");
      expect(JSON.stringify(doc.sections)).not.toContain("Приложени");
      const notes = doc.sections.find((s) => s.id === "signatures")!.blocks;
      expect(notes.some((b) => b.kind === "note" && b.text.includes("сфотографированы с бумажного листа"))).toBe(true);
    });

    it("без момента проведения — «фото подписи загружено», а не «скан»", () => {
      const doc = buildBriefingDocument(data({ participants: [paperSig()] }), "ru");
      const date = String(rosterTable(doc).rows[0][COL.date]);
      expect(date).toContain("фото подписи загружено");
      expect(date).not.toContain("скан");
    });
  });
});

