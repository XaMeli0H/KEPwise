import { describe, expect, it } from "vitest";
import { newMark, onboardingMarkLabel, parseMark } from "./onboarding-marks";
import { messagesFor } from "@/lib/i18n/messages";

describe("parseMark", () => {
  it("пустое значение — не сделано", () => {
    for (const v of [undefined, null, false, ""]) expect(parseMark(v)).toBeNull();
  });

  it("старые поколения: true и дата — сделано, автора нет", () => {
    expect(parseMark(true)).toEqual({ at: null, by: null });
    expect(parseMark("2026-09-10T08:00:00.000Z")).toEqual({ at: "2026-09-10T08:00:00.000Z", by: null });
  });

  it("новая отметка — когда и кто", () => {
    const m = newMark("user-1", new Date("2026-09-12T10:00:00Z"));
    expect(m).toEqual({ at: "2026-09-12T10:00:00.000Z", by: "user-1" });
    expect(parseMark(m)).toEqual(m);
  });

  it("мусор в объекте не роняет карточку", () => {
    expect(parseMark({ at: 5, by: {} })).toEqual({ at: null, by: null });
  });
});

describe("отметка из акта передачи (204)", () => {
  const ru = messagesFor("ru");
  const t = (k: string) => ru[k] ?? k;
  const opts = { tz: "Europe/Berlin", locale: "ru", t };

  it("разбирается как «из акта», поле source есть только у неё", () => {
    const v = { at: "2026-09-20T08:00:00+00:00", by: "u1", source: "handover", ref: "h1" };
    expect(parseMark(v)).toEqual({ at: "2026-09-20T08:00:00+00:00", by: "u1", source: "handover" });
    expect(parseMark({ at: "2026-09-20T08:00:00Z", by: "u1" })).not.toHaveProperty("source");
  });

  it("подпись — «автоматически по акту передачи от ДД.ММ.ГГГГ», без имени", () => {
    const label = onboardingMarkLabel({ at: "2026-09-20T08:00:00+00:00", by: "u1", source: "handover" }, { ...opts, author: "Анна" });
    expect(label).toBe("автоматически по акту передачи от 20.09.2026");
  });

  it("дата карты — голый день, не съезжает на вчера", () => {
    const label = onboardingMarkLabel({ at: "2026-09-03", by: "u1", source: "handover" }, { ...opts, tz: "America/New_York" });
    expect(label).toBe("автоматически по акту передачи от 03.09.2026");
  });

  it("акт карты: полдень дня передачи в поясе фирмы — тот же день в подписи", () => {
    // 204 пишет occurred_on 03.09 как 12:00 Europe/Berlin = 10:00Z.
    const label = onboardingMarkLabel({ at: "2026-09-03T10:00:00+00:00", by: "u1", source: "handover" }, opts);
    expect(label).toBe("автоматически по акту передачи от 03.09.2026");
  });

  it("граница полуночи по Берлину: 22:30Z — это уже следующий день", () => {
    const label = onboardingMarkLabel({ at: "2026-09-27T22:30:00+00:00", by: "u1", source: "handover" }, opts);
    expect(label).toBe("автоматически по акту передачи от 28.09.2026");
  });

  it("ручная отметка — имя и дата со временем", () => {
    const label = onboardingMarkLabel({ at: "2026-09-12T10:00:00Z", by: "u1" }, { ...opts, author: "Анна" });
    expect(label).toBe("Анна · 12.09.2026, 12:00");
  });
});
