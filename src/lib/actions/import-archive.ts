"use server";

// Архив импорта: список загрузок, ссылка на исходник и откат.
//
// Откат — самое опасное действие во всём импорте: он пишет поверх текущих
// данных. Поэтому здесь всё построено вокруг двух вещей — права на каждый
// затронутый модуль (а не на «импорт вообще») и честное число правок, которые
// откат унесёт вместе с собой.

import { revalidatePath } from "next/cache";
import { syncTankLitersLater } from "@/lib/telematics/kepgeo-tank-sync";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  SubscriptionReadOnlyError, canWrite, getSessionContext, hasModuleEditRight, hasOrgContext, refuseEdit,
} from "@/lib/auth/session";
import { rollbackAccessBlock, type RollbackAccessBlock } from "@/lib/import/access-state";
import { explainDbError } from "./explain-error";
import { getSignedUrl } from "@/lib/storage/client";
import { recordAuditEvent } from "@/lib/audit/log";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { todayIn } from "@/lib/i18n/datetime";
import {
  planRollback,
  restorePatch,
  rollbackBlock,
  type RollbackBlock,
  type SnapshotRow,
  rowWrite,
  ROW_MISSING_KEY,
} from "@/lib/import/rollback";
import type { ImportRun } from "@/types/database";
import { releaseEmployeeHoldings } from "@/lib/personnel/release-server";
import { vehiclesHeldBy } from "@/lib/personnel/held-vehicles-server";
import { syncVehicleAssignment } from "@/lib/fleet/assignment-server";
import { systemHandoverDate } from "@/lib/cards/journal-date";
import { IMPORT_ROLLBACK_NOTE_KEY, changedCardNumbers, holderChangeHandovers } from "@/lib/cards/holder-change";
import { recomputeQuietly } from "@/lib/fuel-audit/recompute-server";
import { currentAndPreviousHalves, recomputeFindingsQuietly } from "@/lib/fuel-audit/findings-server";
import { companyCardNumberTaken } from "@/lib/fuel-audit/company-check";
import { EDITABLE_ITEM_FIELDS } from "@/lib/inventory/input";
import { removeItemFiles } from "@/lib/inventory/files-server";
import { inventoryOrgId } from "@/lib/inventory/org";

/** Таблицы, которые правит импорт, и модуль, дающий право их вернуть. */
const MODULE_BY_TABLE = {
  employees: "hr",
  vehicles: "fleet",
  fuel_cards: "fuel",
  employee_documents: "hr",
  vehicle_documents: "fleet",
  tours: "hr",
  insurance_policies: "insurance",
  insurance_premiums: "insurance",
  // «Инвентарь» (225): вещи и места, заведённые листом «Inventar».
  inventory_items: "inventory",
  inventory_places: "inventory",
  // «Bußgelder» (275): штрафы, заведённые листом; откат — import_rollback_fines.
  fines: "incidents",
} as const;

/**
 * Что из снимка вещи возвращается. У вещи клиенту выдан UPDATE только на
 * описательные колонки (223): место, количество, статус и списание меняют
 * функции с журналом. Импорт их и не трогал — а вернуть фото или чек, добавленные
 * после импорта, значило бы оторвать файл от карточки.
 */
const INVENTORY_RESTORE = new Set<string>(EDITABLE_ITEM_FIELDS);

/**
 * Отказы удаления вещи, которые не ошибка отката: у вещи история (спек 6.1 п. 2)
 * или она в открытом пересчёте (Inventursperre). Причины разные — и человеку
 * они называются по отдельности: вторая пройдёт сама, когда пересчёт закроют.
 */
const INVENTORY_HAS_HISTORY = "item_has_history";
const INVENTORY_IN_COUNT = "item_in_open_count";

/**
 * Созданные импортом строки без своего «архива»: документы и ступени взносов
 * не архивируются, а удаляются — за ними ничьих отметок не бывает. Удаление
 * идёт с проверкой результата: политика может отказать молча (ступени взносов
 * удаляет только владелец организации), и тогда человек должен это увидеть.
 */
const DELETE_ON_ROLLBACK = new Set<string>([
  "employee_documents",
  "vehicle_documents",
  "insurance_policies",
  "insurance_premiums",
]);

type TrackedTable = keyof typeof MODULE_BY_TABLE;

/**
 * Организация, в которой лежит строка таблицы. Загрузка (`import_runs`, снимки)
 * живёт на активной локации загружающего, а вещи и места «Инвентаря» — на головной
 * организации фирмы (240). Загрузки, сделанные ДО 240 в депо, тоже: миграция
 * перенесла их вещи и места на голову с теми же id, и откат ищет их по фирме и id
 * из снимков, а не по организации загрузки.
 */
type RowOrgs = { run: string; inventory: string };
function rowOrgOf(table: string, orgs: RowOrgs): string {
  return table === "inventory_items" || table === "inventory_places" ? orgs.inventory : orgs.run;
}

/**
 * Строка «Инвентаря», которую человек не нашёл своим клиентом, — её нет или RLS её
 * прячет (место, которого человек не видит или не правит)? Служебным ключом, по id
 * из снимка загрузки и фирме из сессии — не из запроса. Ответ различает «уже
 * удалили» (не ошибка отката) и «нет прав» (ошибка, названная человеку).
 */
async function inventoryRowExists(table: "inventory_items" | "inventory_places", id: string, headId: string) {
  const { data, error } = await createAdminClient()
    .from(table)
    .select("id")
    .eq("id", id)
    .eq("organization_id", headId)
    .maybeSingle();
  // Не смогли спросить — считаем, что есть: «нет прав» честнее, чем молча «удалено».
  return Boolean(data) || Boolean(error);
}

