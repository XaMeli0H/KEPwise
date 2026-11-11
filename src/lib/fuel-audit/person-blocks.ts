// src/lib/fuel-audit/person-blocks.ts — замечания шага «Находки» блоками по человеку.
//
// Зачем (письмо аудитора 11.11): плоский список сортирован по важности и литрам, поэтому
// замечания одного человека стоят в разных местах. Аудитор «открывает человека, проверяет
// всё и идёт дальше» — а потом встречает его же ниже и начинает заново. Блок по человеку
// совпадает с правилом продукта «водитель — якорь, машина следует за ним».
//
// Чей блок — решает ОДНО правило, и оно не зависит от того, кто смотрит экран: ключ блока —
// id сотрудника, карты или машины, а не имя. Имя не прочиталось — блок тот же, в заголовке
// остаются номера карт и госномера.
//
//   • замечание по одной заправке — держатель карты в день заправки
//     (`fuel_transactions.employee_id`); держателя нет — блок КАРТЫ;
//   • по карте за день (A8) — держатель по заправкам этой карты в этот день, если он один;
//     двое (карту передали посреди дня) или никого — блок карты;
//   • по машине за период (расход, пробег, одометр) — водитель машины за период, тот же,
//     что в подписи «госномер · водитель» (`periodDrivers`); нет — блок МАШИНЫ.
//
// Заправку без держателя карты к водителю машины не относим (прогулка 11.11, п. 6):
// решение «нарушение» легло бы на человека, у которого карты не было.
//
// Чистая логика, без I/O: заправки месяца и водителей периода страница уже прочитала.
import { cardKeyOf } from "./finding-details";
import type { FindingRow } from "./findings-query";

/** Заправка в той части, что нужна правилу; настоящая строка списка шире. */
export type BlockTx = {
  id: string;
  employee_id: string | null;
  card_id: string | null;
  card_number_raw: string;
  /** «2026-09-20T17:16» в поясе организации. */
  occurred_local: string;
  employee: { full_name: string } | null;
};

/** Водитель машины за период. */
export type BlockDriver = { id: string; name: string };

export type BlockOwner =
  | { kind: "person"; key: string; employeeId: string; name: string | null }
  | { kind: "card"; key: string; cardId: string | null; number: string }
  | { kind: "vehicle"; key: string; vehicleId: string }
  | { kind: "other"; key: "other" };

const OTHER: BlockOwner = { kind: "other", key: "other" };

function detailsCard(f: Pick<FindingRow, "details">): string {
  const raw = (f.details as Record<string, unknown> | null)?.card;
  return typeof raw === "string" || typeof raw === "number" ? String(raw) : "";
}

/**
 * Находка → чей это блок. `txs` — заправки месяца (в том числе аннулированные: находка по
 * такой заправке остаётся у её держателя), `drivers` — машина → водитель периода.
 */
export function findingOwners(
  findings: readonly FindingRow[],
  txs: readonly BlockTx[],
  drivers: ReadonlyMap<string, BlockDriver>,
): Map<string, BlockOwner> {
  const txById = new Map(txs.map((tx) => [tx.id, tx]));
  // Имя человека берём из любого места, где оно прочиталось: строка заправки могла прийти
  // без имени, а водитель периода — с ним, и наоборот.
  const names = new Map<string, string>();
  for (const tx of txs) {
    if (tx.employee_id && tx.employee?.full_name && !names.has(tx.employee_id)) names.set(tx.employee_id, tx.employee.full_name);
  }
  for (const d of drivers.values()) if (d.name && !names.has(d.id)) names.set(d.id, d.name);

  const person = (employeeId: string): BlockOwner => ({
    kind: "person", key: `emp:${employeeId}`, employeeId, name: names.get(employeeId) ?? null,
  });
  const card = (cardId: string | null, number: string): BlockOwner | null => {
    if (cardId) return { kind: "card", key: `card:${cardId}`, cardId, number };
    const key = cardKeyOf(number);
    return key ? { kind: "card", key: `cardnum:${key}`, cardId: null, number } : null;
  };
  const vehicle = (vehicleId: string | null): BlockOwner | null =>
    vehicleId ? { kind: "vehicle", key: `veh:${vehicleId}`, vehicleId } : null;

  const out = new Map<string, BlockOwner>();
  for (const f of findings) {
    let owner: BlockOwner | null = null;
    if (f.subject_kind === "transaction") {
      const tx = f.transaction_id ? txById.get(f.transaction_id) : undefined;
      owner = tx?.employee_id
        ? person(tx.employee_id)
        : (card(f.card_id ?? tx?.card_id ?? null, tx?.card_number_raw ?? detailsCard(f)) ?? vehicle(f.vehicle_id));
    } else if (f.subject_kind === "card_period") {
      const number = detailsCard(f);
      const numberKey = cardKeyOf(number);
      const from = f.period_from ?? "";
      const to = f.period_to ?? "";
      const holders = new Set<string>();
      for (const tx of txs) {
        if (!tx.employee_id) continue;
        // Карта находки: по связи с реестром, а без неё — по номеру из выписки (как ключ A8).
        const same = f.card_id ? tx.card_id === f.card_id : Boolean(numberKey) && cardKeyOf(tx.card_number_raw) === numberKey;
        if (!same) continue;
        const day = tx.occurred_local.slice(0, 10);
        if (from && to && day >= from && day <= to) holders.add(tx.employee_id);
      }
      owner = holders.size === 1 ? person([...holders][0]) : (card(f.card_id, number) ?? vehicle(f.vehicle_id));
    } else {
      const driver = f.vehicle_id ? drivers.get(f.vehicle_id) : undefined;
      owner = driver ? person(driver.id) : vehicle(f.vehicle_id);
    }
    out.set(f.id, owner ?? OTHER);
  }
  return out;
}

