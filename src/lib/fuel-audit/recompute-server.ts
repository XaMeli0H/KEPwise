// src/lib/fuel-audit/recompute-server.ts — пересчёт привязки и цены. Общий для импорта, цен,
// передач карт и закреплений. Идемпотентен: пишет только изменившиеся строки.
// Одна плохая строка не останавливает организацию: она считается в failed, остальные пишутся.
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { readAll } from "@/lib/supabase/paged";
import { loadResolveContext } from "./query";
import { chunk, derivedChanged, toNum, toNumOrNull } from "./recompute-diff";
import { resolveTransaction, type ResolveInput } from "./resolve";
import type { FuelTransactionResolution } from "@/types/database";

type Row = ResolveInput & {
  id: string;
  card_id: string | null; employee_id: string | null; vehicle_id: string | null;
  resolution: FuelTransactionResolution; price_id: string | null;
  net_price: number | string | null; net_amount: number | string | null;
};

const ROW_COLUMNS =
  "id, provider, card_number_raw, occurred_at, occurred_local, product, station_id, liters, vehicle_override_id, " +
  "card_id, employee_id, vehicle_id, resolution, price_id, net_price, net_amount";

/** Сколько id в одном `in(...)`: 200 uuid ≈ 7,5 КБ адреса — с запасом под лимит URL. */
const IDS_PER_QUERY = 200;
/** Одновременных update — бережём пул соединений PostgREST. */
const WRITE_BATCH = 20;

/**
 * Гонка: пересчёт со старым контекстом может перезаписать значения параллельного, более свежего
 * пересчёта. Лечится сам следующим пересчётом (импорт, сохранение цены, передачи карты). Для пилота
 * приемлемо.
 */
export type RecomputeClient = Awaited<ReturnType<typeof createClient>>;

export async function recomputeTransactions(
  orgId: string,
  tz: string,
  /**
   * `client` — только для вызова изнутри уже проверенного действия, которое само пишет журнал
   * сервисным ключом (увольнение, release-server): у кадровика может не быть права fuel, и
   * пересчёт его сессией тихо обновил бы ноль строк. По умолчанию — сессия пользователя.
   */
  opts: { ids?: string[]; client?: RecomputeClient } = {},
): Promise<{ updated: number; failed: number }> {
  if (opts.ids && opts.ids.length === 0) return { updated: 0, failed: 0 };
  const supabase = opts.client ?? await createClient();
  const ctx = await loadResolveContext(orgId, tz, supabase);

  const idGroups: (string[] | null)[] = opts.ids ? chunk([...new Set(opts.ids)], IDS_PER_QUERY) : [null];
  const rows: Row[] = [];
  for (const ids of idGroups) {
    const { data, error } = await readAll<Row>((from, to) =>
      (ids
        ? supabase.from("fuel_transactions").select(ROW_COLUMNS).eq("organization_id", orgId).is("voided_at", null).in("id", ids).order("id").range(from, to)
        : supabase.from("fuel_transactions").select(ROW_COLUMNS).eq("organization_id", orgId).is("voided_at", null).order("id").range(from, to)
      ).overrideTypes<Row[], { merge: false }>(),
    );
    // Без полного списка пересчёт тихо пропустил бы строки — пусть вызывающий узнает.
    if (error) throw new Error(`fuel-audit recompute read: ${error.message}`);
    rows.push(...data);
  }

  let updated = 0;
  let failed = 0;
  const now = new Date().toISOString();

  const writes: (() => Promise<void>)[] = [];
  for (const row of rows) {
    let fresh;
    try {
      fresh = resolveTransaction(
        { ...row, liters: toNum(row.liters) },
        ctx,
      );
    } catch (e) {
      console.error("fuel-audit recompute resolve", row.id, e);
      failed += 1;
      continue;
    }
    if (!derivedChanged({ ...row, net_price: toNumOrNull(row.net_price), net_amount: toNumOrNull(row.net_amount) }, fresh)) continue;
    const patch = { ...fresh, resolved_at: now };
    writes.push(async () => {
      try {
        const { data, error } = await supabase.from("fuel_transactions").update(patch)
          .eq("id", row.id).eq("organization_id", orgId).select("id");
        if (error) throw error;
        // Ноль строк без ошибки — отказ RLS; считаем провалом, а не успехом.
        if (data?.length) updated += 1;
        else failed += 1;
      } catch (e) {
        console.error("fuel-audit recompute update", row.id, e);
        failed += 1;
      }
    });
  }

  for (const batch of chunk(writes, WRITE_BATCH)) {
    await Promise.all(batch.map((w) => w()));
  }
  return { updated, failed };
}

