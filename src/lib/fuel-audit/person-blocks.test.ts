// Блоки шага «Находки»: чей блок и в каком порядке. Ошибка здесь не роняет экран — она
// кладёт замечание под чужое имя, и решение «нарушение» ложится не на того человека.
import { describe, expect, it } from "vitest";
import type { FindingRow } from "./findings-query";
import { findingBlockId, findingOwners, personBlocks, type BlockDriver, type BlockTx } from "./person-blocks";

let seq = 0;
function finding(over: Partial<FindingRow> = {}): FindingRow {
  seq += 1;
  return {
    id: `f${seq}`,
    rule: "A3",
    severity: "soft",
    subject_kind: "transaction",
    transaction_id: null,
    vehicle_id: null,
    card_id: null,
    period_from: "2026-10-01",
    period_to: "2026-10-15",
    details: {},
    status: "open",
    note: "",
    status_by: null,
    status_at: null,
    first_seen_at: "2026-10-16T08:00:00Z",
    last_seen_at: "2026-10-16T08:00:00Z",
    resolved_gone: false,
    ...over,
  };
}

const tx = (over: Partial<BlockTx> = {}): BlockTx => ({
  id: "t1",
  employee_id: "e-ion",
  card_id: "c1",
  card_number_raw: "482682",
  occurred_local: "2026-10-03T09:10",
  employee: { full_name: "Ion Popescu" },
  ...over,
});

const DRIVERS = new Map<string, BlockDriver>([["v1", { id: "e-ion", name: "Ion Popescu" }], ["v2", { id: "e-ana", name: "Ana Rusu" }]]);
const owner = (f: FindingRow, txs: BlockTx[] = [tx()], drivers = DRIVERS) => findingOwners([f], txs, drivers).get(f.id);

describe("findingOwners — чей это блок", () => {
  it("замечание по заправке — держатель карты в день заправки", () => {
    expect(owner(finding({ transaction_id: "t1", card_id: "c1", vehicle_id: "v2" }))).toEqual({
      kind: "person", key: "emp:e-ion", employeeId: "e-ion", name: "Ion Popescu",
    });
  });

  it("заправка без держателя — блок карты, а НЕ водитель машины: карты у него не было", () => {
    const f = finding({ transaction_id: "t1", card_id: "c1", vehicle_id: "v2" });
    expect(owner(f, [tx({ employee_id: null, employee: null })])).toEqual({ kind: "card", key: "card:c1", cardId: "c1", number: "482682" });
  });

  it("карты нет в реестре — блок по номеру из выписки, без пробелов и регистра", () => {
    const f = finding({ transaction_id: "t1" });
    expect(owner(f, [tx({ employee_id: null, employee: null, card_id: null, card_number_raw: "7008 4412" })]))
      .toMatchObject({ kind: "card", key: "cardnum:70084412", cardId: null });
  });

  it("заправки нет среди строк месяца и карты нет — блок машины, а без неё «без привязки»", () => {
    expect(owner(finding({ transaction_id: "gone", vehicle_id: "v9" }), [])).toEqual({ kind: "vehicle", key: "veh:v9", vehicleId: "v9" });
    expect(owner(finding({ transaction_id: "gone" }), [])).toEqual({ kind: "other", key: "other" });
  });

  it("по карте за день: держатель один — его блок", () => {
    const f = finding({ rule: "A8", subject_kind: "card_period", card_id: "c1", period_from: "2026-10-03", period_to: "2026-10-03", details: { card: "482682" } });
    const txs = [tx({ id: "a" }), tx({ id: "b", occurred_local: "2026-10-03T18:40" }), tx({ id: "c", employee_id: "e-ana", occurred_local: "2026-10-04T08:00" })];
    expect(owner(f, txs)).toMatchObject({ kind: "person", employeeId: "e-ion" });
  });

  it("по карте за день: карту передали посреди дня — блок карты, а не одного из двоих", () => {
    const f = finding({ rule: "A8", subject_kind: "card_period", card_id: "c1", period_from: "2026-10-03", period_to: "2026-10-03", details: { card: "482682" } });
    const txs = [tx({ id: "a" }), tx({ id: "b", employee_id: "e-ana", employee: { full_name: "Ana Rusu" }, occurred_local: "2026-10-03T18:40" })];
    expect(owner(f, txs)).toMatchObject({ kind: "card", key: "card:c1" });
  });

  it("по карте без связи с реестром — заправки ищутся по номеру из находки", () => {
    const f = finding({ rule: "A8", subject_kind: "card_period", period_from: "2026-10-03", period_to: "2026-10-03", details: { card: "4826 82" } });
    expect(owner(f, [tx({ card_id: null })])).toMatchObject({ kind: "person", employeeId: "e-ion" });
  });

  it("по машине за период — водитель периода; нет водителя — блок машины", () => {
    const base = { rule: "K", subject_kind: "vehicle_period" as const };
    expect(owner(finding({ ...base, vehicle_id: "v2" }))).toMatchObject({ kind: "person", employeeId: "e-ana", name: "Ana Rusu" });
    expect(owner(finding({ ...base, vehicle_id: "v7" }))).toEqual({ kind: "vehicle", key: "veh:v7", vehicleId: "v7" });
  });

  it("имя не прочиталось в заправке — берётся у водителя периода; блок тот же", () => {
    const f = finding({ transaction_id: "t1" });
    expect(owner(f, [tx({ employee: null })])).toEqual({ kind: "person", key: "emp:e-ion", employeeId: "e-ion", name: "Ion Popescu" });
    // Имени нет нигде — блок всё равно его: ключ — id, а не имя.
    expect(owner(f, [tx({ employee: null })], new Map())).toEqual({ kind: "person", key: "emp:e-ion", employeeId: "e-ion", name: null });
  });
});

