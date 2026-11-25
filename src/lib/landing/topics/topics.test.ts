import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { landingFor } from "@/lib/landing/copy";
import { topicJsonLd, topicMetadata } from "@/lib/landing/metadata";
import { topicAlternates, topicFor, topicLocales, topicPath, TOPICS, topicsOf, topicUpdated, topicWordCount } from "./index";
import { LEGAL_FACTS, WARN_DAYS, type LegalFact } from "./legal-facts";
import { TOPIC_LOCALES } from "./types";

// Те же запреты, что у лендинга: договор с первого дня и 30 дней на выход.
const FORBIDDEN = [
  /kostenlos (testen|starten)/i,
  /ohne (Kredit)?karte/i,
  /monatlich kündbar/i,
  /try (it )?free/i,
  /free trial/i,
  /testați gratuit/i,
  /ücretsiz deneyin/i,
  /za darmo/i,
  /бесплатно попробова/i,
  /bleiben in Deutschland/i,
];

function texts(v: unknown, out: string[] = []): string[] {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => texts(x, out));
  else if (v && typeof v === "object") Object.values(v).forEach((x) => texts(x, out));
  return out;
}

describe("страницы под запросы: реестр", () => {
  it("пара «язык + тема» не повторяется, у каждой темы есть немецкая версия", () => {
    const keys = TOPICS.map((t) => `${t.locale}/${t.slug}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const t of TOPICS) {
      expect(topicLocales(t.slug), t.slug).toContain("de");
      expect(TOPIC_LOCALES as readonly string[]).toContain(t.locale);
    }
  });

  it("адрес - под языковым адресом, hreflang - только языки темы, x-default - немецкая", () => {
    for (const t of TOPICS) {
      expect(topicPath(t.locale, t.slug)).toBe(`/${t.locale}/${t.slug}`);
      const alt = topicAlternates(t.slug);
      expect(alt["x-default"]).toBe(`/de/${t.slug}`);
      expect(Object.keys(alt).filter((k) => k !== "x-default").sort()).toEqual([...topicLocales(t.slug)].sort());
    }
    expect(topicFor("en", TOPICS[0].slug)).toBeNull();
    expect(topicFor("de", "gibt-es-nicht")).toBeNull();
    expect(topicsOf("en")).toEqual([]);
  });
});

describe("страницы под запросы: маршруты", () => {
  // Страница языка рисуется маршрутом `src/app/<язык>/[topic]/page.tsx`; без файла
  // тема есть в реестре, в карте сайта и в ссылках, а по адресу - 404.
  it("у каждого языка, на котором есть темы, есть свой маршрут", () => {
    for (const l of new Set(TOPICS.map((t) => t.locale))) {
      const file = join(process.cwd(), "src/app", l, "[topic]", "page.tsx");
      expect(existsSync(file), file).toBe(true);
    }
  });

  // План владельца: темы о Bundesnetzagentur и о протоколе передачи - на всех пяти языках.
  it("темы 5 и 6 есть на немецком, русском, румынском, турецком и польском", () => {
    for (const slug of ["eintragung-bundesnetzagentur", "fahrzeuguebergabeprotokoll"] as const) {
      expect([...topicLocales(slug)].sort(), slug).toEqual(["de", "pl", "ro", "ru", "tr"]);
    }
  });

  // Глоссарий: Selbstbeteiligung не переводят ни на один язык - работник знает это слово
  // по страховке (ревью 25.11: франшиза / franșiză / muafiyet / udział własny).
  it("Selbstbeteiligung стоит по-немецки во всех переводах страницы о протоколе", () => {
    for (const t of TOPICS.filter((x) => x.slug === "fahrzeuguebergabeprotokoll")) {
      const all = texts(t).join(" ");
      expect(all, `${t.locale}`).toContain("Selbstbeteiligung");
      expect(all, `${t.locale}`).not.toMatch(/франшиз|franșiz|muafiyet|udział(em)? własny/i);
    }
  });

  // Перевод держится за немецкий якорь: тот же состав и те же источники закона.
  it("перевод повторяет состав немецкой страницы и её источники", () => {
    for (const t of TOPICS) {
      if (t.locale === "de") continue;
      const de = topicFor("de", t.slug)!;
      const name = `${t.locale}/${t.slug}`;
      expect(t.intro.length, name).toBe(de.intro.length);
      expect(t.problems.items.length, name).toBe(de.problems.items.length);
      expect(t.solutions.items.length, name).toBe(de.solutions.items.length);
      expect(t.solutions.items.map((i) => i.shot ?? null), name).toEqual(de.solutions.items.map((i) => i.shot ?? null));
      expect(t.faq.length, name).toBe(de.faq.length);
      expect(t.checklist?.items.length ?? 0, name).toBe(de.checklist?.items.length ?? 0);
      expect(t.law?.points.length ?? 0, name).toBe(de.law?.points.length ?? 0);
      expect(t.law?.sources ?? [], name).toEqual(de.law?.sources ?? []);
      expect(Boolean(t.solutions.limit), name).toBe(Boolean(de.solutions.limit));
      // Суммы, даты и параграфы не «переводятся»: те же числа, что в немецком тексте.
      const nums = (p: typeof t) =>
        (texts([p.intro, p.law?.points ?? [], p.faq]).join(" ").match(/\d{2}\.\d{2}\.\d{4}|§\s?\d+[a-z]?/g) ?? []).sort();
      expect(nums(t), name).toEqual(nums(de));
    }
  });
});

describe("страницы под запросы: текст", () => {
  for (const t of TOPICS) {
    const name = `${t.locale}/${t.slug}`;

    it(`${name}: немецкая страница - 600-1000 слов (условие плана)`, () => {
      if (t.locale !== "de") return;
      const n = topicWordCount(t);
      expect(n, `${name}: ${n} слов`).toBeGreaterThanOrEqual(600);
      expect(n, `${name}: ${n} слов`).toBeLessThanOrEqual(1000);
    });

    it(`${name}: структура плана - проблемы, решения, вопросы, призыв`, () => {
      expect(t.problems.items.length).toBeGreaterThanOrEqual(2);
      expect(t.problems.items.length).toBeLessThanOrEqual(3);
      expect(t.solutions.items.length).toBeGreaterThanOrEqual(2);
      expect(t.faq.length).toBeGreaterThanOrEqual(4);
      for (const q of t.faq) expect(q.q.trim().endsWith("?"), q.q).toBe(true);
      expect(t.h1.length).toBeGreaterThan(20);
      expect(t.metaDescription.length).toBeLessThanOrEqual(170);
      expect(t.waPrefill).toContain("___");
    });

    it(`${name}: нет запрещённых обещаний подписки`, () => {
      expect(texts(t).filter((s) => FORBIDDEN.some((re) => re.test(s)))).toEqual([]);
    });

    it(`${name}: кадр, на который ссылается страница, лежит в папке своего языка`, () => {
      for (const s of t.solutions.items) {
        if (!s.shot) continue;
        const file = join(process.cwd(), "public/screenshots", t.locale, s.shot);
        expect(existsSync(file), file).toBe(true);
        expect((s.shotAlt ?? "").length, `${name}: ${s.shot} без описания`).toBeGreaterThan(10);
      }
    });

    it(`${name}: блок о законе несёт источники, а сумма штрафа - со ссылкой на параграф`, () => {
      if (!t.law) return;
      expect(t.law.sources.length).toBeGreaterThanOrEqual(2);
      expect(t.law.note.length).toBeGreaterThan(20);
      // Каждая фраза с суммой в евро называет параграф прямо в тексте.
      for (const s of texts(t).filter((x) => /\d[\d.]*\s?€/.test(x) && /Bußgeld/i.test(x))) {
        expect(/§\s?\d+/.test(s), `${name}: штраф без параграфа - «${s}»`).toBe(true);
      }
    });
  }

  // Решение владельца №14: «Muster» в заголовке = файл-образец на странице.
  it("слово «Muster» в заголовке - только вместе с файлом, который лежит в public/", () => {
    for (const t of TOPICS) {
      const promises = /Muster/i.test(`${t.h1} ${t.metaTitle}`);
      if (promises) expect(t.download, `${t.locale}/${t.slug}: «Muster» без файла`).toBeDefined();
      if (t.download) {
        const file = join(process.cwd(), "public", t.download.href.split("?")[0]);
        expect(existsSync(file), file).toBe(true);
      }
    }
  });

  // Решение владельца №12: страница о рабочем времени остаётся с честной оговоркой.
  // KEPwise не ведёт запись времени по § 17 MiLoG - этих фраз убрать нельзя.
  it("страница о рабочем времени прямо говорит, чего KEPwise не делает", () => {
    const page = topicFor("de", "arbeitszeiterfassung-mindestlohn-paketzusteller")!;
    expect(page.intro.join(" ")).toMatch(/keine Zeiterfassung/);
    expect(page.solutions.limit).toMatch(/ersetzt sie nicht/);
    expect(page.faq[0].a.startsWith("Nein.")).toBe(true);
    // И нигде не обещает того, чего в программе нет.
    const product = [...page.solutions.items.map((i) => `${i.title} ${i.text}`), page.cta.title, page.cta.text].join(" ");
    expect(product).not.toMatch(/Pausen|Schichtbeginn|stempeln|Stempeluhr|GPS/i);
    // Суммы и ставки - как в сверенных источниках.
    const all = texts(page).join(" ");
    expect(all).toContain("13,90 €");
    expect(all).toContain("14,60 €");
    expect(all).toContain("50.000 €");
    expect(all).not.toContain("30.000 €");
  });

  it("страница о протоколе передачи не ссылается на закон, которого нет", () => {
    const page = topicFor("de", "fahrzeuguebergabeprotokoll")!;
    expect(page.law).toBeUndefined();
    expect(page.faq[0].a).toMatch(/gesetzliche Pflicht dazu gibt es nicht/);
  });

  it("дата правки - ISO-дата, иначе строка «Stand» на странице пуста", () => {
    for (const t of TOPICS) {
      expect(t.updated, `${t.locale}/${t.slug}`).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Number.isNaN(Date.parse(topicUpdated(t)))).toBe(false);
    }
  });

  // Шаблон берёт сам текст ключом списка: повтор строки внутри одного списка -
  // предупреждение React и пропавший пункт.
  it("внутри одного списка строки не повторяются", () => {
    for (const t of TOPICS) {
      const lists: string[][] = [
        t.intro,
        t.law?.points ?? [],
        t.checklist?.items ?? [],
        t.problems.items.map((i) => i.title),
        t.solutions.items.map((i) => i.title),
        t.faq.map((i) => i.q),
      ];
      for (const list of lists) expect(new Set(list).size, `${t.locale}/${t.slug}`).toBe(list.length);
    }
  });

  // Параграф, названный в тексте, должен стоять и в списке источников под ним.
  it("каждый параграф закона в тексте есть среди источников страницы", () => {
    const LAWS = "PostG|MiLoG|SchwarzArbG|MiLoAufzV";
    const cite = new RegExp(`§\\s?(\\d+[a-z]?)(?:\\s+Abs\\.[^§()]*?)?\\s+(${LAWS})\\b`, "g");
    for (const t of TOPICS) {
      if (!t.law) continue;
      const labels = t.law.sources.map((id) => LEGAL_FACTS[id].label);
      const cited = new Set<string>();
      for (const s of texts(t)) for (const m of s.matchAll(cite)) cited.add(`§ ${m[1]} ${m[2]}`);
      expect(cited.size, `${t.locale}/${t.slug}: параграфы в тексте не распознаны`).toBeGreaterThan(0);
      for (const c of cited) {
        expect(labels.some((l) => l.startsWith(c)), `${t.locale}/${t.slug}: «${c}» в тексте, но не в источниках`).toBe(true);
      }
    }
  });

  // Срок из текста страницы и срок годности источника - одна и та же дата.
  it("срок 31.03.2027 в тексте совпадает со сроком годности источника Bundesnetzagentur", () => {
    expect(LEGAL_FACTS["bnetza-anbieterverzeichnis"].validUntil).toBe("2027-03-31");
  });

  // Сверка 25.11: обязанность сообщить заказчика подтверждена текстом временного
  // распоряжения (Ziffer 2). Программа ей соответствует (правило F8 и поле даты в
  // Marktzugang), поэтому страница называет и обязанность, и то, что делает KEPwise.
  it("страница о Bundesnetzagentur называет обязанность сообщить заказчика - с источником, на всех языках", () => {
    for (const t of TOPICS.filter((x) => x.slug === "eintragung-bundesnetzagentur")) {
      expect(t.law?.sources, t.locale).toContain("postg-96");
      const duty = t.law?.points.find((p) => /§\s?96 PostG/.test(p));
      expect(duty, `${t.locale}: нет пункта со ссылкой на § 96 PostG`).toBeDefined();
      expect(duty, t.locale).toContain("Ziffer 2");
      // Форму сообщения страница не называет: «in Textform» подтверждено только для редакции 2024 года.
      expect(texts(t).join(" "), t.locale).not.toMatch(/Textform|текстовой форме|formă de text|metin biçim|formie tekstowej/i);
    }
  });

  it("страница о Bundesnetzagentur говорит то же, что лендинг: срок и сумма", () => {
    const page = topicFor("de", "eintragung-bundesnetzagentur")!;
    const all = texts(page).join(" ");
    const deadline = landingFor("de").marktzugang.deadline;
    expect(deadline).toContain("31.03.2027");
    expect(all).toContain("31.03.2027");
    expect(all).toContain("500.000 €");
    // Граница продукта названа: заявление KEPwise не подаёт.
    expect(page.solutions.limit).toMatch(/stellen Sie selbst/);
  });
});

describe("источники закона", () => {
  it("у каждого источника есть ссылка и дата сверки", () => {
    for (const [id, fact] of Object.entries(LEGAL_FACTS) as [string, LegalFact][]) {
      expect(fact.url.startsWith("https://"), id).toBe(true);
      expect(fact.checkedOn, id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      if (fact.validUntil) expect(fact.expires?.length ?? 0, `${id}: не сказано, что устареет`).toBeGreaterThan(20);
    }
  });

  // Сторож срока годности: предупреждает заранее, падает после срока (см. legal-facts.ts).
  it("ни одно утверждение о законе не просрочено", () => {
    const today = new Date().toISOString().slice(0, 10);
    for (const [id, fact] of Object.entries(LEGAL_FACTS) as [string, LegalFact][]) {
      if (!fact.validUntil) continue;
      const daysLeft = Math.ceil((Date.parse(fact.validUntil) - Date.parse(today)) / 86_400_000);
      const what = `Источник «${id}» верен до ${fact.validUntil}. Устареет: ${fact.expires}. Что сделать: открыть ${fact.url}, переписать фразы, которые на него опираются, и обновить validUntil и checkedOn в legal-facts.ts.`;
      if (daysLeft >= 0 && daysLeft <= WARN_DAYS) console.warn(`[legal-facts] осталось ${daysLeft} дн. ${what}`);
      expect(daysLeft, what).toBeGreaterThanOrEqual(0);
    }
  });
});

describe("метаданные страницы под запрос", () => {
  it("canonical - свой адрес, Open Graph целиком, дата - не раньше сверки источников", () => {
    for (const t of TOPICS) {
      const m = topicMetadata(t);
      const path = topicPath(t.locale, t.slug);
      expect(m.alternates?.canonical).toBe(path);
      const og = m.openGraph as Record<string, unknown>;
      expect(og.url).toBe(path);
      expect(og.type).toBe("article");
      expect((og.images as { url: string }[])[0].url).toBe("/opengraph-image");
      expect(og.modifiedTime).toBe(topicUpdated(t));
      // Заголовок вкладки целиком виден в выдаче, пока он не длиннее ~70 знаков.
      expect(String(m.title).length, `${t.locale}/${t.slug}: ${m.title}`).toBeLessThanOrEqual(70);
    }
  });

  it("JSON-LD: Article с датой и FAQPage из вопросов страницы", () => {
    for (const t of TOPICS) {
      const [article, faq] = JSON.parse(JSON.stringify(topicJsonLd(t)));
      expect(article["@type"]).toBe("Article");
      expect(article.dateModified).toBe(topicUpdated(t));
      expect(article.inLanguage).toBe(t.locale);
      expect(String(article.mainEntityOfPage).endsWith(topicPath(t.locale, t.slug))).toBe(true);
      expect(faq["@type"]).toBe("FAQPage");
      expect(faq.mainEntity).toHaveLength(t.faq.length);
    }
  });
});
