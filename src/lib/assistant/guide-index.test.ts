import { describe, expect, it } from "vitest";
import { GUIDE, GUIDE_INLINE_SECTIONS, guideSection, guideSectionFullText, guideSectionText, guideToc, lookupGuide, parseGuide } from "./guide-index";

// Куски режутся по пустым строкам и склеиваются через «\n» — сравниваем без разницы в пробелах.
const norm = (t: string) => t.replace(/\s+/g, " ").trim();

describe("guide-index: разделы", () => {
  it("находит не меньше 40 разделов и ни один не длиннее 15 000 знаков", () => {
    expect(GUIDE.sections.length).toBeGreaterThanOrEqual(40);
    const tooLong = GUIDE.sections.filter((s) => s.text.length > 15_000).map((s) => `${s.title} (${s.text.length})`);
    expect(tooLong, "разделы без заголовка второго уровня — добавь правило или заголовок в справочник").toEqual([]);
  });
  it.each(["/fuel/audit", "/settings/profile", "/worktime", "/daily/tours", "/inventory/labels"])(
    "маршрут %s разрешается в раздел со своим заголовком", (route) => {
      const s = GUIDE.sections.find((x) => x.route === route);
      expect(s, `нет раздела с маршрутом ${route}`).toBeTruthy();
    });
  it("два уровня: у раздела второго уровня есть parent, у первого — нет", () => {
    expect(GUIDE.sections.some((s) => s.level === 2 && s.parent)).toBe(true);
    expect(GUIDE.sections.filter((s) => s.level === 1).every((s) => s.parent === null)).toBe(true);
  });
  it("раздел ищется по id и по названию без учёта регистра", () => {
    expect(guideSection("ЧТО УМЕЮ Я САМ")?.title).toMatch(/ЧТО УМЕЮ Я САМ/);
    expect(guideSection("что умею я сам")).toBe(guideSection("ЧТО УМЕЮ Я САМ"));
    expect(guideSectionText("АССИСТЕНТ И ДАННЫЕ ФИРМЫ")).toContain("Steuer-ID");
    expect(guideSectionText("нет такого")).toBe("");
  });
  it("куски не длиннее 7 000 знаков, короткие — только целые разделы, и знают раздел", () => {
    const sizes = GUIDE.chunks.map((c) => c.text.length);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(7_000);
    // Короче 300 бывает только раздел, который целиком такой короткий: через границу не клеим.
    const shortNotWhole = GUIDE.chunks
      .filter((c) => c.text.length < 300)
      .filter((c) => norm(GUIDE.sections.find((s) => s.id === c.section)?.text ?? "") !== norm(c.text))
      .map((c) => c.id);
    expect(shortNotWhole).toEqual([]);
    expect(GUIDE.chunks.every((c) => GUIDE.sections.some((s) => s.id === c.section))).toBe(true);
  });
  it("у каждого раздела свои куски, и кусок не выходит за текст своего раздела", () => {
    const withoutChunk = GUIDE.sections.filter((s) => !GUIDE.chunks.some((c) => c.section === s.id)).map((s) => s.id);
    expect(withoutChunk).toEqual([]);
    const outside = GUIDE.chunks
      .filter((c) => !norm(GUIDE.sections.find((s) => s.id === c.section)!.text).includes(norm(c.text)))
      .map((c) => c.id);
    expect(outside).toEqual([]);
    expect(GUIDE.chunks.find((c) => c.section === "insurance")?.route).toBe("/insurance");
  });
  it("id маршрута достаётся экрану-хабу, а не абзацу о его части", () => {
    expect(guideSection("settings")?.title).toMatch(/НАСТРОЙКИ/);
    expect(guideSection("settings")?.level).toBe(1);
  });
  it("parseGuide на маленьком тексте: заголовок экрана, подзаголовок списка, введение", () => {
    const g = parseGuide("Вступление.\n\nТУРЫ (/daily/tours) — список.\nтекст\n- АРХИВ (/daily/tours/archive) — архив.\nещё\n═══ ПРАВИЛА ═══\nправило.");
    expect(g.sections.map((s) => [s.id, s.level, s.route])).toEqual([
      ["intro", 1, null], ["daily-tours", 1, "/daily/tours"], ["daily-tours-archive", 2, "/daily/tours/archive"], ["pravila", 1, null],
    ]);
    expect(g.sections[2].parent).toBe("daily-tours");
  });
  it("parseGuide: маршрут посреди фразы — не заголовок, запрос в маршруте в id не идёт", () => {
    const g = parseGuide(
      "ТУРЫ (/daily/tours) — список.\n- QR НА НАКЛЕЙКЕ ведёт на /i/… — по коду.\n" +
        "ДЕНЬ FLEX (/daily/tours?view=day) — день.\n- Обход /daily/tours/…/round — экран.\n" +
        "СОБЫТИЯ (/kepgeo?tab=events) — лента.",
    );
    expect(g.sections.map((s) => [s.id, s.level, s.route])).toEqual([
      ["daily-tours", 1, "/daily/tours"],
      ["den-flex", 1, "/daily/tours?view=day"],
      ["daily-tours-round", 2, "/daily/tours/…/round"],
      ["kepgeo", 1, "/kepgeo?tab=events"],
    ]);
    expect(g.sections[0].text).toContain("QR НА НАКЛЕЙКЕ");
  });
});

