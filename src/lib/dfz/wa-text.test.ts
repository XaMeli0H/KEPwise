import { describe, expect, it } from "vitest";
import { t } from "@/lib/i18n/messages";
import { dfzWaMessage, dfzWaTarget } from "./wa-text";

const de = { withLink: t("de", "dfzWaText"), noLink: t("de", "dfzWaTextNoLink") };

describe("dfzWaMessage", () => {
  it("со ссылкой — ссылка в конце", () => {
    expect(dfzWaMessage(de, { name: "Ion", plate: "KW-BL 21", link: " https://ikfz.example/x " })).toBe(
      "Ion, dein Fahrzeugschein für KW-BL 21. Öffne den Link, er wird in der i-Kfz-App gespeichert. Der Link gilt 24 Stunden. https://ikfz.example/x",
    );
  });
  it("без ссылки — без хвоста и без «{link}»", () => {
    const text = dfzWaMessage(de, { name: "Ion", plate: "KW-BL 21", link: "  " });
    expect(text.endsWith("Der Link gilt 24 Stunden.")).toBe(true);
    expect(text).not.toContain("{");
    // Ссылки в тексте нет — нельзя звать «открой ссылку»: она придёт следующим сообщением.
    expect(text).not.toContain("Öffne den Link");
    expect(text).toContain("nächsten Nachricht");
  });
  it("все шесть языков подставляют имя и номер", () => {
    for (const l of ["de", "ru", "ro", "en", "tr", "pl"] as const) {
      const text = dfzWaMessage(
        { withLink: t(l, "dfzWaText"), noLink: t(l, "dfzWaTextNoLink") },
        { name: "Ion", plate: "KW-BL 21", link: "L" },
      );
      expect(text).toContain("Ion");
      expect(text).toContain("KW-BL 21");
      expect(text).toContain("L");
      expect(text).not.toContain("{");
    }
  });
});

describe("dfzWaTarget", () => {
  it("нет телефона", () => expect(dfzWaTarget("", "x")).toEqual({ kind: "no_phone" }));
  it("два номера — не разобран", () => expect(dfzWaTarget("0176 1 / 0151 2", "x")).toEqual({ kind: "unparsed" }));
  it("немецкий номер — E.164 и wa.me без плюса", () => {
    expect(dfzWaTarget("0176 1234567", "Hallo Ion")).toEqual({
      kind: "ok",
      e164: "+491761234567",
      url: "https://wa.me/491761234567?text=Hallo%20Ion",
    });
  });
});
