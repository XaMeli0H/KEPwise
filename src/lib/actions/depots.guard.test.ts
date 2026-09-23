import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * Переезд между локациями: границы читаем по исходнику — поднимать базу ради
 * этого дороже, чем сверить решения, которые легко потерять при следующей
 * правке. Приём тот же, что в fuel-invoices.guard.test.ts.
 */
const action = readFileSync("src/lib/actions/depots.ts", "utf8");
const dialog = readFileSync("src/components/locations/move-to-location.tsx", "utf8");

/** Тело одной функции: без границы слайс тянет весь остаток файла. */
function fn(src: string, name: string): string {
  const from = src.indexOf(`async function ${name}`);
  expect(from).toBeGreaterThan(0);
  const next = src.indexOf("\nexport ", from + 1);
  return next > 0 ? src.slice(from, next) : src.slice(from);
}

describe("переезд между локациями", () => {
  const move = fn(action, "moveTo");

  it("активную локацию не переключает: остаёмся там, откуда переводим", () => {
    // Решение владельца 23.09: переводят пачкой, и после каждого человека
    // кадровика выбрасывало в чужое подразделение.
    expect(move).not.toContain("store.set(ACTIVE_ORG_COOKIE");
    expect(move).not.toContain("ACTIVE_ORG_COOKIE, targetId");
  });

  it("след остаётся в журнале ОБЕИХ локаций", () => {
    expect(move).toContain("recordAuditEvent");
    expect(move).toContain("new Set([from, targetId])");
  });

  it("экран после переезда возвращает в список своей локации, а не на карточку", () => {
    // Карточки переехавшего в этой локации уже нет — `basePath` дал бы «не найдено».
    expect(dialog).toContain("const listPath =");
    expect(dialog).toContain("router.replace(listPath)");
    expect(dialog).toContain("moved ? listPath : basePath");
  });

  it("дыру в журнале карт по-прежнему показываем, не закрывая панель", () => {
    expect(dialog).toContain("locMoveCardsJournalWarn");
    expect(dialog).toContain("setMoved(true)");
  });
});
