import { describe, expect, it } from "vitest";
import {
  LIBRARY_TOPICS,
  germanTitle,
  pickTemplate,
  templateDisplayName,
  templateFileLabel,
  templateLocaleFor,
  topicFor,
  variantForJobRole,
} from "./template-library";
import { BRIEFING_CATEGORIES, JOB_ROLES, type BriefingTemplate } from "@/types/database";
import { LOCALES, t } from "@/lib/i18n/messages";

function tpl(over: Partial<BriefingTemplate>): BriefingTemplate {
  return {
    id: over.storage_path ?? "id",
    category: "gesamtunterweisung",
    variant: "driver",
    locale: "de",
    edition_date: "2026-09-20",
    version_label: "2026.1",
    storage_path: "gesamtunterweisung/driver/de/2026-09-20-v2026.1.pdf",
    file_name: "Unterweisung_Paketzustellung_2026_DE_KEPwise.pdf",
    law_note: "",
    created_by: null,
    created_at: "2026-09-20T10:00:00Z",
    ...over,
  };
}

describe("variantForJobRole", () => {
  it("водитель, мастерская и офис учатся по-разному", () => {
    expect(variantForJobRole("driver")).toBe("driver");
    expect(variantForJobRole("foreman")).toBe("driver");
    expect(variantForJobRole("transport_manager")).toBe("office");
    expect(variantForJobRole("mechanic")).toBe("workshop");
    expect(variantForJobRole("warehouse")).toBe("workshop");
    expect(variantForJobRole("dispatcher")).toBe("office");
    expect(variantForJobRole("fleet_manager")).toBe("office");
    expect(variantForJobRole("management")).toBe("office");
  });

  it("должность не указана — вариант не угадываем, спрашиваем человека", () => {
    expect(variantForJobRole("other")).toBe("");
  });

  it("каждая должность получает ответ", () => {
    for (const role of JOB_ROLES) {
      expect(["", "driver", "workshop", "office"]).toContain(variantForJobRole(role));
    }
  });
});

describe("templateLocaleFor", () => {
  it("свой язык, если бланк на нём есть", () => {
    expect(templateLocaleFor("ru")).toBe("ru");
    expect(templateLocaleFor("ro")).toBe("ro");
    expect(templateLocaleFor("en")).toBe("en");
    expect(templateLocaleFor("de")).toBe("de");
  });

  it("tr и pl — немецкий оригинал: бланков на них нет", () => {
    expect(templateLocaleFor("tr")).toBe("de");
    expect(templateLocaleFor("pl")).toBe("de");
  });
});

describe("pickTemplate", () => {
  const list = [
    tpl({ locale: "de", storage_path: "de-old", edition_date: "2025-01-01", version_label: "2025.1" }),
    tpl({ locale: "de", storage_path: "de-new" }),
    tpl({ locale: "ru", storage_path: "ru" }),
    tpl({ variant: "office", locale: "de", storage_path: "office-de" }),
  ];

  it("точное совпадение темы, варианта и языка", () => {
    expect(
      pickTemplate(list, { category: "gesamtunterweisung", variant: "driver", locale: "ru" })
        ?.storage_path,
    ).toBe("ru");
  });

  it("свежая редакция выигрывает у старой", () => {
    expect(
      pickTemplate(list, { category: "gesamtunterweisung", variant: "driver", locale: "de" })
        ?.storage_path,
    ).toBe("de-new");
  });

  it("нет языка — немецкий оригинал той же темы", () => {
    expect(
      pickTemplate(list, { category: "gesamtunterweisung", variant: "driver", locale: "en" })
        ?.storage_path,
    ).toBe("de-new");
  });

  it("чужой вариант не подсовывается: это другой инструктаж", () => {
    expect(
      pickTemplate(list, { category: "gesamtunterweisung", variant: "workshop", locale: "de" }),
    ).toBeNull();
  });

  it("пустой реестр — честное «нет материала»", () => {
    expect(pickTemplate([], { category: "datenschutz", variant: "", locale: "de" })).toBeNull();
  });
});

describe("templateFileLabel", () => {
  it("имя материала в ведомости — всегда немецкое, язык бланка в скобках", () => {
    expect(templateFileLabel(tpl({ locale: "ru" }))).toBe(
      "Gesamtunterweisung Paketzustellung — Vorlage KEPwise (RU), Stand 2026.1",
    );
  });

  it("оно не зависит от того, кто заводил инструктаж: языка в аргументах нет вовсе", () => {
    // Nachweis читает немецкий проверяющий — русская строка внутри документа
    // была бы чужой (ревью 20.09).
    expect(templateFileLabel(tpl({}))).not.toMatch(/[А-Яа-я]/);
  });
});

