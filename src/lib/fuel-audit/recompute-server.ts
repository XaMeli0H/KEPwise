// src/lib/fuel-audit/recompute-server.ts — пересчёт привязки и цены. Общий для импорта, цен,
// передач карт и закреплений. Идемпотентен: пишет только изменившиеся строки.
// Одна плохая строка не останавливает организацию: она считается в failed, остальные пишутся.
//
// С 230 топливо одно на фирму: заправки лежат в ГОЛОВНОЙ организации, а зовут пересчёт из
// любой локации (передача карты в депо, закрепление машины, обход, импорт). Поэтому вход —
// id любой локации компании, и каждая функция сама приводит его к голове (`fuelHeadOf`).
// Прежний обход «соседних локаций» (201) больше не нужен: один проход по голове и есть вся
// компания — второй проход по депо искал бы заправки там, где их по устройству нет.
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { readAll } from "@/lib/supabase/paged";
import { loadResolveContext } from "./query";
import { chunk, derivedChanged, scopeQueries, toNum, toNumOrNull, updatedHalves, type ScopeInput } from "./recompute-diff";
import { resolveTransaction, type ResolveInput } from "./resolve";
import { fuelHeadOf } from "./fuel-org-server";
import type { FuelTransactionResolution } from "@/types/database";

type Row = ResolveInput & {
  id: string;
  card_id: string | null; employee_id: string | null; vehicle_id: string | null;
  resolution: FuelTransactionResolution; price_id: string | null;
  net_price: number | string | null; net_amount: number | string | null;
};

const ROW_COLUMNS =
  "id, provider, card_number_raw, card_label_raw, occurred_at, occurred_local, product, station_id, liters, vehicle_override_id, " +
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

/**
 * `orgId` — любая локация компании: заправки читаются и пишутся в голове, а сама локация
 * остаётся «своей» для резолвера (см. `ResolveContext.home`).
 */
export async function recomputeTransactions(
  orgId: string,
  tz: string,
  /**
   * `client` — только для вызова изнутри уже проверенного действия, которое само пишет журнал
   * сервисным ключом (увольнение, release-server): у кадровика может не быть права fuel, и
   * пересчёт его сессией тихо обновил бы ноль строк. По умолчанию — сессия пользователя.
   */
  opts: { ids?: string[]; client?: RecomputeClient } = {},
  /**
   * `halves` — половины счёта строк, которые этот проход действительно переписал (без повторов):
   * по ним вызывающий может обновить находки ровно там, где что-то изменилось.
   */
): Promise<{ updated: number; failed: number; halves: string[] }> {
  if (opts.ids && opts.ids.length === 0) return { updated: 0, failed: 0, halves: [] };
  const supabase = opts.client ?? await createClient();
  const head = await fuelHeadOf(orgId);
  const ctx = await loadResolveContext(orgId, tz, supabase);

  const idGroups: (string[] | null)[] = opts.ids ? chunk([...new Set(opts.ids)], IDS_PER_QUERY) : [null];
  const rows: Row[] = [];
  for (const ids of idGroups) {
    const { data, error } = await readAll<Row>((from, to) =>
      (ids
        ? supabase.from("fuel_transactions").select(ROW_COLUMNS).eq("organization_id", head).is("voided_at", null).in("id", ids).order("id").range(from, to)
        : supabase.from("fuel_transactions").select(ROW_COLUMNS).eq("organization_id", head).is("voided_at", null).order("id").range(from, to)
      ).overrideTypes<Row[], { merge: false }>(),
    );
    // Без полного списка пересчёт тихо пропустил бы строки — пусть вызывающий узнает.
    if (error) throw new Error(`fuel-audit recompute read: ${error.message}`);
    rows.push(...data);
  }

  let updated = 0;
  let failed = 0;
  // Строки, чей update подтверждён базой.
  const changed: { occurred_local: string }[] = [];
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
          .eq("id", row.id).eq("organization_id", head).select("id");
        if (error) throw error;
        // Ноль строк без ошибки — отказ RLS; считаем провалом, а не успехом.
        if (data?.length) {
          updated += 1;
          changed.push({ occurred_local: row.occurred_local });
        } else failed += 1;
      } catch (e) {
        console.error("fuel-audit recompute update", row.id, e);
        failed += 1;
      }
    });
  }

  for (const batch of chunk(writes, WRITE_BATCH)) {
    await Promise.all(batch.map((w) => w()));
  }
  return { updated, failed, halves: updatedHalves(changed) };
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
 * только за явным «Повторить» у предупреждения о неполном пересчёте (`recomputeAuditNow`,
 * право `fuel: edit`) и за действиями самого «Топлива» (цена, импорт).
 */