/**
 * Что изменилось у вызывающего. По этому набору собираются id заправок, чью привязку
 * надо пересчитать, — и только они.
 *
 * ПОЧЕМУ ОБЛАСТЬ ОБЯЗАТЕЛЬНА. Полный проход читает всю таблицу заправок организации и
 * весь контекст привязки. У того, кто меняет закрепление, права `fuel` может не быть
 * вовсе (`fleet: edit`), а идёт этот проход под сервисным ключом — то есть проверить
 * право по устройству нельзя. Гнать всю таблицу по поводу одной передачи машины значит
 * дать любому с `fleet: edit` кнопку «перебери мне всё топливо». Полный проход остаётся
 * только за явной кнопкой «Пересчитать» (`recomputeAll`, право `fuel: edit`).
 */
export type RecomputeScope = {
  /** Держатели, чья привязка могла измениться: прежний и новый водитель. */
  employeeIds?: (string | null | undefined)[];
  vehicleIds?: (string | null | undefined)[];
  cardIds?: (string | null | undefined)[];
};

const definedIds = (xs?: (string | null | undefined)[]) =>
  [...new Set((xs ?? []).filter((x): x is string => typeof x === "string" && x.length > 0))];

/**
 * Id заправок организации, попадающих в область. Каждый запрос — со своей организацией и
 * со списком значений: чужую строку сюда не притащить даже сервисным ключом.
 */
async function scopedIds(client: RecomputeClient, orgId: string, scope: RecomputeScope): Promise<string[]> {
  const found = new Set<string>();
  const byColumn = async (column: "employee_id" | "vehicle_id" | "card_id", values: string[]) => {
    if (values.length === 0) return;
    for (const group of chunk(values, IDS_PER_QUERY)) {
      const { data, error } = await readAll<{ id: string }>((from, to) =>
        client.from("fuel_transactions").select("id")
          .eq("organization_id", orgId).in(column, group).order("id").range(from, to),
      );
      // Неполный список = тихо недосчитанный пересчёт; пусть вызывающий узнает (он логирует).
      if (error) throw new Error(`fuel-audit recompute scope ${column}: ${error.message}`);
      for (const r of data) found.add(r.id);
    }
  };
  await byColumn("employee_id", definedIds(scope.employeeIds));
  await byColumn("vehicle_id", definedIds(scope.vehicleIds));
  await byColumn("card_id", definedIds(scope.cardIds));
  return [...found];
}

/**
 * Пересчёт после действия ДРУГОГО модуля — закрепления машины, переезда сотрудника,
 * импорта. «Выстрелил и забыл»: привязка производная, её отставание не повод отменять
 * то, что человек уже сделал, поэтому провал уходит в лог, а не наружу («Пересчитать»
 * догонит). Звать РОВНО ОДИН РАЗ на действие человека, а не на строку цикла, и всегда
 * с областью (`scope`) — см. `RecomputeScope`.
 *
 * ПОЧЕМУ СЕРВИСНЫЙ КЛИЕНТ ПО УМОЛЧАНИЮ. Закрепление меняет `fleet: edit`, переезд —
 * админ компании, импорт — `hr`/`fleet`. Права `fuel` у них может не быть, а update
 * `fuel_transactions` закрыт `edit_org_ids('fuel')` (151): их сессией RLS отказала бы
 * молча — ноль строк без ошибки, заправки остались бы за прежней машиной. Ровно та
 * тишина, ради которой пересчёт и зовут. Тот же довод, что у освобождения при
 * увольнении (`src/lib/personnel/release-server.ts`), и та же узость:
 *   • звать только ПОСЛЕ гарда действия и подтверждённой записи;
 *   • пересчёт адресован одной организации (каждый запрос с `organization_id`);
 *   • пишутся только производные поля привязки и цены, произвольного патча нет.
 * Действие, у которого право `fuel: edit` уже проверено (карты, цены, сама заправка),
 * передаёт свой клиент — сервисный ключ там не нужен.
 */
export async function recomputeQuietly(
  orgId: string,
  tz: string,
  /** Откуда позвали — попадает в лог: «[fleet] fuel recompute…». */
  where: string,
  opts: { scope: RecomputeScope; client?: RecomputeClient },
): Promise<void> {
  try {
    const client = opts.client ?? (createAdminClient() as unknown as RecomputeClient);
    const ids = await scopedIds(client, orgId, opts.scope);
    // Область пустая — пересчитывать нечего: ни одной заправки этого водителя,
    // машины или карты в организации нет.
    if (ids.length === 0) return;
    const { failed } = await recomputeTransactions(orgId, tz, { ids, client });
    if (failed > 0) console.error(`[${where}] fuel recompute: failed rows`, failed);
  } catch (e) {
    console.error(`[${where}] fuel recompute:`, e);
  }
}