describe("templateDisplayName", () => {
  it("немецкое название темы, язык бланка и редакция", () => {
    expect(templateDisplayName(tpl({ locale: "ru" }), (k) => t("de", k))).toBe(
      "Gesamtunterweisung Paketzustellung — Vorlage KEPwise (RU), Stand 2026.1",
    );
  });

  it("смотрящему по-русски слово «редакция» переведено, название темы — нет", () => {
    expect(templateDisplayName(tpl({ locale: "ru" }), (k) => t("ru", k))).toBe(
      "Gesamtunterweisung Paketzustellung — образец KEPwise (RU), редакция 2026.1",
    );
  });

  it("на каждом языке интерфейса имя собирается без пустот", () => {
    for (const locale of LOCALES) {
      const name = templateDisplayName(tpl({}), (k) => t(locale, k));
      expect(name.startsWith("Gesamtunterweisung Paketzustellung — ")).toBe(true);
      expect(name).toContain("(DE)");
      expect(name).toContain("2026.1");
      expect(name).not.toMatch(/briefingLib/);
    }
  });
});

describe("LIBRARY_TOPICS", () => {
  it("семь тем владельца: три годовых варианта Gesamt, тема 8 и три разовых", () => {
    expect(LIBRARY_TOPICS).toHaveLength(7);
    expect(LIBRARY_TOPICS.filter((x) => x.recurrence === "annual")).toHaveLength(4);
    expect(LIBRARY_TOPICS.filter((x) => x.recurrence === "on_hire")).toHaveLength(3);
  });

  it("тема 8: немецкое название для Nachweis и выбор бланка с отступлением на DE", () => {
    expect(germanTitle("fahrer_jahresunterweisung", "driver")).toBe(
      "Jährliche Unterweisung Paketzusteller und Kurierfahrer",
    );
    expect(topicFor("fahrer_jahresunterweisung", "driver")?.audience).toEqual(["driver"]);
    const row = (locale: "de" | "ru", edition = "2026-09-27") => ({
      category: "fahrer_jahresunterweisung" as const,
      variant: "driver" as const,
      locale,
      edition_date: edition,
      created_at: `${edition}T10:00:00Z`,
    });
    const list = [row("de"), row("ru")];
    expect(pickTemplate(list, { category: "fahrer_jahresunterweisung", variant: "driver", locale: "ru" })?.locale).toBe("ru");
    // Польского бланка нет — немецкий, а не пусто и не чужая тема.
    expect(pickTemplate(list, { category: "fahrer_jahresunterweisung", variant: "driver", locale: "pl" })?.locale).toBe("de");
    // Водительский Gesamt-бланк теме 8 не подсовывается.
    expect(
      pickTemplate([{ ...row("de"), category: "gesamtunterweisung" as const }], {
        category: "fahrer_jahresunterweisung",
        variant: "driver",
        locale: "de",
      }),
    ).toBeNull();
  });

  it("у каждой темы есть категория из схемы, основание и адресат", () => {
    for (const topic of LIBRARY_TOPICS) {
      expect(BRIEFING_CATEGORIES).toContain(topic.category);
      expect(topic.lawNote).toMatch(/§|Art\./);
      expect(topic.audience.length).toBeGreaterThan(0);
      expect(germanTitle(topic.category, topic.variant)).not.toBe(topic.category);
    }
  });

  it("годовой Gesamt покрывает каждую должность ровно одним вариантом", () => {
    for (const role of JOB_ROLES) {
      const variant = variantForJobRole(role);
      if (variant === "") continue;
      const hit = LIBRARY_TOPICS.filter(
        (x) => x.category === "gesamtunterweisung" && x.audience.includes(role),
      );
      expect(hit).toHaveLength(1);
      expect(hit[0].variant).toBe(variant);
    }
  });

  it("темы находятся по паре «категория + вариант»", () => {
    expect(topicFor("gesamtunterweisung", "workshop")?.titleKey).toBe("briefingLibGesamtWorkshop");
    expect(topicFor("gesamtunterweisung", "")).toBeUndefined();
  });
});