export type RecomputeScope = ScopeInput;

/**
 * Id заправок компании, попадающих в область. Что именно спрашивать — решает чистая
 * `scopeQueries` (она же обрезает пробелы и отсеивает пустое); здесь только запросы.
 * Каждый — с головой компании вызывающего и со списком значений: чужую строку сюда не
 * притащить даже сервисным ключом.
 */
async function scopedRows(client: RecomputeClient, orgId: string, scope: RecomputeScope): Promise<{ id: string; day: string }[]> {
  const head = await fuelHeadOf(orgId);
  const found = new Map<string, string>();
  for (const { column, values } of scopeQueries(scope)) {
    for (const group of chunk(values, IDS_PER_QUERY)) {
      const { data, error } = await readAll<{ id: string; occurred_local: string }>((from, to) =>
        client.from("fuel_transactions").select("id, occurred_local")
          .eq("organization_id", head).in(column, group).order("id").range(from, to),
      );
      // Неполный список = тихо недосчитанный пересчёт; пусть вызывающий узнает (он логирует).
      if (error) throw new Error(`fuel-audit recompute scope ${column}: ${error.message}`);
      for (const r of data) found.set(r.id, String(r.occurred_local).slice(0, 10));
    }
  }
  return [...found].map(([id, day]) => ({ id, day }));
}

/**
 * Пересчёт после действия ДРУГОГО модуля — закрепления машины, переезда сотрудника,
 * импорта. «Выстрелил и забыл»: привязка производная, её отставание не повод отменять
 * то, что человек уже сделал, поэтому провал уходит в лог, а не наружу (догонит следующий
 * пересчёт). Звать РОВНО ОДИН РАЗ на действие человека, а не на строку цикла, и всегда
 * с областью (`scope`) — см. `RecomputeScope`.
 *
 * ПОЧЕМУ СЕРВИСНЫЙ КЛИЕНТ ПО УМОЛЧАНИЮ. Закрепление меняет `fleet: edit`, переезд —
 * админ компании, импорт — `hr`/`fleet`. Права `fuel` у них может не быть, а update
 * `fuel_transactions` закрыт `fuel_edit_company_ids()` (230): их сессией RLS отказала бы
 * молча — ноль строк без ошибки, заправки остались бы за прежней машиной. Ровно та
 * тишина, ради которой пересчёт и зовут. Тот же довод, что у освобождения при
 * увольнении (`src/lib/personnel/release-server.ts`), и та же узость:
 *   • звать только ПОСЛЕ гарда действия и подтверждённой записи;
 *   • пересчёт адресован голове одной компании (каждый запрос с `organization_id` головы);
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
    // Область ищется в голове компании (230): заправки всей фирмы лежат там, где бы ни жили
    // карта, водитель или машина. Один проход — вся компания; обхода депо больше нет.
    const ids = (await scopedRows(client, orgId, opts.scope)).map((r) => r.id);
    // Область пустая — пересчитывать нечего: ни одной заправки этого водителя, машины
    // или карты в топливе фирмы нет.
    if (ids.length > 0) {
      const { failed } = await recomputeTransactions(orgId, tz, { ids, client });
      if (failed > 0) console.error(`[${where}] fuel recompute: failed rows`, failed);
    }
  } catch (e) {
    console.error(`[${where}] fuel recompute:`, e);
  }
}