describe("personBlocks — блоки и их порядок", () => {
  const txs = [
    tx({ id: "t-ion" }),
    tx({ id: "t-ana", employee_id: "e-ana", card_id: "c2", card_number_raw: "482690", employee: { full_name: "Ana Rusu" } }),
    tx({ id: "t-free", employee_id: null, employee: null, card_id: "c3", card_number_raw: "100" }),
  ];
  const rows = [
    finding({ id: "ion-hard", severity: "hard", transaction_id: "t-ion", card_id: "c1", vehicle_id: "v1" }),
    finding({ id: "card", transaction_id: "t-free", card_id: "c3" }),
    finding({ id: "ana", transaction_id: "t-ana", card_id: "c2", vehicle_id: "v2" }),
    finding({ id: "veh", rule: "N", subject_kind: "vehicle_period", vehicle_id: "v7" }),
    finding({ id: "ion-km", rule: "K", subject_kind: "vehicle_period", vehicle_id: "v1" }),
    finding({ id: "lost", transaction_id: "nope" }),
  ];
  const owners = findingOwners(rows, txs, DRIVERS);
  const blocks = personBlocks(rows, owners, new Map([["v7", "KW BL 7"]]));

  it("замечания одного человека — в одном блоке, сколько бы строк их ни разделяло", () => {
    const ion = blocks.find((b) => b.owner.key === "emp:e-ion");
    expect(ion?.rows.map((f) => f.id)).toEqual(["ion-hard", "ion-km"]);
    expect(ion).toMatchObject({ hard: 1, cardIds: ["c1"], vehicleIds: ["v1"] });
  });

  it("порядок — по имени, потом карты, машины и «без привязки»; от важности он не зависит", () => {
    expect(blocks.map((b) => b.owner.key)).toEqual(["emp:e-ana", "emp:e-ion", "card:c3", "veh:v7", "other"]);
    // Критичное решено и ушло из списка — оставшиеся блоки стоят в том же порядке.
    const after = personBlocks(rows.filter((f) => f.id !== "ion-hard"), owners, new Map([["v7", "KW BL 7"]]));
    expect(after.map((b) => b.owner.key)).toEqual(["emp:e-ana", "emp:e-ion", "card:c3", "veh:v7", "other"]);
  });

  it("ничего не теряется: сумма строк по блокам равна числу замечаний", () => {
    expect(blocks.reduce((n, b) => n + b.rows.length, 0)).toBe(rows.length);
  });

  it("тёзки — два блока: ключ — id, порядок между ними устойчив", () => {
    const twins = [
      tx({ id: "a", employee_id: "e-2", employee: { full_name: "Ion Popescu" } }),
      tx({ id: "b", employee_id: "e-1", employee: { full_name: "Ion Popescu" } }),
    ];
    const fs = [finding({ id: "fa", transaction_id: "a" }), finding({ id: "fb", transaction_id: "b" })];
    expect(personBlocks(fs, findingOwners(fs, twins, new Map())).map((b) => b.owner.key)).toEqual(["emp:e-1", "emp:e-2"]);
  });

  it("человек без имени — после названных, но до блоков карт", () => {
    const anon = [tx({ id: "a", employee_id: "e-x", employee: null }), tx({ id: "b" })];
    const fs = [finding({ id: "fa", transaction_id: "a" }), finding({ id: "fb", transaction_id: "b" }), finding({ id: "fc", transaction_id: "zz", card_id: "c9" })];
    expect(personBlocks(fs, findingOwners(fs, anon, new Map())).map((b) => b.owner.key)).toEqual(["emp:e-ion", "emp:e-x", "card:c9"]);
  });

  it("находка без владельца в карте — не пропадает, а встаёт в «без привязки»", () => {
    const f = finding({ id: "new" });
    expect(personBlocks([f], new Map()).map((b) => [b.owner.key, b.rows.length])).toEqual([["other", 1]]);
  });
});

describe("findingBlockId", () => {
  it("годный id: только буквы, цифры, _ и -", () => {
    expect(findingBlockId("decided", "emp:3f2a-9")).toBe("fb-decided-emp-3f2a-9");
    expect(findingBlockId("decided", "cardnum:7008 44/1")).toMatch(/^[A-Za-z0-9_-]+$/);
  });
  it("стабилен и различает ключи и списки", () => {
    expect(findingBlockId("open", "emp:1")).toBe(findingBlockId("open", "emp:1"));
    const ids = [findingBlockId("decided", "emp:1"), findingBlockId("decided", "card:1"), findingBlockId("decided", "veh:1"), findingBlockId("open", "emp:1"), findingBlockId("decided", "other")];
    expect(new Set(ids).size).toBe(ids.length);
  });
});