export type FindingBlock = {
  owner: BlockOwner;
  /** Замечания блока в том порядке, в каком пришли (критичные раньше, затем по литрам). */
  rows: FindingRow[];
  /** Сколько из них критичных. */
  hard: number;
  /** Карты и машины замечаний блока — для заголовка, без повторов, в порядке появления. */
  cardIds: string[];
  vehicleIds: string[];
};

const KIND_ORDER: Record<BlockOwner["kind"], number> = { person: 0, card: 1, vehicle: 2, other: 3 };
// Локаль порядка фиксирована: список не должен перестраиваться от языка интерфейса.
const COLLATOR = new Intl.Collator("de", { numeric: true, sensitivity: "base" });

/**
 * Строки списка → блоки. Порядок блоков — по имени (затем блоки карт по номеру, машин по
 * госномеру, «без привязки» в конце) и НЕ зависит от важности замечаний внутри: когда
 * человек выносит решение, блок остаётся на месте, а не уезжает из-под рук (прогулка
 * 11.11, п. 4). Критичные видны числом в заголовке блока.
 *
 * `plates` — машина → госномер: по нему сортируются блоки машин.
 */
export function personBlocks(
  rows: readonly FindingRow[],
  owners: ReadonlyMap<string, BlockOwner>,
  plates: ReadonlyMap<string, string> = new Map(),
): FindingBlock[] {
  const byKey = new Map<string, FindingBlock>();
  for (const f of rows) {
    const owner = owners.get(f.id) ?? OTHER;
    const block = byKey.get(owner.key) ?? { owner, rows: [], hard: 0, cardIds: [], vehicleIds: [] };
    block.rows.push(f);
    if (f.severity === "hard") block.hard += 1;
    if (f.card_id && !block.cardIds.includes(f.card_id)) block.cardIds.push(f.card_id);
    if (f.vehicle_id && !block.vehicleIds.includes(f.vehicle_id)) block.vehicleIds.push(f.vehicle_id);
    byKey.set(owner.key, block);
  }
  const sortText = (o: BlockOwner): string =>
    o.kind === "person" ? (o.name ?? "") : o.kind === "card" ? o.number : o.kind === "vehicle" ? (plates.get(o.vehicleId) ?? "") : "";
  return [...byKey.values()].sort((a, b) => {
    const byKind = KIND_ORDER[a.owner.kind] - KIND_ORDER[b.owner.kind];
    if (byKind !== 0) return byKind;
    const ta = sortText(a.owner);
    const tb = sortText(b.owner);
    // Без подписи (имя не прочиталось) — после подписанных своего вида.
    if (Boolean(ta) !== Boolean(tb)) return ta ? -1 : 1;
    // Последний ключ — id: тёзки и одинаковые номера не должны меняться местами.
    return COLLATOR.compare(ta, tb) || a.owner.key.localeCompare(b.owner.key);
  });
}

/**
 * Годный для адреса `id` блока человека в списке шага «Находки»: `fb-decided-emp-<uuid>`.
 * Ключ владельца содержит двоеточие, а id в адресе — только буквы, цифры, `_` и `-`.
 * Блок на экране и ссылка из «Итога месяца» строят id этой функцией, больше нигде.
 */
export function findingBlockId(listId: string, ownerKey: string): string {
  return `fb-${listId}-${ownerKey}`.replace(/[^A-Za-z0-9_-]/g, "-");
}
