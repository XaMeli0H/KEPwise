import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";

/**
 * Топливные карты (ночной аудит 27.09) — по исходнику: гарды, которые не видны в типах.
 */
const actions = readFileSync("src/lib/actions/cards.ts", "utf8");
const pins = readFileSync("src/lib/cards/pins.ts", "utf8");
const pinBox = readFileSync("src/components/cards/card-pin-box.tsx", "utf8");
const statusButtons = readFileSync("src/components/cards/card-status-buttons.tsx", "utf8");
const registry = readFileSync("src/app/(app)/cards/registry/page.tsx", "utf8");
const query = readFileSync("src/lib/cards/query.ts", "utf8");
const wizard = readFileSync("src/components/cards/card-handover-wizard.tsx", "utf8");

const migDir = "supabase/migrations";
const m189 = readdirSync(migDir).find((f) => /_189_/.test(f));
const sql = m189 ? readFileSync(`${migDir}/${m189}`, "utf8") : "";

const section = (from: string, to?: string) =>
  actions.slice(actions.indexOf(from), to ? actions.indexOf(to) : undefined);

describe("H1: дата передачи не раньше последней записи журнала", () => {
  it("выдача/возврат и замена проверяют дату на сервере", () => {
    // Обе границы (последняя запись и день переноса, 198) — одной проверкой; отказ базы
    // о дате (гонка) переводится словами, а не «Ошибка».
    expect(section("async function recordHandover", "async function replaceFuelCardInner")).toContain("handoverDateRefusal(");
    expect(section("async function replaceFuelCardInner", "async function moveCardLabel")).toContain("handoverDateRefusal(");
    expect(section("async function handoverDateRefusal", "export async function addCardHandover")).toContain("lastHandoverOn(");
    expect(section("async function handoverDateRefusal", "export async function addCardHandover")).toContain("lastMoveOn(");
    expect(section("async function recordHandover", "async function replaceFuelCardInner")).toContain("handoverDateDbErrorKey(");
    expect(section("async function replaceFuelCardInner", "async function moveCardLabel")).toContain("handoverDateDbErrorKey(");
  });
  it("replace_fuel_card в 189 отказывает сама (одна транзакция, зовётся напрямую)", () => {
    expect(m189).toBeTruthy();
    const fn = sql.slice(sql.indexOf("function public.replace_fuel_card"), sql.indexOf("revoke all on function public.replace_fuel_card"));
    expect(fn).toContain("raise exception 'handover_before_last'");
    expect(fn).toMatch(/h\.card_id in \(p_old_card, p_new_card\)/);
  });
  it("мастер не даёт выбрать дату раньше последней передачи", () => {
    expect(wizard).toMatch(/type="date"[^>]*min=\{minDate\}/);
  });
});

describe("M2, M5: PIN", () => {
  it("пустое поле PIN больше не стирает PIN; удаление — отдельным действием", () => {
    const save = section("export async function saveCardPin", "export async function deleteCardPin");
    expect(save).toContain("isValidPin(");
    expect(save).not.toContain("clearCardPin(");
    expect(actions).toContain("export async function deleteCardPin");
    expect(pinBox).toContain('confirm(t("fcPinDeleteConfirm"))');
    expect(pinBox).toContain("disabled={pending || !pinReady}");
  });
  it("просмотр PIN fail-closed: без записи в журнал PIN не отдаётся", () => {
    const reveal = pins.slice(pins.indexOf("export async function revealCardPin"));
    expect(reveal).toMatch(/fuel_card_pin_access[\s\S]{0,200}\.select\("id"\)/);
    expect(reveal).toContain('"errPinLogFailed"');
  });
});

