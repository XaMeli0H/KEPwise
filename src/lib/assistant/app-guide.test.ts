// Сторож справочника ассистента.
//
// Промпт обещает пользователю: «Ты знаешь программу от и до». Пока справочник
// отставал от приложения, обещание было ложью с последствиями: на вопрос «номер
// сотрудника подставляется сам?» ассистент отвечал по аналогии с номером машины
// («присваивается автоматически») — уверенно и неверно. Пробел в справочнике
// опаснее пустого ответа.
//
// Поэтому: каждый экран приложения обязан быть упомянут в справочнике. Карта
// маршрутов — та же, что у QA (qa/map.json, `npm run qa:map`), так что новый
// раздел появляется в ней сам, и тест падает до релиза, а не после.
//
// Границы сторожа: он держит ТОЛЬКО наличие пути. Что правила описаны верно и
// не протухли — машина проверить не может; это обязанность того, кто выпускает
// релиз (см. AGENTS.md и шапку app-guide.ts).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { APP_GUIDE } from "./app-guide";

const ROOT = join(import.meta.dirname, "..", "..", "..");

/**
 * Экраны, которых в справочнике быть не должно.
 * `/platform…` — кабинет провайдера на отдельном адресе: клиент туда не попадает,
 * и рассказывать ему о нём нечего.
 */
const NOT_FOR_CUSTOMERS = /^\/platform(\/|$)/;

interface MapRoute {
  route: string;
  file: string;
}

function appRoutes(): string[] {
  const map = JSON.parse(readFileSync(join(ROOT, "qa", "map.json"), "utf8")) as {
    routes: MapRoute[];
  };
  return map.routes.map((r) => r.route).filter((r) => !NOT_FOR_CUSTOMERS.test(r));
}

/** `/fleet/[id]/damage` → `/fleet/…/damage`: в справочнике параметр пишется многоточием. */
function guideForm(route: string): string {
  return route.replace(/\[[^\]]+\]/g, "…");
}

describe("справочник ассистента", () => {
  it("знает каждый экран приложения", () => {
    const missing = appRoutes()
      .map(guideForm)
      .filter((path) => !APP_GUIDE.includes(path));

    expect(
      missing,
      `Эти экраны есть в приложении, но их нет в справочнике ассистента:\n${missing.join("\n")}\n\n` +
        "Добавь строку в src/lib/assistant/app-guide.ts — что там лежит и как этим\n" +
        "пользуются. Иначе на вопрос об этом разделе ассистент ответит по аналогии\n" +
        "с соседним, то есть соврёт. Карта маршрутов обновляется `npm run qa:map`.",
    ).toEqual([]);
  });

  it("не рассказывает клиенту про кабинет провайдера", () => {
    expect(APP_GUIDE).not.toContain("/platform");
  });

  it("не пустой и покрывает правила, а не только пути", () => {
    // Справочник из одних маршрутов отвечает «где нажать», но не «как устроено» —
    // а спрашивают именно второе (практика и контракт, откат импорта, права).
    expect(APP_GUIDE.length).toBeGreaterThan(4000);
    for (const anchor of ["ПРАВИЛА", "Практика и контракт", "ОТКАТ ИМПОРТА", "ПРАВА"]) {
      expect(APP_GUIDE, `в справочнике нет раздела «${anchor}»`).toContain(anchor);
    }
  });
});
