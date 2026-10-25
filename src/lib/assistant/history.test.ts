import { describe, it, expect } from "vitest";
import { trimHistory, historyForMode, isGuideQuestion, maskPathIds, modeFor, MAX_HISTORY } from "./history";
import type { ChatMessage } from "./chat-types";

const msg = (i: number): ChatMessage => ({
  role: i % 2 ? "assistant" : "user",
  content: `m${i}`,
});

describe("trimHistory", () => {
  it("короткая история проходит как есть", () => {
    const h = [msg(0), msg(1)];
    expect(trimHistory(h)).toEqual(h);
  });

  it("длинная режется до MAX_HISTORY, хвост сохраняется, срез начинается с user", () => {
    const h = Array.from({ length: 51 }, (_, i) => msg(i));
    const out = trimHistory(h);
    expect(out.length).toBeLessThanOrEqual(MAX_HISTORY);
    expect(out[out.length - 1]).toEqual(h[50]);
    expect(out[0].role).toBe("user"); // Anthropic требует начинать с user
  });

  it("пустая история — пустой результат", () => {
    expect(trimHistory([])).toEqual([]);
  });
});

describe("historyForMode", () => {
  it("guide: несколько вопросов — одно сообщение user, последний вопрос в конце", () => {
    const h = [msg(0), msg(1), msg(2), msg(3), msg(4)];
    const out = historyForMode("guide", h);
    expect(out).toHaveLength(1);
    expect(out[0].role).toBe("user");
    expect(out[0].content).toBe(
      "Раньше в этом разговоре я спрашивал:\n- m0\n- m2\n\nСейчас спрашиваю: m4",
    );
    // Ответы ассистента (m1, m3) провайдеру не уходят.
    expect(out[0].content).not.toMatch(/m1|m3/);
  });

  it("guide: один вопрос — как есть, без обёртки", () => {
    expect(historyForMode("guide", [msg(0)])).toEqual([msg(0)]);
  });

  it("full возвращает историю без изменений", () => {
    const h = [msg(0), msg(1), msg(2)];
    expect(historyForMode("full", h)).toEqual(h);
  });

  it("пустая история остаётся пустой в обоих режимах", () => {
    expect(historyForMode("guide", [])).toEqual([]);
    expect(historyForMode("full", [])).toEqual([]);
  });
});

describe("modeFor", () => {
  it("согласие есть, клиент не возражает — full", () => {
    expect(modeFor(true, true)).toBe("full");
  });
  it("согласие есть, старый клиент без поля — full, как раньше", () => {
    expect(modeFor(true, undefined)).toBe("full");
  });
  it("согласие есть, но клиент в режиме без данных — guide (шапка не врёт)", () => {
    expect(modeFor(true, false)).toBe("guide");
  });
  it("согласия нет — guide при любом fullMode", () => {
    expect(modeFor(false, true)).toBe("guide");
    expect(modeFor(false, undefined)).toBe("guide");
    expect(modeFor(false, false)).toBe("guide");
  });
});

describe("maskPathIds", () => {
  it("uuid в пути — …", () => {
    expect(maskPathIds("/employees/3f1c2b4a-9d8e-4f7a-b6c5-1234567890ab/documents")).toBe(
      "/employees/…/documents",
    );
  });
  it("числа от трёх цифр и длинные hex-строки — …", () => {
    expect(maskPathIds("/fleet/12345")).toBe("/fleet/…");
    expect(maskPathIds("/fuel/abcdef0123456789abcd")).toBe("/fuel/…");
  });
  it("обычный путь без изменений", () => {
    expect(maskPathIds("/fleet")).toBe("/fleet");
    expect(maskPathIds("/daily/tours")).toBe("/daily/tours");
    expect(maskPathIds("/")).toBe("/");
  });
  it("query сохраняется", () => {
    expect(maskPathIds("/tourenplanung?view=day")).toBe("/tourenplanung?view=day");
    expect(maskPathIds("/employees/4711?tab=docs")).toBe("/employees/…?tab=docs");
  });
});

describe("isGuideQuestion: вопрос «как устроено» — поиск по справочнику обязателен", () => {
  it.each([
    "Как убрать тур в архив?",
    "Что будет, если водитель не вернул машину?",
    "Где посмотреть штрафы по водителю?",
    "почему машина показана как сломана",
    "Wie trage ich Urlaub ein?",
    "Was ist Abfahrtkontrolle?",
    "Cum adaug un angajat?",
    "How do I archive a tour?",
    "Nasıl izin eklerim?",
    "Jak dodać pracownika?",
  ])("%s → true", (q) => {
    expect(isGuideQuestion(q)).toBe(true);
  });
  it.each(["Сколько у нас машин?", "Кто завтра свободен?", "Мой автомобиль KW BL 54 в порядке?", "Покажи штрафы Müller", ""])(
    "%s → false",
    (q) => {
      expect(isGuideQuestion(q)).toBe(false);
    },
  );
});