describe("guide-index: поиск", () => {
  const cases: { q: string; route?: string; title?: RegExp; text: RegExp }[] = [
    { q: "как оформить отпуск сотруднику", text: /отпуск/i },
    { q: "обход машины Abfahrtkontrolle срок", route: "/inspection", text: /Fahrzeugkontrolle|обход/i },
    { q: "табельный номер подставляется сам", text: /вручную/i },
    { q: "как убрать тур в архив", route: "/daily/tours", text: /архив/i },
    { q: "больничный без даты окончания", text: /без даты окончания/i },
    { q: "печать наклеек P-touch", route: "/inventory/labels", text: /наклейк/i },
    { q: "Warenschaden что это", text: /Warenschaden/ },
    { q: "согласие на ИИ KI-Funktionen где включить", text: /Zustimmen|согласи/i },
    { q: "откат импорта", text: /откат/i },
    { q: "кто видит раздел права доступ", text: /прав/i },
    { q: "мои локации", text: /локаци/i },
    { q: "увольнение датой в будущем", text: /увольнен/i },
    { q: "передача машины другому водителю", text: /передач/i },
    { q: "закрыть месяц аудит топлива", route: "/fuel/audit", title: /АУДИТ/, text: /закры/i },
    { q: "досье сотрудника копия данных", text: /досье/i },
    { q: "сверки со счётом экран месяца", route: "/fuel/audit", text: /сч[её]т/i }, // ответ за «см. ниже»
    { q: "Urlaub eintragen Mitarbeiter", text: /отпуск|Urlaub/i },
    { q: "Fahrzeugkontrolle Frist", route: "/inspection", text: /Fahrzeugkontrolle/i },
    { q: "обход /inspection", route: "/inspection", text: /./ },
    // Короткие запросы с частым глаголом: глагола в нужном куске нет, а раздел есть.
    { q: "где посмотреть штрафы по водителю", title: /Штраф/i, text: /./ },
    { q: "где посмотреть ремонты машины", title: /Ремонт/i, text: /./ },
    { q: "как поменять пароль входа", title: /ПАРОЛ/, text: /./ },
    { q: "где скачать выписку Hoyer", title: /Выписк/i, text: /./ },
  ];
  it.each(cases)("$q → нужный кусок в первых трёх", (c) => {
    const { hits } = lookupGuide({ query: c.q });
    expect(hits.length).toBeGreaterThan(0);
    const matched = hits.find((h) => c.text.test(h.text) && (!c.route || h.route === c.route) && (!c.title || c.title.test(h.title)));
    expect(matched, hits.map((h) => `${h.title} ${h.route ?? ""}`).join(" | ")).toBeTruthy();
  });
  it("границы входа", () => {
    expect(lookupGuide({})).toEqual({ hits: [], total: 0 });
    expect(lookupGuide({ query: "" })).toEqual({ hits: [], total: 0 });
    expect(lookupGuide({ query: "отпуск", limit: 99 }).hits.length).toBeLessThanOrEqual(5);
    expect(lookupGuide({ query: "отпуск", limit: "x" }).hits.length).toBeLessThanOrEqual(3);
    expect(lookupGuide({ query: "отпуск", section: "нет такого" }).hits.length).toBeGreaterThan(0);
    const total = lookupGuide({ query: "отпуск", limit: 5 }).hits.reduce((n, h) => n + h.text.length, 0);
    expect(total).toBeLessThanOrEqual(20_000);
  });
  it("разделы из промпта в выдачу не попадают", () => {
    for (const h of lookupGuide({ query: "что умею инструменты propose", limit: 5 }).hits) {
      expect(GUIDE_INLINE_SECTIONS.some((t) => h.title.startsWith(t))).toBe(false);
    }
  });
  it("оглавление короткое и содержит маршруты", () => {
    const toc = guideToc();
    expect(toc.length).toBeLessThan(6_000);
    expect(toc).toContain("/fuel/audit");
    expect(toc).toContain("/daily/tours");
    expect(toc).not.toContain("fuel-audit"); // у раздела с маршрутом id не печатается
  });
  it("section принимает маршрут", () => {
    const routeOf = (id: string | null) => (id ? guideSection(id)?.route : null);
    const { hits } = lookupGuide({ query: "закрыть месяц", section: "/fuel/audit" });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((h) => h.route === "/fuel/audit" || routeOf(guideSection(h.section)?.parent ?? null) === "/fuel/audit")).toBe(true);
  });
  it("inline-раздел в промпт — целиком с детьми, в поиск — ни он, ни дети", () => {
    const full = guideSectionFullText("АССИСТЕНТ И ДАННЫЕ ФИРМЫ");
    expect(full).toContain("Steuer-ID");
    expect(full).toContain("СОГЛАСИЕ");
    expect(guideSectionFullText("нет такого")).toBe("");
    const inline = GUIDE.sections.filter((s) => s.title.startsWith("АССИСТЕНТ И ДАННЫЕ ФИРМЫ"));
    const ids = new Set(GUIDE.sections.filter((s) => inline.some((p) => p.id === s.id || p.id === s.parent)).map((s) => s.id));
    expect(ids.size).toBeGreaterThan(1);
    const { hits } = lookupGuide({ query: "согласие Zustimmen отозвать", limit: 5 });
    expect(hits.filter((h) => ids.has(h.section)).map((h) => h.section)).toEqual([]);
  });
  it("в выдаче нет внутреннего счёта", () => {
    const { hits } = lookupGuide({ query: "отпуск" });
    expect(hits.length).toBeGreaterThan(0);
    for (const h of hits) expect(Object.keys(h).sort()).toEqual(["route", "section", "text", "title"]);
  });
});