describe("M3, M4: архив и статусы", () => {
  it("реестр: чип «Архив», счётчик без архивных", () => {
    expect(registry).toContain('"fcFilterArchived"');
    expect(registry).toContain("liveCount");
  });
  it("утерянная — «Вернуть в работу», у архивной нет «Заблокировать»; сервер проверяет переход", () => {
    expect(statusButtons).toMatch(/status === "lost" && \([\s\S]{0,200}fcFoundBackToWork/);
    expect(statusButtons).toMatch(/status === "active" && \([\s\S]{0,160}fcBlock/);
    expect(actions).toContain("statusTransitionAllowed(");
  });
});

describe("M4, M6, M7: реестр и карточка", () => {
  it("перерасход в реестре — тем же порогом, что /fuel (решение 32)", () => {
    expect(registry).toContain("c.overspend");
    expect(registry).not.toContain("pct > 0");
    expect(query).toContain("cardConsumptionVerdict(");
  });
  it("имена авторов журнала — функцией 189, с пометкой поддержки", () => {
    expect(query).toContain('rpc("fuel_card_journal_authors"');
    const fn = sql.slice(sql.indexOf("function public.fuel_card_journal_authors"));
    expect(fn).toContain("security definer");
    expect(fn).toContain("current_user_has_module(p_org, 'fuel')");
    expect(fn).toContain("platform_admins");
  });
  it("карточка карты не грузит журнал топлива фирмы, всех сотрудников и машины", () => {
    const getCard = query.slice(query.indexOf("export async function getCard("), query.indexOf("export type JournalAuthor"));
    expect(getCard).not.toContain("getFuelOverview(");
    expect(getCard).not.toMatch(/from\("employees"\)/);
  });
  it("реестр не читает все заправки фирмы ради списка месяцев", () => {
    const getCards = query.slice(query.indexOf("export async function getCards("), query.indexOf("/** Заправка самой карты"));
    expect(getCards).not.toContain("getFuelMonthsByVehicle(");
    expect(getCards).not.toContain("getFuelMonthForVehicles(");
    expect(getCards).toContain("monthlyFuelByVehicle(");
  });
  it("0 в норме или лимите — «без лимита», а не немое «Ошибка»", () => {
    expect(actions).toContain("cardNumbers(input)");
    expect(actions).not.toContain("consumptionNorm ?? null");
  });
  it("обычная передача пересчитывает только свою карту; полный проход — лишь при смене номера", () => {
    expect(actions).toContain('recomputeAfterHandover(session, "handover", [input.cardId])');
    // Смена номера (QA 28.09, S2): полный проход здесь И область карты (новый и прежний номер)
    // в соседних локациях — иначе заправки головной остались бы за старым номером.
    const update = section("export async function updateCard", "export async function setCardStatus");
    expect(update).toContain('recomputeAfterHandover(session, "card number change", [id]');
    expect(update).toContain("fullHere: true");
    expect(update).toContain("extraNumbers:");
    const helper = section("async function recomputeAfterHandover", "async function requireFuelAccess");
    expect(helper).toContain("recomputeQuietly(");
    expect(helper.indexOf("opts.fullHere")).toBeLessThan(helper.indexOf("recomputeQuietly("));
  });
});

// 01.10: в режиме поддержки пункта «Перенести» не было — цели считались по членствам
// провайдера (их нет), а база дала бы запись в депо только по сессии на нём самом.
describe("перенос карты из режима поддержки", () => {
  const page = readFileSync("src/app/(app)/cards/registry/[id]/page.tsx", "utf8");
  it("цели у поддержки — локации компании, не членства", () => {
    expect(page).toMatch(/session\.observerMode[\s\S]{0,200}session\.supportMode \? session\.depots/);
  });
  it("действие переносит сессию поддержки на цель до вызова базы", () => {
    const move = section("export async function moveCardToLocation", "export async function voidCardHandover");
    expect(move.indexOf("carrySupportSession(")).toBeGreaterThan(-1);
    expect(move.indexOf("carrySupportSession(")).toBeLessThan(move.indexOf('rpc("move_fuel_card_to_location"'));
  });
});