/**
 * Колонки, которые из снимка не пишем обратно.
 *
 * `id`/`organization_id` — ключ, по нему и ищем. `created_at` неизменен по
 * смыслу. `updated_at` ставит триггер: записав старое значение, мы бы скрыли
 * сам факт отката. `is_driver` — производное от должности, его считает триггер.
 * `current_odometer` — тоже производное: его считает триггер 157 по живым точкам
 * журнала. Возвращая пробег из снимка, откат вписал бы в счётчик число, которого
 * в журнале нет, — и оно стёрлось бы при первом же аннулировании точки этой
 * машины, а до тех пор врало бы напоминанию о ТО и расчёту расхода. Пробег
 * возвращают аннулированием точки, а не откатом загрузки.
 * `user_id` — связь карточки с аккаунтом входа: импорт её не пишет, а менять её
 * может только админ фирмы (триггер 197, SEC1). Вернув её из снимка, откат у
 * кадровика упал бы на строке, а у админа молча перепривязал бы вход.
 */
const SKIP_COLUMNS = new Set([
  "id",
  "organization_id",
  "created_at",
  "updated_at",
  "is_driver",
  "current_odometer",
  "user_id",
]);

export interface RollbackPreview {
  /** Сколько записей вернём к прежним значениям. */
  restore: number;
  /** Сколько созданных импортом уйдут в архив. */
  archive: number;
  /** Сколько из затронутых правили руками после импорта. */
  editedAfter: number;
  /** Почему откат недоступен; `null` — доступен. */
  /**
   * `hidden_rows` — у человека право есть, но часть строк загрузки лежит в местах
   * «Инвентаря», которых он не видит (243, R16): откатить может тот, кто видит все.
   * `check_failed` — это не удалось проверить (сбой запроса): откат закрыт, но причина
   * честная — «не проверили», а не «не видишь».
   */
  block: RollbackBlock | "no_permission" | "subscription_read_only" | "hidden_rows" | "check_failed" | "nothing";
  /** Правки после импорта посчитать не удалось — число `editedAfter` неполно. */
  editedUnknown: boolean;
}

export interface RollbackResult {
  restored: number;
  archived: number;
  errors: string[];
  /** Вещи «Инвентаря», которые откат не удалил: у них уже есть история. */
  kept?: number;
  /** Вещи «Инвентаря», которые откат не удалил: они в открытом пересчёте. */
  inCount?: number;
  /** Машины, у которых текущий статус отличался от снимка: откат статус не возвращает, он остался как сейчас. */
  statusKept?: number;
  /** Сотрудники, которых откат НЕ увёл в архив: за ними закреплена машина (17.10). */
  keptWithVehicle?: number;
  /** Сотрудники, которых откат НЕ увёл в архив: после импорта им выдан аккаунт входа. */
  keptWithAccount?: number;
  /** Штрафы, которые откат удалил (без файлов, истории и статуса) — «Bußgelder». */
  finesDeleted?: number;
  /** Штрафы, которые откат аннулировал: у них уже есть следы работы. */
  finesVoided?: number;
}

async function loadRun(runId: string) {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  const supabase = await createClient();
  const orgId = session.organization.id;
  // RLS уже отсекает чужую организацию и чужое направление, но условие по
  // организации оставляем: запрос ходит по идентификатору из формы.
  const { data: run } = await supabase
    .from("import_runs")
    .select("*")
    .eq("id", runId)
    .eq("organization_id", orgId)
    .maybeSingle<ImportRun>();
  if (!run) throw new ActionError("notFound");
  const orgs: RowOrgs = { run: orgId, inventory: inventoryOrgId(session) };
  return { session, supabase, orgId, orgs, run };
}

type Db = Awaited<ReturnType<typeof createClient>>;

/** Сколько снимков читаем за один запрос: у PostgREST потолок строк на ответ. */
const PAGE = 500;
/** Идентификаторов в одном `in(...)`: длинный список не влезает в строку запроса. */
const CHUNK = 100;

/** Снимки загрузки плюс текущие отметки правки затронутых строк. */
async function loadSnapshots(supabase: Db, orgs: RowOrgs, runId: string) {
  // Читаем страницами. Одним запросом нельзя: PostgREST отдаёт не больше
  // тысячи строк, и на смешанном файле откат молча обрывался бы на первой
  // тысяче — а отметка «откачено» ставится один раз, и остальное потерялось бы
  // навсегда.
  const snapshots: SnapshotRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("import_row_snapshots")
      .select("table_name, record_id, before, seq")
      .eq("run_id", runId)
      .order("seq", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new ActionError(explainDbError(error));
    const page = data ?? [];
    for (const s of page) {
      snapshots.push({
        table: s.table_name as string,
        record_id: s.record_id as string,
        before: (s.before ?? null) as Record<string, unknown> | null,
      });
    }
    if (page.length < PAGE) break;
  }

  const byTable = new Map<TrackedTable, string[]>();
  for (const row of snapshots) {
    if (!Object.hasOwn(MODULE_BY_TABLE, row.table)) continue;
    const table = row.table as TrackedTable;
    const list = byTable.get(table) ?? [];
    list.push(row.record_id);
    byTable.set(table, list);
  }

  const updatedAt = new Map<string, string>();
  // «Не знаем, правили ли» — отдельное состояние. Молча показать «правок нет»
  // нельзя: ровно этим числом человек и решает, откатывать ли.
  let editedUnknown = false;
  for (const [table, ids] of byTable) {
    for (let i = 0; i < ids.length; i += CHUNK) {
      const { data: rows, error } = await supabase
        .from(table)
        .select("id, updated_at")
        .eq("organization_id", rowOrgOf(table, orgs))
        .in("id", ids.slice(i, i + CHUNK));
      if (error) {
        editedUnknown = true;
        continue;
      }
      for (const r of rows ?? []) updatedAt.set(r.id as string, r.updated_at as string);
    }
  }

  return { snapshots, byTable, updatedAt, editedUnknown };
}