describe("guide-index: стоп-слова и порог", () => {
  it("запрос из одних служебных слов — пусто", () => {
    expect(lookupGuide({ query: "что это такое, как где" })).toEqual({ hits: [], total: 0 });
    expect(lookupGuide({ query: "wie ist das" })).toEqual({ hits: [], total: 0 });
    expect(lookupGuide({ query: "what is the" })).toEqual({ hits: [], total: 0 });
  });
  it("незнакомое слово среди служебных — пусто, а не случайные разделы", () => {
    expect(lookupGuide({ query: "что такое Blockchain" }).hits).toHaveLength(0);
  });
  it("вопрос не по программе не тянет раздел о входе", () => {
    const { hits } = lookupGuide({ query: "как настроить интеграцию SAP" });
    expect(hits.filter((h) => /КАК ВОЙТИ/.test(h.title)).map((h) => h.title)).toEqual([]);
  });
});

describe("guide-index: подсказки режима без данных", () => {
  // Ровно в форме кнопок welcome-экрана (assistGuideSuggest*) и их немецкие формы.
  it.each([
    { q: "Как оформить отпуск?", text: /отпуск/i },
    { q: "Wie trage ich Urlaub ein?", text: /отпуск|Urlaub/i },
  ])("$q → кусок про отпуск", ({ q, text }) => {
    const { hits } = lookupGuide({ query: q });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.some((h) => text.test(h.text)), hits.map((h) => h.title).join(" | ")).toBe(true);
  });
  it.each(["Что такое Abfahrtkontrolle?", "Was ist Abfahrtkontrolle?"])("%s → /inspection в первых трёх", (q) => {
    const { hits } = lookupGuide({ query: q });
    expect(hits.slice(0, 3).some((h) => h.route === "/inspection"), hits.map((h) => `${h.title} ${h.route ?? ""}`).join(" | ")).toBe(true);
  });
  it("«Где включить полный режим?» — одна строка «Как сделать», не случайные разделы", () => {
    const { hits } = lookupGuide({ query: "Где включить полный режим?" });
    // Первым — «Как сделать»; шум ниже допустим: модель берёт первый кусок, а вопросы о режиме
    // и так отвечаются по блоку промпта без поиска.
    expect(hits[0].title, hits.map((h) => h.title).join(" | ")).toMatch(/КАК СДЕЛАТЬ/);
  });
  it.each(["тур архив удалить", "архив тур удалить", "как удалить тур из архива"])(
    "лишнее слово модели («%s») не прячет раздел «Туры» из первой тройки", (q) => {
      const { hits } = lookupGuide({ query: q });
      // В первой тройке: модель читает все три куска; строгий фильтр покрытия прятал «Туры» совсем.
      expect(hits.slice(0, 3).some((h) => h.route === "/daily/tours"), hits.map((h) => `${h.title} ${h.route ?? ""}`).join(" | ")).toBe(true);
    });
  it("оглавление не предлагает пустые разделы-обложки как section", () => {
    expect(guideToc()).not.toContain("ostalnye-razdely");
  });
});

describe("guide-index: маршрут с параметрами в запросе", () => {
  it("/tourenplanung?view=day находит раздел tourenplanung и усиливает его", () => {
    const { hits, total } = lookupGuide({ query: "/tourenplanung?view=day" });
    expect(total).toBeGreaterThan(0);
    const routeOf = (h: { route: string | null; section: string }) =>
      (h.route ?? guideSection(guideSection(h.section)?.parent ?? "")?.route ?? "").split("?")[0];
    expect(routeOf(hits[0])).toBe("/tourenplanung");
  });
});
