import { describe, expect, it } from "vitest";
import { LOCALES } from "@/lib/i18n/locales";
import { landingFor } from "./copy";
import { faqJsonLd, landingFaq, PILOT_PRICE_BULLET } from "./faq";

// Те же запреты, что у текстов лендинга (`copy.test.ts`): модель подписки -
// договор с первого дня и 30 дней на выход, а не «бесплатно попробовать».
const FORBIDDEN = [
  /kostenlos (testen|starten)/i,
  /ohne (Kredit)?karte/i,
  /monatlich kündbar/i,
  /try (it )?free/i,
  /free trial/i,
  /no credit card/i,
  /cancel (any ?time|monthly)/i,
  /testați gratuit/i,
  /ücretsiz deneyin/i,
  /za darmo/i,
  /бесплатно попробова/i,
  // Обещание про данные снято 21.11: серверы во Франкфурте, а не «данные в Германии».
  /bleiben in Deutschland/i,
  /остаются в Германии/i,
];

describe("вопросы и ответы лендинга", () => {
  it("на шести языках один и тот же состав вопросов", () => {
    const n = landingFaq("de").items.length;
    expect(n).toBeGreaterThanOrEqual(8);
    for (const l of LOCALES) {
      expect(landingFaq(l).items, l).toHaveLength(n);
      expect(landingFaq(l).title.trim(), l).not.toBe("");
    }
  });

  it("нет пустых и повторяющихся вопросов, ответ не короче вопроса по смыслу", () => {
    for (const l of LOCALES) {
      const qs = landingFaq(l).items.map((i) => i.q);
      expect(new Set(qs).size, l).toBe(qs.length);
      for (const item of landingFaq(l).items) {
        expect(item.q.trim().endsWith("?"), `${l}: ${item.q}`).toBe(true);
        expect(item.a.trim().length, `${l}: ${item.q}`).toBeGreaterThan(30);
      }
    }
  });

  it("нет запрещённых обещаний подписки", () => {
    for (const l of LOCALES) {
      const texts = landingFaq(l).items.flatMap((i) => [i.q, i.a]);
      expect(texts.filter((s) => FORBIDDEN.some((re) => re.test(s))), l).toEqual([]);
    }
  });

  // Немецкие термины, которые не переводятся ни в одной локали (глоссарий).
  it("имена собственные и немецкие термины стоят как есть на всех языках", () => {
    for (const l of LOCALES) {
      const all = landingFaq(l).items.map((i) => `${i.q} ${i.a}`).join(" ");
      for (const term of ["Bundesnetzagentur", "BNetzA", "PQ-KEP", "KEPgeo", "App Store", "Windows", "Excel", "AVV"]) {
        expect(all.includes(term), `${l}: ${term}`).toBe(true);
      }
    }
  });

  // Ответ о цене не пишется руками: он собран из блока цены лендинга.
  it("ответ «Сколько стоит» - это блок цены лендинга и пункт о цене пилотного клиента", () => {
    for (const l of LOCALES) {
      const price = landingFor(l).price;
      const answer = landingFaq(l).items[1].a;
      expect(answer.startsWith(price.text), l).toBe(true);
      expect(answer.endsWith(price.bullets[PILOT_PRICE_BULLET]), l).toBe(true);
      // Пункт под этим номером - действительно про 12 месяцев; сдвинули список - тест скажет.
      expect(price.bullets[PILOT_PRICE_BULLET], l).toContain("12");
      expect(answer).not.toContain("{{");
    }
  });

  // Румынский: «a încheia un contract» значит заключить, а не расторгнуть -
  // с этим словом фраза читалась как «заключаете бесплатно» (ревью 25.11).
  it("румынский: расторжение названо расторжением - и в ответах, и на лендинге", () => {
    const faqText = landingFaq("ro").items.map((i) => i.a).join(" ");
    const copyText = JSON.stringify(landingFor("ro"));
    for (const text of [faqText, copyText]) {
      expect(text).not.toMatch(/îl încheiați gratuit/);
    }
    expect(faqText).toContain("rezilia gratuit");
  });

  it("разметка FAQPage - те же пары, что на экране", () => {
    for (const l of LOCALES) {
      const ld = JSON.parse(JSON.stringify(faqJsonLd(l)));
      expect(ld["@type"]).toBe("FAQPage");
      expect(ld.inLanguage).toBe(l);
      expect(ld.mainEntity).toHaveLength(landingFaq(l).items.length);
      expect(ld.mainEntity[0]).toEqual({
        "@type": "Question",
        name: landingFaq(l).items[0].q,
        acceptedAnswer: { "@type": "Answer", text: landingFaq(l).items[0].a },
      });
    }
  });
});
