// Лендинг обещает конкретную модель подписки (AGENTS.md): договор сразу, первые
// 30 дней отмена бесплатна, после них — годовой контракт с продлением (решения 25.11.2026). Формулировки
// «бесплатно попробовать», «ohne Karte», «monatlich kündbar», «kostenlos starten»
// станут враньём — в том числе в скрытом блоке тарифов (SHOW_PRICING), который
// однажды включат, не перечитав (ночной прогон 27.09).
import { describe, expect, it } from "vitest";
import { landingFor } from "./copy";
import { LOCALES } from "@/lib/i18n/locales";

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
  /^30 дней бесплатно$/i,
];

function strings(v: unknown, out: string[] = []): string[] {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
  else if (v && typeof v === "object") Object.values(v).forEach((x) => strings(x, out));
  return out;
}

describe("лендинг: обещания подписки", () => {
  for (const locale of LOCALES) {
    it(`${locale}: нет запрещённых формулировок`, () => {
      const bad = strings(landingFor(locale)).filter((s) => FORBIDDEN.some((re) => re.test(s)));
      expect(bad).toEqual([]);
    });
  }
});