/**
 * Право на откат — это право на КАЖДЫЙ затронутый модуль, а не на импорт в
 * целом. Смешанный файл трогает и кадры, и автопарк: у кого только автопарк,
 * тот не должен одним нажатием переписать кадровые карточки.
 */
function accessBlock(
  session: Parameters<typeof canWrite>[0],
  byTable: Map<TrackedTable, string[]>,
): RollbackAccessBlock {
  // Право и подписка — разные причины (17.11.2026): админ при «только просмотр»
  // читал «Нет прав на все затронутые разделы», хотя права у него есть.
  return rollbackAccessBlock(
    [...byTable.keys()].map((table) => MODULE_BY_TABLE[table]),
    (m) => hasModuleEditRight(session, m),
    canWrite(session),
  );
}

/**
 * Снимки вещей и мест «Инвентаря», которых человек не видит (243, R16): база их ему не
 * отдаёт, и план отката без них молча пропустил бы живые записи — а заявка на откат
 * одноразовая, второй раз их никто не откатит. Есть такие — откат закрыт своей причиной
 * (`rollback_hidden_rows`, а не голое «нет прав»): его сделает тот, кто видит все места
 * загрузки. Не смогли спросить — откат тоже закрыт (отказ честнее молча неполного
 * отката), но своей причиной `failed`: человеку не говорим «не видишь», если не знаем.
 * Загрузки без листа «Инвентаря» не спрашиваем.
 */
async function hiddenSnapshotsCheck(supabase: Db, run: ImportRun): Promise<"none" | "hidden" | "failed"> {
  if (!run.sheet.includes("inventory")) return "none";
  const { data, error } = await supabase.rpc("import_run_hidden_snapshots", { p_run: run.id });
  if (error) {
    console.error("[import rollback] hidden snapshots:", error.message);
    return "failed";
  }
  return typeof data === "number" && data > 0 ? "hidden" : "none";
}

/**
 * Смена водителя тура откатом — в журнал тура тем же форматом, что экран (scheduling.ts):
 * `assigned { employee_id }` / `unassigned { employee_id: null, removed_employee_id }`.
 * Жалобы верят последнему такому событию (258, driver-resolve): без него откат молча менял
 * бы водителя, а жалоба называла бы прежнего уверенно. Журнал не роняет уже применённый
 * откат — сбой в лог, как у общего события отката ниже.
 */
async function logTourHolderChange(
  orgId: string,
  actorId: string,
  tourId: string,
  from: string | null,
  to: string | null,
): Promise<void> {
  try {
    await recordAuditEvent({
      organizationId: orgId,
      actorId,
      entityType: "tour",
      entityId: tourId,
      action: to ? "assigned" : "unassigned",
      payload: to
        ? { employee_id: to, source: "import_rollback" }
        : { employee_id: null, removed_employee_id: from, source: "import_rollback" },
    });
  } catch (e) {
    console.error("[import rollback] tour audit failed:", e);
  }
}

export async function previewRollback(runId: string): Promise<RollbackPreview> {
  const { session, supabase, orgs, run } = await loadRun(runId);
  const [{ snapshots, byTable, updatedAt, editedUnknown }, hidden] = await Promise.all([
    loadSnapshots(supabase, orgs, runId),
    hiddenSnapshotsCheck(supabase, run),
  ]);
  const plan = planRollback(snapshots, updatedAt, run.finished_at ?? run.created_at);

  // Порядок причин — от самой объясняющей к остальным: сперва «уже откачено» и
  // срок, потом права, и только потом «нечего откатывать».
  const block =
    rollbackBlock(run, new Date()) ??
    (accessBlock(session, byTable) ??
      (hidden === "hidden"
        ? "hidden_rows"
        : hidden === "failed"
          ? "check_failed"
      // Ни одного снимка по известным таблицам — откатывать нечего, и метку
      // «откачено» за это ставить не за что.
      : byTable.size === 0
        ? "nothing"
        : null));

  return {
    restore: plan.restore.length,
    archive: plan.archive.length,
    editedAfter: plan.editedAfter,
    block,
    editedUnknown,
  };
}

