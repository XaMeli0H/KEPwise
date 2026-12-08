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
    // С 07.10 куку ставит общий помощник — и он здесь тоже не нужен.
    expect(move).not.toContain("setActiveOrgCookie(");
  });

  it("след остаётся в журнале ОБЕИХ локаций", () => {
    expect(move).toContain("recordAuditEvent");
    expect(move).toContain("new Set([from, targetId])");
  });

  it("экран после переезда возвращает в список своей локации, а не на карточку", () => {
    // Карточки переехавшего в этой локации уже нет — `basePath` дал бы «не найдено».
    expect(dialog).toContain("const listPath =");
    expect(dialog).toContain("router.replace(listPath)");
    // Не переехал (передумал) — шаг назад к карточке, а не replace на неё (второй экран в истории, 17.10).
    expect(dialog).toContain("moved ? router.replace(listPath) : leave.back(basePath)");
  });

  it("дыру в журнале карт по-прежнему показываем, не закрывая панель", () => {
    expect(dialog).toContain("locMoveCardsJournalWarn");
    expect(dialog).toContain("setMoved(true)");
  });
});

describe("массовый перевод", () => {
  const many = fn(action, "moveManyToLocation");
  const preview = fn(action, "moveImpactPreview");
  const bar = readFileSync("src/components/locations/bulk-move-bar.tsx", "utf8");
  const select = readFileSync("src/components/locations/bulk-select.tsx", "utf8");

  it("потолок проверяется на сервере, а не только в счётчике панели", () => {
    expect(many).toContain("BULK_MOVE_MAX");
    expect(many).toContain("errTooMany");
  });

  it("падение одного не останавливает остальных, и причина сохраняется поимённо", () => {
    // Решение владельца 23.09: «в любом случае пишем причину, по которой не
    // удалось переместить».
    expect(many).toContain("catch");
    expect(many).toContain("ok: false");
    expect(bar).toContain("bulkResultFail");
    expect(bar).toContain("labels[f.id]");
  });

  it("везём по одному и по порядку: общий счётчик номеров не терпит гонки", () => {
    expect(many).toContain("for (const id of ids)");
    expect(many).not.toContain("Promise.all");
  });

  it("цена названа ДО подтверждения, включая тех, кто не поедет", () => {
    expect(preview).toContain("tourBlocked");
    // Строки цены живут в общем блоке (291): его показывают и массовый перевод, и перевод
    // с карточки.
    const lines = readFileSync("src/components/locations/move-impact-lines.tsx", "utf8");
    expect(bar).toContain("MoveImpactLines");
    expect(readFileSync("src/components/locations/move-to-location.tsx", "utf8")).toContain("MoveImpactLines");
    for (const key of ["moveCardStays", "moveDriverBlocked", "moveAlongVehicleFrom", "bulkTourBlocked"]) {
      expect(lines).toContain(key);
    }
  });

  it("источник переезда и цены — только активная локация, для людей и машин (R24, 04.10)", () => {
    // Выбор в браузере переживает смену локации в соседней вкладке; строка
    // другой локации компании не должна уехать невидимо — обратного пути нет.
    const move = fn(action, "moveTo");
    expect(move).toContain('.from("employees")');
    expect(move).toContain('.from("vehicles")');
    expect(move.match(/\.eq\("organization_id", sourceOrgId\)/g)).toHaveLength(2);
    expect(move).not.toContain('.in("organization_id", depotIds)');
    expect(preview.match(/\.eq\("organization_id", sourceOrgId\)/g)).toHaveLength(2);
    expect(preview).not.toContain('.in("organization_id", depotIds)');
    // А в панель с клиента уходят только id из этого списка.
    expect(bar).toContain("ids");
    const lists = [
      readFileSync("src/components/personnel/employee-search-list.tsx", "utf8"),
      readFileSync("src/components/fleet/fleet-search-list.tsx", "utf8"),
    ];
    for (const l of lists) {
      expect(l).toContain("sel.ids.filter((id) => Object.hasOwn(bulk.labels, id))");
      expect(l).toContain("bulk?.currentId)");
    }
  });

  it("выбор переживает смену фильтра и «назад» выходит из режима", () => {
    expect(select).toContain("sessionStorage");
    expect(select).toContain("popstate");
  });
});
