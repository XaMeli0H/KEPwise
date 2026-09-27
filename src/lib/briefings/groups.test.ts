// Сторож групп экрана (спек 28.09, § 10): группы — справочник в коде, и он не
// должен разъехаться с библиотекой, пресетами и словарём при добавлении темы.
import { describe, expect, it } from "vitest";
import {
  BRIEFING_GROUPS,
  BRIEFING_GROUP_KEYS,
  BRIEFING_GROUP_TITLE_KEY,
  groupTopics,
  isBriefingGroup,
  topicVariants,
} from "./groups";
import { BRIEFING_CATEGORY_KEY } from "./labels";
import { JOB_ROLES } from "@/types/database";
import { LIBRARY_TOPICS, topicFor } from "./template-library";
import { BRIEFING_PRESETS } from "./presets";
import { LOCALES, t } from "@/lib/i18n/messages";

describe("BRIEFING_GROUPS", () => {
  it("каждый элемент группы есть в библиотеке (у Gesamt — все три бланка)", () => {
    for (const key of BRIEFING_GROUP_KEYS) {
      for (const ref of BRIEFING_GROUPS[key]) {
        const found = ref.variant ? topicFor(ref.category, ref.variant) : topicVariants(ref.category)[0];
        expect(found, `${key}: ${ref.category}:${ref.variant}`).toBeDefined();
      }
    }
    expect(topicVariants("gesamtunterweisung").map((v) => v.variant).sort()).toEqual(["driver", "office", "workshop"]);
  });

  it("каждая тема библиотеки — хотя бы в одной группе", () => {
    for (const topic of LIBRARY_TOPICS) {
      const inSome = BRIEFING_GROUP_KEYS.some((g) => groupTopics(g).some((x) => x.variants.includes(topic)));
      expect(inSome, `${topic.category}:${topic.variant}`).toBe(true);
    }
  });

  it("тема 8 — только в Jährliche и только водителям", () => {
    const t8 = groupTopics("jaehrlich").find((x) => x.category === "fahrer_jahresunterweisung");
    expect(t8?.audience).toEqual(["driver"]);
    expect(BRIEFING_GROUPS.einarbeitung.some((r) => r.category === "fahrer_jahresunterweisung")).toBe(false);
    expect(BRIEFING_PRESETS.find((p) => p.category === "fahrer_jahresunterweisung")?.audience).toEqual(["driver"]);
  });

  it("Einarbeitung — ровно темы приёма", () => {
    const cats = new Set(BRIEFING_GROUPS.einarbeitung.map((r) => r.category));
    const hiring = BRIEFING_PRESETS.filter((p) => p.inHiring).map((p) => p.category);
    expect([...cats].sort()).toEqual([...hiring].sort());
  });

  it("решение владельца 28.09: ровно 4 и ровно 2 карточки, Gesamt — одна карточка на всех с бланком по должности", () => {
    expect(BRIEFING_GROUPS.einarbeitung.map((r) => `${r.category}:${r.variant}`)).toEqual([
      "gesamtunterweisung:",
      "datenschutz:",
      "gleichbehandlung:",
      "ausweispflicht:",
    ]);
    expect(BRIEFING_GROUPS.jaehrlich.map((r) => `${r.category}:${r.variant}`)).toEqual([
      "gesamtunterweisung:",
      "fahrer_jahresunterweisung:driver",
    ]);
    for (const g of BRIEFING_GROUP_KEYS) {
      const gesamt = groupTopics(g).find((x) => x.category === "gesamtunterweisung")!;
      expect(gesamt.variants).toHaveLength(3);
      expect(gesamt.audience.sort()).toEqual([...JOB_ROLES].sort());
      expect(gesamt.titleKey).toBe(BRIEFING_CATEGORY_KEY.gesamtunterweisung);
    }
  });

  it("заголовки карточек — названия тем из решения владельца (по-немецки)", () => {
    const titles = groupTopics("einarbeitung").map((x) => t("de", x.titleKey));
    expect(titles).toEqual([
      "Jährliche Gesamtunterweisung: Arbeitsschutz, Brandschutz, Betriebssicherheit und Erste Hilfe",
      "Datenschutzunterweisung gemäß DSGVO und BDSG",
      "Gleichbehandlungsunterweisung und Verpflichtungserklärung gemäß AGG",
      "Unterweisung zur Mitführungspflicht von Ausweisdokumenten am Arbeitsplatz",
    ]);
    expect(t("de", groupTopics("jaehrlich")[1].titleKey)).toBe("Jährliche Unterweisung Paketzusteller und Kurierfahrer");
  });

  it("названия групп есть во всех языках", () => {
    for (const locale of LOCALES) {
      for (const g of BRIEFING_GROUP_KEYS) {
        expect(t(locale, BRIEFING_GROUP_TITLE_KEY[g])).not.toBe(BRIEFING_GROUP_TITLE_KEY[g]);
      }
    }
  });

  it("ключ группы из адреса проверяется", () => {
    expect(isBriefingGroup("einarbeitung")).toBe(true);
    expect(isBriefingGroup("library")).toBe(false);
  });
});