export async function rollbackImport(runId: string): Promise<RollbackResult> {
  const { session, supabase, orgId, orgs, run } = await loadRun(runId);
  const { snapshots, byTable, updatedAt } = await loadSnapshots(supabase, orgs, runId);
  const headId = orgs.inventory;

  // Права проверяем до заявки: заявка необратима, а отказ по правам должен
  // оставлять загрузку откатываемой.
  const denied = accessBlock(session, byTable);
  if (denied === "subscription_read_only") throw new SubscriptionReadOnlyError();
  if (denied) throw refuseEdit(session, "forbidden");
  const hidden = await hiddenSnapshotsCheck(supabase, run);
  if (hidden === "hidden") throw new ActionError("rollback_hidden_rows");
  if (hidden === "failed") throw new ActionError("rollback_check_failed");
  if (!snapshots.length || byTable.size === 0) throw new ActionError("nothing_to_rollback");
  // Быстрый ответ на понятную причину, чтобы человек увидел «уже откачено», а
  // не безымянный отказ заявки.
  const blocked = rollbackBlock(run, new Date());
  if (blocked) throw new ActionError(blocked === "already" ? "already_rolled_back" : "rollback_expired");

  // Право на откат забираем ОДНИМ запросом и ДО восстановления строк: срок и
  // «уже откачено» проверяются там же, в базе. Прерванный посередине откат
  // чинится руками по снимкам — они на месте; двойной откат затирает всё, что
  // сделали после первого, и чинить это нечем.
  const { data: claimed, error: claimError } = await supabase.rpc("claim_import_rollback", {
    p_run: runId,
  });
  if (claimError) throw new ActionError(explainDbError(claimError));
  if (!claimed) throw new ActionError("already_rolled_back");

  const plan = planRollback(snapshots, updatedAt, run.finished_at ?? run.created_at);
  // Штрафы — одним вызовом базы, СРАЗУ после заявки: функция требует свежую заявку
  // этого же человека (окно 10 минут). Решение «удалить или аннулировать» — за базой
  // (275), поэтому строки `fines` ниже поимённо не архивируются.
  let finesDeleted = 0;
  let finesVoided = 0;
  let finesArchived = 0;
  const earlyErrors: string[] = [];
  if (plan.archive.some((r) => r.table === "fines")) {
    const { data: finesRes, error: finesErr } = await supabase.rpc("import_rollback_fines", { p_run_id: runId });
    if (finesErr) {
      console.error("[import rollback] fines:", finesErr.message);
      earlyErrors.push(explainDbError(finesErr));
    } else {
      const first = Array.isArray(finesRes) ? finesRes[0] : finesRes;
      finesDeleted = Number(first?.deleted ?? 0);
      finesVoided = Number(first?.voided ?? 0);
      finesArchived = finesDeleted + finesVoided;
    }
  }
  // Откат возвращает сотрудникам прежние маршрут и километры вне тура и гасит туры,
  // заведённые импортом, — оба числа ожидаемого пробега (§ 5.7, решение 44). Считаем по
  // плану, а не по факту записи: пересчёт «выстрелил и забыл», и лишний прогон дешевле
  // пропущенного.
  const routeTouched = [...plan.restore, ...plan.archive].some(
    (r) => r.table === "employees" || r.table === "tours",
  );
  const errors: string[] = [...earlyErrors];
  let statusKept = 0;
  let restored = 0;
  let archived = finesArchived;
  // Возврат снимка карты меняет держателя — а держателя заправок резолвер читает ТОЛЬКО по
  // журналу передач (решение контролёра 23). Без записи карта показывала бы одного человека,
  // журнал — другого, а заправки остались бы за вторым.
  const rollbackNote = t(resolveLocale(session.profile?.locale), IMPORT_ROLLBACK_NOTE_KEY);
  const rollbackToday = todayIn(session.organization!.timezone);
  // Откат возвращает машины прежним водителям и держателей прежним картам — это те же
  // смены, от которых производна привязка заправок (спек § 5.1). Копим, кого задели, и
  // пересчитываем ОДИН раз в конце и только по ним: строк в откате столько же, сколько
  // в файле, а полный проход — за кнопкой «Пересчитать» (см. RecomputeScope).
  const fuelTouch = {
    employeeIds: new Set<string>(),
    vehicleIds: new Set<string>(),
    cardIds: new Set<string>(),
    // Номера карт, вернувшиеся из снимка: строки нового номера по card_id не найти.
    cardNumbers: new Set<string>(),
  };

  // Возврат идёт в обратном порядке: если одну строку импорт трогал дважды,
  // последним применится самый ранний снимок — то есть исходное состояние.
  for (const row of [...plan.restore].reverse()) {
    if (!Object.hasOwn(MODULE_BY_TABLE, row.table) || !row.before) continue;
    // Снимок до 215 — адрес одной строкой: restorePatch разберёт его в три колонки.
    // Статус машины откат не возвращает НИКОГДА: пока открыт ремонт, его держит триггер (248) и
    // «возврат» молча не сработал бы; а снимок, взятый при открытом ремонте, вернул бы «Сломана»
    // уже после закрытия ремонта, без ремонта и без события в истории.
    const patch = restorePatch(row.table, row.before, SKIP_COLUMNS);
    if (row.table === "vehicles") delete patch.status;
    if (row.table === "vehicles" && typeof row.before.status === "string") {
      const { data: cur, error: curErr } = await supabase
        .from("vehicles")
        .select("status")
        .eq("id", row.record_id)
        .eq("organization_id", orgId)
        .maybeSingle();
      // Не прочитали — считаем «статус остался как есть» (мы его всё равно не пишем).
      if (curErr) console.error("[import rollback] vehicle status pre-read:", curErr.message);
      if (cur && cur.status !== row.before.status) statusKept += 1;
    }
    // У вещи «Инвентаря» — только описательные колонки (столбцовое право 223).
    if (row.table === "inventory_items") {
      for (const key of Object.keys(patch)) if (!INVENTORY_RESTORE.has(key)) delete patch[key];
    }
    // Снимок ДО может вернуть машину прежнему водителю (задача assignVehicles
    // закрепила нового) — читаем текущего ДО апдейта, чтобы после сравнить и
    // отметить смену в истории так же, как любой другой путь (спек § 6.5).
    let currentDriver: string | null = null;
    const touchesDriver = row.table === "vehicles" && "assigned_employee_id" in patch;
    if (touchesDriver) {
      const { data: current } = await supabase
        .from("vehicles")
        .select("assigned_employee_id")
        .eq("id", row.record_id)
        .eq("organization_id", orgId)
        .maybeSingle();
      currentDriver = (current?.assigned_employee_id as string | null) ?? null;
    }
    // Тур: снимок может вернуть прежнего водителя или снять импортного — читаем текущего
    // ДО апдейта, чтобы после записать смену в журнал тура (по нему жалобы определяют
    // водителя, 258).
    let currentTourHolder: string | null = null;
    const touchesTourHolder = row.table === "tours" && "assigned_employee_id" in patch;
    if (touchesTourHolder) {
      const { data: current } = await supabase
        .from("tours")
        .select("assigned_employee_id")
        .eq("id", row.record_id)
        .eq("organization_id", orgId)
        .maybeSingle();
      currentTourHolder = (current?.assigned_employee_id as string | null) ?? null;
    }
    // То же для держателя карты и её НОМЕРА: читаем ДО апдейта, чтобы после отметить
    // смену в журнале передач и собрать область пересчёта заправок.
    let currentHolder: string | null = null;
    let currentNumber: string | null = null;
    const isCard = row.table === "fuel_cards";
    const touchesHolder = isCard && "current_holder_id" in patch;
    // Номер карты — ключ, по которому строка выписки находит карту (`card_number_raw`).
    // Откат возвращает его из снимка, значит заправки и старого, и вернувшегося номера
    // надо перепривязать: ровно та дыра, что была у импорта до пункта 16.
    const touchesNumber = isCard && "card_number" in patch;
    if (touchesHolder || touchesNumber) {
      const { data: current, error: currentErr } = await supabase
        .from("fuel_cards")
        .select("current_holder_id, card_number, provider, status")
        .eq("id", row.record_id)
        .eq("organization_id", orgId)
        .maybeSingle();
      // Не прочитали — журнал и область соберутся неполно; молчать об этом нельзя.
      if (currentErr) console.error("[import rollback] card pre-read:", currentErr.message);
      currentHolder = (current?.current_holder_id as string | null) ?? null;
      currentNumber = (current?.card_number as string | null) ?? null;
      // Снимок возвращает СТАРЫЙ номер (или выводит карту из архива) — а его за это время
      // могли завести живой картой в другой локации компании. Уникальность номера — по
      // компании (201, S6), как у addCard: два живых номера — заправки уйдут не той карте.
      // Эту строку не возвращаем, остальные откатываются.
      if (touchesNumber) {
        const str = (v: unknown) => (typeof v === "string" ? v : "");
        const nextNumber = str(patch.card_number);
        const nextProvider = "provider" in patch ? str(patch.provider) : str(current?.provider);
        const nextStatus = "status" in patch ? str(patch.status) : str(current?.status);
        const becomesLive =
          nextStatus !== "archived" &&
          (str(current?.status) === "archived" ||
            nextNumber.trim() !== (currentNumber ?? "").trim() ||
            nextProvider.trim().toLowerCase() !== str(current?.provider).trim().toLowerCase());
        if (becomesLive && nextNumber.trim()) {
          const taken = await companyCardNumberTaken(orgId, nextProvider, nextNumber);
          if (taken !== false) {
            // В список — только ключ: экран переводит errors[0] через t().
            errors.push(taken ? "errCardNumberInOtherLocation" : "error");
            continue;
          }
        }
      }
    }
    // Снимок меняет водителя машины — сервисным ключом (265): сессия пользователя
    // меняет водителя только актом, а откат загрузки возвращает то, что поставил файл.
    // Право «Автопарк: изменять» на таблицу vehicles проверил accessBlock выше,
    // правка привязана к строке и организации снимка.
    const driverChanges =
      touchesDriver && ((patch.assigned_employee_id as string | null | undefined) ?? null) !== currentDriver;
    // Служебным ключом идёт ТОЛЬКО водитель (ревью безопасности 17.10): снимок пишет
    // человек с правом импорта, и подделанный снимок не должен протащить мимо проверок
    // базы другие поля машины. Остальное — сессией пользователя, как раньше. Водитель из
    // снимка — только сотрудник этой организации.
    const nextDriverId = driverChanges ? ((patch.assigned_employee_id as string | null | undefined) ?? null) : null;
    if (driverChanges && nextDriverId) {
      const { data: owner } = await supabase
        .from("employees")
        .select("id")
        .eq("id", nextDriverId)
        .eq("organization_id", orgId)
        .maybeSingle();
      if (!owner) {
        errors.push("errNoRightsHere");
        continue;
      }
    }
    const restPatch = driverChanges
      ? Object.fromEntries(Object.entries(patch).filter(([k]) => k !== "assigned_employee_id"))
      : patch;
    // `.select("id")` — ради счётчика: ноль строк без ошибки (отказ политики или
    // строку удалили после импорта) раньше считался «возвращено».
    let { data: written, error } =
      Object.keys(restPatch).length > 0 || !driverChanges
        ? await supabase
            .from(row.table)
            .update(restPatch)
            .eq("id", row.record_id)
            .eq("organization_id", rowOrgOf(row.table, orgs))
            .select("id")
        : { data: [{ id: row.record_id }], error: null };
    if (!error && written?.length && driverChanges) {
      ({ data: written, error } = await createAdminClient()
        .from("vehicles")
        .update({ assigned_employee_id: nextDriverId })
        .eq("id", row.record_id)
        .eq("organization_id", orgId)
        .select("id"));
    }
    const outcome = rowWrite(written, error);
    // В список кладём КЛЮЧ объяснения, а не текст базы: его переведёт экран.
    if (outcome === "failed") {
      errors.push(explainDbError(error!));
    } else if (outcome === "missing") {
      // Вещь или место «Инвентаря» в месте, которого человек не видит или не правит, —
      // ноль строк без ошибки, как и у удалённой. Это отказ прав, а не «удалили после
      // импорта» (так же, как в ветке удаления ниже).
      const inventoryTable = row.table === "inventory_items" || row.table === "inventory_places" ? row.table : null;
      errors.push(
        inventoryTable && (await inventoryRowExists(inventoryTable, row.record_id, headId))
          ? "errNoRightsHere"
          : ROW_MISSING_KEY,
      );
    } else {
      restored += 1;
      if (touchesTourHolder) {
        const next = (patch.assigned_employee_id as string | null | undefined) ?? null;
        if (next !== currentTourHolder) await logTourHolderChange(orgId, session.userId, row.record_id, currentTourHolder, next);
      }
      // День в должности (200) ставит триггер при смене `job_role` — «сегодня».
      // Снимок новее 200 несёт `job_role_since`, и триггер переданную дату не
      // перетирает. Снимок старше 200 колонки не знает: тогда дня смены не было
      // вовсе, и возвращаем пусто отдельной правкой (без смены должности триггер
      // молчит) — иначе откат начинал первый год темы 8 с сегодняшнего дня
      // (стыки 28.09, п. 5). Сбой не валит откат: строка уже возвращена.
      if (row.table === "employees" && "job_role" in patch && !("job_role_since" in patch)) {
        const { error: sinceErr } = await supabase
          .from("employees")
          .update({ job_role_since: null })
          .eq("id", row.record_id)
          .eq("organization_id", orgId)
          .select("id");
        if (sinceErr) console.error("[import rollback] job_role_since:", sinceErr.message);
      }
      if (touchesDriver) {
        const nextDriver = (patch.assigned_employee_id as string | null) ?? null;
        if (nextDriver !== currentDriver) {
          // Строка уже восстановлена — отказ синка истории (гонка, страж)
          // не должен оборвать откат остальных строк и потерять restored/errors,
          // собранные до сих пор. Отмечаем и идём дальше.
          try {
            if (await syncVehicleAssignment(createAdminClient(), orgId, row.record_id, nextDriver, session.userId)) {
              fuelTouch.vehicleIds.add(row.record_id);
              if (currentDriver) fuelTouch.employeeIds.add(currentDriver);
              if (nextDriver) fuelTouch.employeeIds.add(nextDriver);
            }
          } catch (e) {
            errors.push(e instanceof Error ? e.message : "error");
          }
        }
      }
      if (touchesHolder) {
        const nextHolder = (patch.current_holder_id as string | null) ?? null;
        // Строки журнала — по одной и по порядку: в один день резолвер берёт созданную последней.
        // Дата — не раньше последней записи журнала карты (195), иначе база откажет.
        const holderDate = await systemHandoverDate(supabase, orgId, row.record_id, rollbackToday);
        for (const h of holderChangeHandovers(currentHolder, nextHolder, holderDate, rollbackNote)) {
          const { error: hoErr } = await supabase.from("fuel_card_handovers").insert({
            organization_id: orgId,
            card_id: row.record_id,
            ...h,
            recorded_by: session.userId,
          });
          // Карта уже возвращена — отказ журнала не обрывает откат остальных строк.
          if (hoErr) {
            errors.push(explainDbError(hoErr));
            break;
          }
          fuelTouch.cardIds.add(row.record_id);
        }
      }
      if (touchesNumber) {
        // Строка уже восстановлена: сверяем номер до и после и кладём в область оба.
        // Правило общее с импортом (changedCardNumbers) — чтобы не разъехалось молча.
        for (const n of changedCardNumbers(currentNumber, patch.card_number)) {
          fuelTouch.cardNumbers.add(n);
        }
      }
    }
  }

  // Созданные импортом — в архив, не в удаление: за строкой уже могли появиться
  // чужие отметки (выданная одежда, акт передачи, движение по складу), и
  // удаление унесло бы их вместе с собой.
  const reason = t(resolveLocale(session.profile?.locale), "importRollbackReason");
  const now = new Date().toISOString();
  // Вещи «Инвентаря» с историей остаются (правило inventory_delete_item), места —
  // после вещей: опустевшее удаляем, занятое оставляем молча.
  let kept = 0;
  let inCount = 0;
  // Сотрудники, оставленные в штате: за ними закреплена машина (решение 17.10).
  let keptWithVehicle = 0;
  // Сотрудники, оставленные в штате: после импорта им выдали аккаунт (доступ — только
  // через карточку). Архив закрыл бы человеку вход, который откат загрузки не выдавал.
  let keptWithAccount = 0;
  const inventoryPlaces: string[] = [];
  // Машины, заведённые этой же загрузкой, — первыми: их архив снимает их из
  // «закреплённых» (`vehiclesHeldBy` архивные не считает), и сотрудник той же
  // загрузки не застрянет в штате из-за машины, которую откат и так убирает.
  const archiveRows = [...plan.archive].sort(
    (a, b) => Number(b.table === "vehicles") - Number(a.table === "vehicles"),
  );
  for (const row of archiveRows) {
    let error: { message: string } | null = null;
    // Строк, которые реально ушли в архив; `null` — ветка не считает сама.
    let archivedData: { id: string }[] | null = null;
    if (row.table === "employees") {
      // МАШИНА — ТОЛЬКО АКТОМ (решение владельца 17.10): человека, за которым
      // закреплена машина, откат в архив не уводит — снять её молча значило бы
      // оставить машину без акта сдачи. Он остаётся в штате, отчёт отката называет,
      // сколько таких (`keptWithVehicle`): сначала «Возврат машины», потом увольнение
      // в карточке. Сервисным клиентом — кадровик машин под RLS не видит.
      const { data: acct, error: acctErr } = await createAdminClient()
        .from("employees")
        .select("user_id")
        .eq("id", row.record_id)
        .eq("organization_id", orgId)
        .maybeSingle();
      if (acctErr) {
        console.error("[import rollback] employee account read:", acctErr.message);
        errors.push("error");
        continue;
      }
      if (acct?.user_id) {
        keptWithAccount += 1;
        continue;
      }
      const held = await vehiclesHeldBy(createAdminClient(), orgId, row.record_id);
      if (held.error) {
        console.error("[import rollback] held vehicles read:", held.error);
        errors.push("error");
        continue;
      }
      if (held.plates.length) {
        keptWithVehicle += 1;
        continue;
      }
      const { data: archivedRows, error: archiveError } = await supabase
        .from("employees")
        .update({ archived_at: now, archived_by: session.userId, archive_reason: reason })
        .eq("id", row.record_id)
        .eq("organization_id", orgId)
        .select("id");
      // Ноль строк без ошибки — отказ политики. Освобождение ниже идёт сервисным
      // ключом, поэтому без подтверждённого архива его не запускаем.
      error = archiveError ?? (archivedRows?.length ? null : { message: "errNoRightsHere" });
      if (error?.message === "errNoRightsHere") {
        errors.push("errNoRightsHere");
        continue;
      }
      // Откат архивирует мимо `archiveEmployee`, поэтому освобождение тура и
      // карты повторяем здесь: иначе они остались бы за человеком, которого
      // этот же откат убрал из списков. Тур ниже и так гасится — но у своего,
      // созданного импортом; закреплённый ЧУЖОЙ тур снимает именно это.
      // Сервисным клиентом, как в `archiveEmployee`: право на откат сотрудников
      // проверено (hr), а машины и карты закрыты политиками fleet/fuel.
      if (!error) {
        const released = await releaseEmployeeHoldings(
          createAdminClient(),
          orgId,
          row.record_id,
          session.userId,
          todayIn(session.organization!.timezone),
          t(resolveLocale(session.profile?.locale), "cardReturnedOnArchive"),
          session.organization!.timezone,
        );
        // Человек в архиве, но что-то осталось за ним — откат не должен
        // рапортовать чистый успех. Ключ объяснения, его переведёт экран.
        if (released.failed.length) errors.push("archiveReleaseIncomplete");
      }
    } else if (row.table === "vehicles") {
      ({ data: archivedData, error } = await supabase
        .from("vehicles")
        .update({ is_archived: true, archived_at: now, status: "out_of_service" })
        .eq("id", row.record_id)
        .eq("organization_id", orgId)
        .select("id"));
      if (!error && !archivedData?.length) {
        errors.push(ROW_MISSING_KEY);
        continue;
      }
      // Машина заведена этим же импортом — в архив, как и archiveVehicle:
      // открытое закрепление закрываем, иначе история держала бы висящую
      // строку у машины, которой в парке больше нет. Машина уже архивирована
      // (апдейт выше прошёл) — отказ закрытия истории не должен обрушить
      // остаток отката (батч по строкам), поэтому ловим отдельно.
      if (!error) {
        try {
          // История — сервисным ключом (265): сессия пользователя её не пишет.
          if (await syncVehicleAssignment(createAdminClient(), orgId, row.record_id, null, session.userId)) {
            fuelTouch.vehicleIds.add(row.record_id);
          }
        } catch (e) {
          errors.push(e instanceof Error ? e.message : "error");
        }
      }
    } else if (row.table === "fuel_cards") {
      // Строки журнала передач, записанные импортом (issued при заведении), остаются: журнал
      // append-only, а архивная карта вне сумм и правил аудита (решение контролёра 21).
      ({ data: archivedData, error } = await supabase
        .from("fuel_cards")
        .update({ status: "archived" })
        .eq("id", row.record_id)
        .eq("organization_id", orgId)
        .select("id"));
      if (!error && !archivedData?.length) {
        errors.push(ROW_MISSING_KEY);
        continue;
      }
    } else if (row.table === "tours") {
      // Тур не удаляем, а гасим: за ним могли появиться отметки. Закрепление
      // снимаем — сотрудник, за которым он числился, уходит в архив тем же откатом.
      // Кого снимаем — читаем ДО записи: снятие уходит в журнал тура.
      const { data: tourBefore } = await supabase
        .from("tours")
        .select("assigned_employee_id")
        .eq("id", row.record_id)
        .eq("organization_id", orgId)
        .maybeSingle();
      const tourHolder = (tourBefore?.assigned_employee_id as string | null) ?? null;
      ({ data: archivedData, error } = await supabase
        .from("tours")
        .update({ is_active: false, assigned_employee_id: null })
        .eq("id", row.record_id)
        .eq("organization_id", orgId)
        .select("id"));
      if (!error && !archivedData?.length) {
        errors.push(ROW_MISSING_KEY);
        continue;
      }
      if (!error && tourHolder) await logTourHolderChange(orgId, session.userId, row.record_id, tourHolder, null);
    } else if (row.table === "inventory_places") {
      inventoryPlaces.push(row.record_id);
      continue;
    } else if (row.table === "inventory_items") {
      // Вещь удаляется по тому же правилу, что кнопка «Удалить»: только без
      // истории (в журнале одни created/edited, нет живых строк пересчёта) и не
      // под Inventursperre. Остальные остаются — они уже живут в реестре.
      const { data: item } = await supabase
        .from("inventory_items")
        .select("id, photo_path, receipt_path")
        .eq("id", row.record_id)
        .eq("organization_id", headId)
        .maybeSingle();
      if (!item) {
        // Вещь лежит в месте, которого человек не видит, — это отказ прав, а не
        // «строку удалили после импорта».
        errors.push((await inventoryRowExists("inventory_items", row.record_id, headId)) ? "errNoRightsHere" : ROW_MISSING_KEY);
        continue;
      }
      const { error: delErr } = await supabase.rpc("inventory_delete_item", { p_item: row.record_id });
      if (delErr) {
        const text = (delErr.message ?? "").toLowerCase();
        if (text.startsWith(INVENTORY_HAS_HISTORY)) kept += 1;
        else if (text.startsWith(INVENTORY_IN_COUNT)) inCount += 1;
        else errors.push(explainDbError(delErr));
        continue;
      }
      // Вещи уже нет — файлы убираем служебным ключом, как deleteItem; сбой
      // уборки не делает откат неудачным, но и молча не теряется.
      if (item.photo_path || item.receipt_path) {
        try {
          const folders = [item.photo_path, item.receipt_path]
            .map((p) => (typeof p === "string" ? p.split("/")[0] : ""))
            .filter(Boolean);
          const { error: rmError } = await removeItemFiles(
            session.organization!,
            row.record_id,
            [item.photo_path, item.receipt_path],
            [headId, ...folders],
          );
          if (rmError) console.error("[import rollback] item files not removed:", row.record_id, rmError);
        } catch (e) {
          console.error("[import rollback] item files not removed:", row.record_id, e instanceof Error ? e.message : e);
        }
      }
    } else if (DELETE_ON_ROLLBACK.has(row.table)) {
      const { data: removed, error: delErr } = await supabase
        .from(row.table)
        .delete()
        .eq("id", row.record_id)
        .eq("organization_id", orgId)
        .select("id");
      // Ноль строк без ошибки — отказ политики. Молчать нельзя: откат
      // отрапортует «вернули», а ступень взноса останется.
      error = delErr ?? (removed?.length ? null : { message: "errNoRightsHere" });
      if (error?.message === "errNoRightsHere") {
        errors.push("errNoRightsHere");
        continue;
      }
    } else {
      continue;
    }
    // В список кладём КЛЮЧ объяснения, а не текст базы: его переведёт экран.
    if (error) errors.push(explainDbError(error));
    else archived += 1;
  }

  // Места, заведённые импортом: удаляем опустевшие. Занятое (вещь с историей
  // осталась или её туда уже перенесли) остаётся — это не ошибка отката.
  for (const placeId of inventoryPlaces) {
    const { data: removed, error: placeErr } = await supabase
      .from("inventory_places")
      .delete()
      .eq("id", placeId)
      .eq("organization_id", headId)
      .select("id");
    if (placeErr) {
      const text = (placeErr.message ?? "").toLowerCase();
      // Занято вещами, в рамке открытого пересчёта или в протоколе (FK) — оставляем.
      if (text.startsWith("place_not_empty") || text.startsWith("count_open") || placeErr.code === "23503") continue;
      errors.push(explainDbError(placeErr));
      continue;
    }
    if (removed?.length) {
      archived += 1;
      continue;
    }
    // Ноль строк без ошибки: место уже убрали руками (не ошибка) — или политика
    // отказала молча (место не видно или не правится человеку). Второе называем.
    if (await inventoryRowExists("inventory_places", placeId, headId)) errors.push("errNoRightsHere");
  }

  // Журнал передач и закрепления вернулись к прежним — привязка заправок обязана
  // вернуться тоже (спек § 5.1). Один пересчёт на весь откат, после всех строк, по
  // собранным id. Провал откат не отменяет: его догонит «Пересчитать».
  if (
    fuelTouch.employeeIds.size ||
    fuelTouch.vehicleIds.size ||
    fuelTouch.cardIds.size ||
    fuelTouch.cardNumbers.size
  ) {
    await recomputeQuietly(orgId, session.organization!.timezone, "import-archive", {
      scope: {
        employeeIds: [...fuelTouch.employeeIds],
        vehicleIds: [...fuelTouch.vehicleIds],
        cardIds: [...fuelTouch.cardIds],
        cardNumbers: [...fuelTouch.cardNumbers],
      },
    });
    // Откат тоже может вернуть прежний номер карты (cardNumbers) — та же причина, что у
    // самого импорта: без ограничения половинами. Полный проход накрывает и текущую
    // половину, поэтому ожидаемый пробег догоняет тут же.
    await recomputeFindingsQuietly(orgId, session.organization!.timezone, "import-archive");
  } else if (routeTouched) {
    // Маршрут, километры вне тура и туры вернулись к прежним — ожидаемый пробег другой.
    // Только половины текущего и предыдущего месяца: дальше K не считается (решение 45, с 12.10 — в месяцах).
    await recomputeFindingsQuietly(orgId, session.organization!.timezone, "import-archive: employees", {
      halves: currentAndPreviousHalves(rollbackToday),
    });
  }

  // Самое опасное действие импорта — в общий журнал. Отметка в самой строке
  // загрузки для этого не годится: она про «откачено», а не про «кто и когда».
  try {
    await recordAuditEvent({
      organizationId: orgId,
      actorId: session.userId,
      entityType: "import_run",
      entityId: runId,
      action: "rollback",
      payload: { restored, archived, errors: errors.length, kept, inCount, keptWithVehicle, keptWithAccount, finesDeleted, finesVoided },
    });
  } catch (e) {
    // Журнал не должен ронять уже применённый откат: данные вернулись, отметка
    // стоит, и падение здесь только запутает человека.
    console.error("[import rollback] audit failed:", e);
  }

  // Откат мог вернуть машинам прежний объём бака или пустоту — KEPgeo должен
  // узнать об этом так же, как узнал об импорте (спек 2026-10-12).
  syncTankLitersLater(session.organization.id, { userId: session.userId, email: session.email ?? "" });

  revalidatePath("/", "layout");
  return { restored, archived, errors, kept, inCount, statusKept, keptWithVehicle, keptWithAccount, finesDeleted, finesVoided };
}

/** Подписанная ссылка на исходник. Живёт час — как остальные документы. */
export async function importFileUrl(runId: string): Promise<string> {
  const { orgId, run } = await loadRun(runId);
  if (!run.file_path || run.file_deleted_at) throw new ActionError("file_gone");
  // Второй слой к политике бакета: путь обязан лежать внутри своей организации
  // и своего направления. Первый слой — политика — сегодня держит, но
  // единственный слой на кадровом файле это слишком мало.
  if (!run.file_path.startsWith(`${orgId}/${run.sheet}/${run.id}/`)) {
    throw new ActionError("file_gone");
  }
  return getSignedUrl("imports", run.file_path);
}
