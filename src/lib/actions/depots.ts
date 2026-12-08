"use server";

// Депо (127): переключение, создание, переименование.
//
// Депо — организация с родителем; доступ к нему — членство. Переключатель
// принимает только депо из `session.depots` (то есть с членством), поэтому
// cookie не может увести человека в депо, о котором он не должен знать.

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { isFederalState } from "@/lib/scheduling/holidays";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { assertCanWrite, assertNotDemo, canEditModule, getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { stayPathAfterSwitch } from "@/lib/auth/place-switch";
import { allScopeLanding, SCOPE_COOKIE } from "@/lib/auth/scope";
import { setActiveOrgCookie, setAllScopeCookie } from "@/lib/auth/active-org-cookie";
import { entryOrgInCompany } from "@/lib/auth/active-org";
import { carrySupportSession } from "@/lib/platform/support-session";
import { recordAuditEvent } from "@/lib/audit/log";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { todayIn } from "@/lib/i18n/datetime";
import { systemHandoverDate } from "@/lib/cards/journal-date";
import { MOVED_NOTE_KEY, movedCardReturns, type MovedCard } from "@/lib/cards/holder-change";
import { recomputeQuietly } from "@/lib/fuel-audit/recompute-server";
import { halvesForDates, recomputeFindingsQuietly } from "@/lib/fuel-audit/findings-server";
import { explainDbError } from "./explain-error";
import type { SessionContext } from "@/types/database";
import { BULK_MOVE_MAX } from "@/lib/locations/bulk";

// ── Перемещение между локациями (132) ────────────────────────────────────────
// Владелец или админ компании; обе локации в одной компании — проверяет сама
// функция базы.
//
// ГДЕ ОСТАЁТСЯ ЧЕЛОВЕК ПОСЛЕ ПЕРЕЕЗДА. Раньше — в целевой локации: cookie
// переключался на неё, чтобы сразу открылась карточка переехавшего. На практике
// вышло наоборот (просьба владельца 23.09): переводят не по одному, а пачкой, и
// после каждого человека кадровика выбрасывало в чужое подразделение — обратно
// он шёл руками, а следующего переводить надо было из прежнего. Теперь активная
// локация не меняется: остаёмся там, ОТКУДА переводим, и экран возвращает в
// список этой локации — переехавшего в нём уже нет, и это правильный ответ на
// вопрос «уехал ли он».
//
// ПОЧЕМУ ЭТОТ БЛОК ВЫШЕ ПЕРВОГО ЭКСПОРТА. Карта приложения (`npm run qa:map`) режет
// файл по `export async function`, поэтому приватная функция, стоящая между
// экспортами, приписывается предыдущему: карта уверяла, что «Земля локации» пишет в
// `fuel_card_handovers` и читает `employees`, а сами переезды показывала без таблиц и
// без гарда. Приватным помощникам здесь и место.

function moveErrorCode(message: string): string {
  if (message.includes("same_location")) return "errSameLocation";
  if (message.includes("other_company")) return "errOtherCompany";
  if (message.includes("not_found")) return "notFound";
  if (message.includes("forbidden")) return "Forbidden";
  // 174: номер тура занят в целевой локации. Номер несём с собой — без него
  // человек знает, что «что-то занято», но не знает, что переименовывать.
  const tour = /tour_number_taken:(.+)$/.exec(message);
  if (tour) return `errTourNumberTaken:${tour[1].trim()}`;
  // 291 (№522): у машины водитель из другой локации — переводят его, машина едет с ним.
  // Деталь «имя · локация» несём с собой: этого водителя в списке активной локации нет.
  const driver = /vehicle_has_driver:(.+)$/.exec(message);
  if (driver) return `errVehicleHasDriver:${driver[1].trim()}`;
  // 291 (№534): по машине прямо сейчас оформляется акт передачи.
  const act = /vehicle_handover_in_progress(?::(.+))?$/.exec(message);
  if (act) return act[1] ? `errVehicleHandoverInProgressPlate:${act[1].trim()}` : "errVehicleHandoverInProgress";
  return explainDbError({ message } as { message: string });
}

/** Пометка возврата карты, оставшейся при переезде: номер уже есть в целевой локации (№532). */
const NUMBER_TAKEN_NOTE_KEY = "fcNoteMovedNumberTaken";

/** Карты, которые не поехали с человеком (291): id → причина. */
function cardsLeft(result: MoveResult): Map<string, string> {
  const list = Array.isArray(result.cards_left) ? (result.cards_left as { id?: unknown; reason?: unknown }[]) : [];
  return new Map(
    list.filter((c) => typeof c.id === "string").map((c) => [c.id as string, typeof c.reason === "string" ? c.reason : ""]),
  );
}

/** Машины, уехавшие вместе с человеком (291). */
function vehiclesMoved(result: MoveResult): { id: string; from: string }[] {
  const list = Array.isArray(result.vehicles_moved) ? (result.vehicles_moved as { id?: unknown; from?: unknown }[]) : [];
  return list
    .filter((v) => typeof v.id === "string" && typeof v.from === "string")
    .map((v) => ({ id: v.id as string, from: v.from as string }));
}

/**
 * Что изменилось при переезде — ответ функции базы (132) плюс наши отметки о журнале
 * карт. Ключи зависят от сущности: у машины fleet_number/fleet_number_changed/
 * driver_unassigned, у сотрудника code_cleared/vehicles_unassigned/cards_released;
 * новые ключи (fleet_number_before, plan_entries_removed) доедут сюда без правок кода.
 */
export type MoveResult = { from?: string; to?: string } & Record<string, unknown>;

/**
 * Карты, которые числятся за человеком, — до переезда. Функция базы снимает держателя у
 * карт ПОКИНУТЫХ локаций прямым update (`cards_released` в ответе), и после вызова узнать,
 * какие это были карты, уже нельзя: держателя в них нет.
 *
 * `allowedOrgIds` — локации своей компании. Без этого условия выборка шла только по
 * `current_holder_id`, а RLS чтения карт стоит на `member_org_ids()` — она не ограничена
 * одной компанией: карта чужой компании попала бы и в журнал, и в пересчёт под сервисным
 * ключом (id сотрудника приходит от клиента, а «та же компания» проверяет только сама
 * функция базы — уже ПОСЛЕ этого чтения).
 */
async function heldCards(
  supabase: Awaited<ReturnType<typeof createClient>>,
  employeeId: string,
  allowedOrgIds: string[],
): Promise<{ cards: MovedCard[]; failed: boolean }> {
  const { data, error } = await supabase
    .from("fuel_cards")
    .select("id, organization_id, current_holder_id")
    .eq("current_holder_id", employeeId)
    .in("organization_id", allowedOrgIds);
  if (error) {
    // Без списка карт журнал не запишем, но переезд из-за этого не отменяем: расхождение
    // догонит «Пересчитать», а вот несостоявшийся переезд человек чинить не сможет.
    // Провал возвращаем наружу — экран обязан о нём сказать, а не только лог.
    console.error("[depots] held cards read:", error.message);
    return { cards: [], failed: true };
  }
  return { cards: (data ?? []) as MovedCard[], failed: false };
}

/**
 * Снятую карту переезд обязан ЗАПИСАТЬ в журнал передач: держателя заправки резолвер
 * читает только по журналу (151), и без строки `returned` заправки покинутой локации
 * так и остаются за уехавшим — а его имя оттуда уже не читается, и строка выглядит как
 * «водитель —», а не «держатель неизвестен». Следом — пересчёт привязки, только по этим
 * картам и этому человеку.
 *
 * Сервисным ключом, как освобождение при увольнении (`personnel/release-server.ts`):
 * переезд делает админ компании, права `fuel` у него может не быть, и его сессией
 * вставка в журнал молча отказала бы — ноль строк без ошибки. Узко: только карты,
 * прочитанные до переезда, только локации своей компании, только `returned` этому
 * человеку, каждый запрос со своей организацией.
 *
 * Дата записи — в поясе ПОКИНУТОЙ локации: строка ложится в её историю, а активная
 * локация к этому моменту уже целевая.
 */
async function journalMovedCards(
  supabase: Awaited<ReturnType<typeof createClient>>,
  session: SessionContext,
  employeeId: string,
  targetId: string,
  cards: MovedCard[],
  allowedOrgIds: string[],
  noteKey: string = MOVED_NOTE_KEY,
): Promise<{ written: number; missing: number }> {
  const sourceOrgs = [...new Set(cards.map((c) => c.organization_id))].filter(
    (org) => org !== targetId && allowedOrgIds.includes(org),
  );
  if (sourceOrgs.length === 0) return { written: 0, missing: 0 };
  const { data: orgs, error: orgsError } = await supabase
    .from("organizations")
    .select("id, timezone")
    .in("id", sourceOrgs);
  // Пояс не прочитался — дата возврата уйдёт по поясу активной (уже целевой) локации, и
  // заметно это будет только в логе. Поэтому логируем, как соседние чтения: молча
  // проглоченная ошибка здесь и была находкой ревью.
  if (orgsError) console.error("[depots] source org timezone read:", orgsError.message);
  const fallbackTz = session.organization!.timezone;
  const tzOf = new Map(
    (orgs ?? []).map((o) => [o.id as string, ((o.timezone as string | null) ?? "") || fallbackTz]),
  );
  const note = t(resolveLocale(session.profile?.locale), noteKey);
  const returns = sourceOrgs.flatMap((org) =>
    movedCardReturns(
      cards.filter((c) => c.organization_id === org),
      employeeId,
      targetId,
      todayIn(tzOf.get(org) ?? fallbackTz),
      note,
      allowedOrgIds,
    ),
  );
  if (!returns.length) return { written: 0, missing: 0 };

  const db = createAdminClient();
  const doneByOrg = new Map<string, string[]>();
  let missing = 0;
  for (const r of returns) {
    // Дата — не раньше последней записи журнала карты (195): иначе база откажет, а возврат
    // «сегодня» после выдачи завтрашним днём встал бы в ленту перед ней.
    const occurredOn = await systemHandoverDate(db, r.orgId, r.cardId, r.row.occurred_on);
    const { data, error } = await db
      .from("fuel_card_handovers")
      .insert({ organization_id: r.orgId, card_id: r.cardId, ...r.row, occurred_on: occurredOn, recorded_by: session.userId })
      .select("id");
    // `.select("id")` с проверкой длины: ноль строк без ошибки — тоже провал, и без него
    // переезд отрапортовал бы чистый успех, оставив карту снятой без записи в журнале.
    // Журнал append-only: держателя уже снял переезд, вернуть его нельзя (человека в той
    // локации больше нет), поэтому провал только считаем — и отдаём наружу.
    if (error || !data?.length) {
      console.error("[depots] moved card journal:", r.cardId, error?.message ?? "0 rows");
      missing += 1;
      continue;
    }
    doneByOrg.set(r.orgId, [...(doneByOrg.get(r.orgId) ?? []), r.cardId]);
  }
  for (const [orgId, cardIds] of doneByOrg) {
    await recomputeQuietly(orgId, tzOf.get(orgId) ?? fallbackTz, "depots", {
      scope: { cardIds, employeeIds: [employeeId] },
      client: db,
    });
    // Возврат в журнале датирован СЕГОДНЯ (occurred_on выше) — держатель карты на более
    // ранние числа не меняется (`holderAt` в resolve.ts берёт последнюю запись журнала с
    // occurred_on <= дата заправки), поэтому A9 и остальные правила по машине пересчитываем
    // только за половину этой даты: полный проход читал бы всю историю карты без нужды.
    await recomputeFindingsQuietly(orgId, tzOf.get(orgId) ?? fallbackTz, "depots", {
      halves: halvesForDates([todayIn(tzOf.get(orgId) ?? fallbackTz)]),
    });
  }
  return { written: returns.length - missing, missing };
}

async function moveTo(
  rpc: "move_vehicle_to_location" | "move_employee_to_location",
  param: string,
  id: string,
  targetId: string,
): Promise<MoveResult> {
  const session = await requireCompanyAdmin();
  if (!session.depots.some((d) => d.id === targetId)) throw new ActionError("Forbidden");
  const depotIds = session.depots.map((d) => d.id);
  // Источник переезда — только АКТИВНАЯ локация (R24, 04.10): id приходит от
  // клиента, а выбор в браузере переживает смену локации в соседней вкладке.
  // Человек видит список одной локации и переводит именно из неё; строка другой
  // локации компании, попавшая в выбор невидимо, уехала бы без его ведома — и
  // обратного пути у переезда нет (номер парка, табельный, карты).
  const sourceOrgId = session.organization!.id;
  const supabase = await createClient();

  let cardsBefore: MovedCard[] = [];
  let cardsUnread = false;
  let employeeName = "";
  if (rpc === "move_employee_to_location") {
    // Сотрудник обязан быть из активной локации: «та же компания» проверяет только
    // функция базы — и уже ПОСЛЕ того, как мы прочитали его карты. Своей сессией,
    // не сервисным ключом.
    const { data: employee, error: employeeError } = await supabase
      .from("employees")
      .select("id, full_name")
      .eq("id", id)
      .eq("organization_id", sourceOrgId)
      .maybeSingle();
    if (employeeError) throw new ActionError(explainDbError(employeeError));
    if (!employee) throw new ActionError("notFound");
    employeeName = (employee.full_name as string | null) ?? "";
    // Карты читаем ДО переезда: те, что не могут ехать (номер занят в цели, архив — 291),
    // функция базы оставляет на месте и снимает с них держателя сама.
    const read = await heldCards(supabase, id, depotIds);
    cardsBefore = read.cards;
    cardsUnread = read.failed;
  } else {
    // Машина — та же проверка источника: функция базы сверяет только компанию.
    const { data: vehicle, error: vehicleError } = await supabase
      .from("vehicles")
      .select("id")
      .eq("id", id)
      .eq("organization_id", sourceOrgId)
      .maybeSingle();
    if (vehicleError) throw new ActionError(explainDbError(vehicleError));
    if (!vehicle) throw new ActionError("notFound");
  }

  const { data, error } = await supabase.rpc(rpc, { [param]: id, p_target: targetId });
  if (error) throw new ActionError(moveErrorCode(error.message));
  const result: MoveResult = data && typeof data === "object" && !Array.isArray(data) ? (data as MoveResult) : {};

  // 291: карты едут с человеком (журнал карты едет с ней, держатель тот же). Возврат в
  // журнал пишем только по картам, которые остались: номер занят в целевой локации
  // (№532, своя пометка) или карта в архиве.
  const left = cardsLeft(result);
  const stays = (reason: "number_taken" | "other") =>
    cardsBefore.filter((c) => left.has(c.id) && (left.get(c.id) === "number_taken") === (reason === "number_taken"));
  const journal = { written: 0, missing: 0 };
  for (const [cards, noteKey] of [
    [stays("number_taken"), NUMBER_TAKEN_NOTE_KEY],
    [stays("other"), MOVED_NOTE_KEY],
  ] as const) {
    if (!cards.length) continue;
    const r = await journalMovedCards(supabase, session, id, targetId, cards, depotIds, noteKey);
    journal.written += r.written;
    journal.missing += r.missing;
  }
  // Переезд уже случился и держателя оставшихся карт снял. Если журнал не записался (или
  // карты не прочитались), экран обязан это сказать: пробел в истории карты чинят руками,
  // а молчание здесь — это «всё хорошо» поверх дыры.
  if (cardsUnread && left.size > 0) result.cards_journal_unread = true;
  if (journal.missing > 0) result.cards_journal_missing = journal.missing;

  // След в журнале ОБЕИХ локаций: из старой запись «уехала», в новой — «приехала»,
  // с тем, что при этом порвалось (номер парка, водитель, табельный, карты).
  // Владелец и админы компании — члены всех её локаций (127), поэтому RLS
  // audit_log (actor = auth.uid(), член организации) пропускает обе записи.
  const from = typeof result.from === "string" ? result.from : session.organization!.id;
  const entityType = rpc === "move_vehicle_to_location" ? "vehicle" : "employee";
  await Promise.all(
    [...new Set([from, targetId])].map((organizationId) =>
      recordAuditEvent({
        organizationId,
        actorId: session.userId,
        entityType,
        entityId: id,
        action: "moved_location",
        payload: result,
      }),
    ),
  );
  // 291 (спек П.9): машина, уехавшая вместе с водителем, — тоже переезд в её истории, в
  // журнале обеих локаций, как отдельный перевод машины. «Вместе с <имя>» — в payload.
  for (const v of vehiclesMoved(result)) {
    const payload = { from: v.from, to: targetId, with_employee: id, with_employee_name: employeeName };
    await Promise.all(
      [...new Set([v.from, targetId])].map((organizationId) =>
        recordAuditEvent({
          organizationId,
          actorId: session.userId,
          entityType: "vehicle",
          entityId: v.id,
          action: "moved_location",
          payload,
        }),
      ),
    );
  }
  // Cookie активной локации НЕ трогаем (решение 23.09, см. шапку блока): человек
  // остаётся там, откуда переводит. Экран после успеха уводит в список этой
  // локации сам — redirect из action внутри try/catch клиента выглядел бы как
  // «Ошибка».
  revalidatePath("/", "layout");
  return result;
}

// ── Массовый перевод (галочками в списке) ────────────────────────────────────
//
// Зачем: депо открывают и закрывают пачками, а не по одной машине. Двадцать
// переездов по карточкам — двадцать заходов в «⋯».
//
// Почему не одной транзакцией. Переезд одного объекта — это функция базы на
// 33 таблицы, и PostgREST зовёт её отдельным запросом; общей транзакции поверх
// двадцати вызовов у нас нет. Значит батч по определению частичный, и решение
// владельца 23.09 это признаёт: кто может — едет, про остальных говорим ПОИМЕННО
// и с причиной. Поэтому здесь нет «всё или ничего»: было бы враньём.
//
// Потолок 50 стоит и на сервере, а не только в счётчике на панели: цифра, которую
// проверяет только клиент, — украшение.
export type BulkMoveOutcome =
  | { id: string; ok: true; result: MoveResult }
  | { id: string; ok: false; error: string };

export async function moveManyToLocation(
  kind: "vehicle" | "employee",
  ids: string[],
  targetId: string,
): Promise<BulkMoveOutcome[]> {
  if (!ids.length) return [];
  if (ids.length > BULK_MOVE_MAX) throw new ActionError("errTooMany");
  const out: BulkMoveOutcome[] = [];
  // По одному и по порядку: параллель здесь дала бы гонку за номером парка в
  // целевой локации (счётчик один) и перемешала бы отчёт.
  for (const id of ids) {
    try {
      const result =
        kind === "vehicle"
          ? await moveTo("move_vehicle_to_location", "p_vehicle", id, targetId)
          : await moveTo("move_employee_to_location", "p_employee", id, targetId);
      out.push({ id, ok: true, result });
    } catch (e) {
      // Причина обязана дойти до человека по каждому, кто не поехал (решение
      // владельца 23.09). Падение одного не останавливает остальных.
      const message = e instanceof Error ? e.message : "error";
      out.push({ id, ok: false, error: message || "error" });
    }
  }
  return out;
}

/**
 * Что случится, ДО подтверждения. Человек, отметивший двадцать строк, должен
 * увидеть цену до нажатия, а не в отчёте после: обратный перевод не вернёт ни
 * номер парка, ни табельный, ни карту (решение 132).
 *
 * Занятый номер тура здесь — не предупреждение, а список тех, кто НЕ поедет:
 * функция базы откажет (174), и лучше сказать это заранее.
 */
export type MoveImpact = {
  /** Сколько объектов из выбранных реально можно двинуть. */
  movable: number;
  /** У скольких людей очистится табельный. У машин всегда 0: номер парка людям не показываем (23.10). */
  numberChanges: number;
  /**
   * Карты, которые НЕ поедут с человеком (291, №532): номер уже есть в целевой локации.
   * Последние четыре цифры — карта снимется с держателя и останется в старой локации.
   */
  cardsStay: string[];
  /** Карты, которые поедут с человеком (291): последние четыре цифры. */
  cardsAlong: string[];
  /**
   * Машины, которые поедут с водителем (291, №521, №533). `fromId` — локация машины:
   * если она не та, откуда переводят, окно называет её («KW BL 901 из Hamburg»).
   */
  vehiclesAlong: { plate: string; fromId: string }[];
  /** Машины, которые не поедут: на них водитель из другой локации (№522). */
  driverBlocked: { plate: string; name: string; locationId: string }[];
  /** Кто не поедет из-за занятого номера тура: имя и номер. */
  tourBlocked: { name: string; tour: string }[];
};

export async function moveImpactPreview(
  kind: "vehicle" | "employee",
  ids: string[],
  targetId: string,
): Promise<MoveImpact> {
  const session = await requireCompanyAdmin();
  if (!session.depots.some((d) => d.id === targetId)) throw new ActionError("Forbidden");
  const depotIds = session.depots.map((d) => d.id);
  // Цена считается только по строкам АКТИВНОЙ локации — как и сам переезд (R24).
  const sourceOrgId = session.organization!.id;
  const supabase = await createClient();
  const picked = ids.slice(0, BULK_MOVE_MAX);
  const empty: MoveImpact = {
    movable: picked.length,
    numberChanges: 0,
    cardsStay: [],
    cardsAlong: [],
    vehiclesAlong: [],
    driverBlocked: [],
    tourBlocked: [],
  };
  if (!picked.length) return empty;

  if (kind === "vehicle") {
    // Поедут только машины, прошедшие проверку активной локацией, — их и считаем.
    // Выборка ограничена самим списком (≤50), страницами её гонять не нужно. Смену
    // номера парка больше не предсказываем (23.10): номер служебный, людям не виден.
    const { data: mine } = await supabase
      .from("vehicles")
      .select("id, plate_number, assigned_employee_id")
      .in("id", picked)
      .eq("organization_id", sourceOrgId);
    const own = mine ?? [];
    // 291 (№522): машина с водителем из другой локации не поедет — переводят водителя.
    const driverIds = [...new Set(own.map((v) => v.assigned_employee_id as string | null).filter(Boolean))] as string[];
    const driverBlocked: MoveImpact["driverBlocked"] = [];
    if (driverIds.length) {
      const { data: drivers } = await supabase
        .from("employees")
        .select("id, full_name, organization_id")
        .in("id", driverIds);
      const byId = new Map((drivers ?? []).map((d) => [d.id as string, d]));
      for (const v of own) {
        const d = byId.get((v.assigned_employee_id as string | null) ?? "");
        if (!d || d.organization_id === targetId) continue;
        driverBlocked.push({
          plate: (v.plate_number as string | null) ?? "",
          name: (d.full_name as string | null) ?? "",
          locationId: d.organization_id as string,
        });
      }
    }
    return { ...empty, movable: own.length - driverBlocked.length, driverBlocked };
  }

  const { data: mine } = await supabase
    .from("employees")
    .select("id, full_name, employee_code")
    .in("id", picked)
    .eq("organization_id", sourceOrgId);
  const rows = mine ?? [];
  // Карты, туры и «поедут» — только по людям активной локации: id чужой
  // локации (выбор пережил смену в соседней вкладке) переезд всё равно пропустит.
  const ownIds = rows.map((r) => r.id as string);
  if (!ownIds.length) return { ...empty, movable: 0 };
  const codes = rows.map((e) => e.employee_code as string | null).filter(Boolean) as string[];
  let numberChanges = 0;
  if (codes.length) {
    const { data: taken } = await supabase
      .from("employees")
      .select("employee_code")
      .eq("organization_id", targetId)
      .in("employee_code", codes);
    numberChanges = (taken ?? []).length;
  }
  const elsewhere = depotIds.filter((d) => d !== targetId);
  // 291: машины и карты едут вместе с человеком — окно называет их заранее.
  const [{ data: along }, { data: held }] = await Promise.all([
    supabase
      .from("vehicles")
      .select("plate_number, organization_id")
      .in("assigned_employee_id", ownIds)
      .eq("is_archived", false)
      .in("organization_id", elsewhere)
      .order("plate_number"),
    supabase
      .from("fuel_cards")
      .select("provider, card_number, status")
      .in("current_holder_id", ownIds)
      .in("organization_id", elsewhere),
  ]);
  const vehiclesAlong = (along ?? []).map((v) => ({
    plate: (v.plate_number as string | null) ?? "",
    fromId: v.organization_id as string,
  }));
  const heldCards = held ?? [];
  const numbers = [...new Set(heldCards.map((c) => c.card_number as string))];
  const taken = new Set<string>();
  if (numbers.length) {
    const { data: clash } = await supabase
      .from("fuel_cards")
      .select("provider, card_number")
      .eq("organization_id", targetId)
      .neq("status", "archived")
      .in("card_number", numbers);
    for (const c of clash ?? []) taken.add(`${c.provider}|${c.card_number}`);
  }
  const last4 = (n: string) => n.slice(-4);
  const cardsStay: string[] = [];
  const cardsAlong: string[] = [];
  for (const c of heldCards) {
    const number = c.card_number as string;
    // Карта в архиве не едет и в окне не называется: держателя у неё быть не должно.
    if (c.status === "archived") continue;
    if (taken.has(`${c.provider}|${number}`)) cardsStay.push(last4(number));
    else cardsAlong.push(last4(number));
  }

  // Занятый номер тура: сверяем туры выбранных с турами целевой локации.
  const { data: myTours } = await supabase
    .from("tours")
    .select("tour_number, assigned_employee_id")
    .in("assigned_employee_id", ownIds)
    .in("organization_id", depotIds.filter((d) => d !== targetId));
  const tourNumbers = (myTours ?? []).map((t) => t.tour_number as string).filter(Boolean);
  const tourBlocked: { name: string; tour: string }[] = [];
  const blockedIds = new Set<string>();
  if (tourNumbers.length) {
    const { data: clash } = await supabase
      .from("tours")
      .select("tour_number")
      .eq("organization_id", targetId)
      .in("tour_number", tourNumbers);
    const busy = new Set((clash ?? []).map((t) => t.tour_number as string));
    const nameById = new Map(rows.map((e) => [e.id as string, (e.full_name as string) ?? ""]));
    for (const t of myTours ?? []) {
      const num = t.tour_number as string;
      if (!busy.has(num)) continue;
      blockedIds.add(t.assigned_employee_id as string);
      const name = nameById.get(t.assigned_employee_id as string) ?? "";
      if (!tourBlocked.some((b) => b.name === name && b.tour === num)) tourBlocked.push({ name, tour: num });
    }
  }
  return {
    movable: ownIds.length - blockedIds.size,
    numberChanges,
    cardsStay,
    cardsAlong,
    vehiclesAlong,
    driverBlocked: [],
    tourBlocked,
  };
}

/**
 * Сменить ФИРМУ (23.09). Один человек работает в двух фирмах одним аккаунтом, и
 * до сих пор попасть во вторую можно было только выйдя и войдя заново: и
 * `switchDepot`, и переключатель знали лишь локации ТЕКУЩЕЙ компании.
 *
 * Куда после смены (27.09, из шапки): на ту же страницу, если она есть и в новой
 * фирме (`stayOn` — список раздела, без id записи; см. `stayPathAfterSwitch`).
 * Права в каждой фирме свои, но проверять их здесь нельзя (сессия ниже — ещё
 * старая), и не нужно: каждая страница без права сама уводит на `homePath` уже
 * новой фирмы. Без `stayOn` (кнопка в «Инструментах») — как раньше, в «Инструменты».
 */
export async function switchCompany(orgId: string, stayOn?: string) {
  const session = await getSessionContext();
  if (!session) throw new ActionError("Forbidden");
  // Членство проверяем по СПИСКУ ФИРМ сессии: он собран из собственных членств
  // человека, поэтому cookie от чужой фирмы сюда не пройдёт.
  if (!session.companies.some((c) => c.id === orgId)) throw new ActionError("Forbidden");
  // В cookie — СОБСТВЕННОЕ членство внутри выбранной фирмы (H1, 27.09): сессия
  // принимает из cookie только его. Человек лишь из локации фирмы B раньше
  // получал id головной B, сессия его отбрасывала — и он молча оставался в A.
  const supabase = await createClient();
  const [{ data: mine, error: mErr }, { data: orgRows, error: oErr }] = await Promise.all([
    supabase
      .from("organization_members")
      .select("organization_id, created_at")
      .eq("user_id", session.userId)
      .eq("is_active", true),
    supabase.from("organizations").select("id, name, parent_id").or(`id.eq.${orgId},parent_id.eq.${orgId}`),
  ]);
  if (mErr || oErr) throw new ActionError("error");
  const entry = entryOrgInCompany(
    (orgRows ?? []) as { id: string; name: string; parent_id: string | null }[],
    (mine ?? []) as { organization_id: string; created_at: string }[],
    orgId,
  );
  if (!entry) throw new ActionError("Forbidden");
  const store = await cookies();
  setActiveOrgCookie(store, entry, false);
  // «Все локации» — метка внутри одной фирмы: в другой она не действует.
  store.delete(SCOPE_COOKIE);
  revalidatePath("/", "layout");
  // Домашний раздел новой фирмы отсюда не вычислить: `getSessionContext`
  // обёрнут в `cache()` и в этом же запросе вернёт СТАРУЮ фирму со старыми
  // правами. Уводим в «Инструменты» — раздел, открытый всем (тот же запасной
  // выход, что у `homePath`), и там же виден переключатель: человек сразу
  // убеждается, куда попал.
  redirect(stayPathAfterSwitch(stayOn) ?? "/tools");
}

/**
 * Сменить локацию. `stayOn` (шапка, 27.09) — текущая страница: список раздела
 * остаётся открытым уже в новой локации, карточка записи прежней локации — нет
 * (там был бы «не найдено»), тогда домой по правам. Без `stayOn` — как раньше.
 */
export async function switchDepot(orgId: string, stayOn?: string) {
  const session = await getSessionContext();
  if (!session?.organization) throw new ActionError("Forbidden");
  // Наблюдатель платформы без сессии поддержки локации по cookie не меняет (L12,
  // 27.09): в чужую фирму он входит из кабинета, с причиной и журналом. С живой
  // сессией поддержки — меняет, но только внутри ЭТОЙ компании (`session.depots`
  // у провайдера — строки компании активной локации, других фирм там нет), и
  // сессия переносится на целевую локацию с той же причиной и сроком, со
  // строками в журнале клиента: построчный RLS депо требует сессию на нём самом.
  if (session.observerMode && !session.supportMode) throw new ActionError("Forbidden");
  if (!session.depots.some((d) => d.id === orgId)) throw new ActionError("Forbidden");
  if (session.observerMode) {
    const carried = await carrySupportSession(await createClient(), session.userId, session.organization.id, orgId);
    if (!carried) throw new ActionError("Forbidden");
  }
  const store = await cookies();
  // Провайдеру — 30 дней, как при входе из кабинета; остальным — год с лишним.
  setActiveOrgCookie(store, orgId, session.observerMode);
  // Выбор конкретной локации — выход из «Все локации».
  store.delete(SCOPE_COOKIE);
  revalidatePath("/", "layout");
  // Права одни на компанию, поэтому домашний раздел тот же, что и в текущем депо.
  redirect(stayPathAfterSwitch(stayOn) ?? homePath(session));
}

/**
 * «Все локации» (07.10): только чтение сразу по всем депо человека в фирме.
 * Условия — ровно те, что сессия применяет к куке (`session.scope.eligible`,
 * resolveScope): не наблюдатель, депо больше одного, право на автопарк, кадры
 * или отчёты хотя бы в одном. Правило не повторяем здесь — иначе разойдётся.
 * Активную локацию не трогаем: напоминания, ассистент и всё, что читает
 * `session.organization`, продолжают работать по ней.
 *
 * Куда после: та же страница, если она открыта в общем режиме, иначе список.
 */
export async function switchToAllLocations(stayOn?: string) {
  const session = await getSessionContext();
  if (!session?.organization || !session.scope?.eligible) throw new ActionError("Forbidden");
  const store = await cookies();
  // С 12.10 вид «вся фирма» у человека с членством в головной — сама головная локация:
  // «← назад в общий вид» со списка депо делает её активной, отдельной куки ему не нужно.
  const head = session.depots.find((d) => d.isHead);
  if (head) {
    setActiveOrgCookie(store, head.id, session.observerMode);
    store.delete(SCOPE_COOKIE);
  } else {
    setAllScopeCookie(store);
  }
  revalidatePath("/", "layout");
  redirect(allScopeLanding(stayOn, (module) => hasModuleAccess(session, module)));
}

/** Владелец или админ компании — управляет депо и командой всей компании. */
async function requireCompanyAdmin() {
  const session = await getSessionContext();
  if (!session?.organization || !session.company || !isAdmin(session)) throw new ActionError("Forbidden");
  assertNotDemo(session);
  assertCanWrite(session);
  return session;
}

/**
 * Создание, имя и земля локации (B2, прогон 14.09): админ ИЛИ право «Локации:
 * изменять». Функция `create_depot` и триггер строки организации (149)
 * проверяют то же право. Переезд машин и людей между локациями остаётся за
 * админом — карточки открывают его только админу.
 */
async function requireDepotsEdit() {
  const session = await getSessionContext();
  if (!session?.organization || !session.company) throw new ActionError("Forbidden");
  // Демо (212): локация, заведённая посетителем, не is_demo — ночной сброс её не видел бы.
  assertNotDemo(session);
  if (!canEditModule(session, "depots")) {
    assertCanWrite(session);
    throw new ActionError("Forbidden");
  }
  return session;
}

export async function createDepot(input: { name: string }): Promise<{ id: string }> {
  const session = await requireDepotsEdit();
  const name = input.name.trim().slice(0, 80);
  if (!name) throw new ActionError("depotNameRequired");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_depot", { p_company: session.company!.id, p_name: name });
  if (error) throw new ActionError(explainDbError(error));
  revalidatePath("/", "layout");
  return { id: data as string };
}

export async function renameDepot(input: { id: string; name: string }) {
  const session = await requireDepotsEdit();
  const name = input.name.trim().slice(0, 80);
  const depot = session.depots.find((d) => d.id === input.id);
  if (!depot) throw new ActionError("Forbidden");
  // Дочерней без имени не бывает; у основной пустое имя = вернуться к «Основная».
  if (!depot.isHead && !name) throw new ActionError("depotNameRequired");
  const supabase = await createClient();
  // Основная — это строка компании, и её name идёт в акты и письма; имя
  // локации у неё отдельное (location_name, 133). Дочерняя — просто name.
  const { data, error } = depot.isHead
    ? await supabase.from("organizations").update({ location_name: name || null }).eq("id", session.company!.id).select("id")
    : await supabase
        .from("organizations")
        .update({ name })
        .eq("id", input.id)
        .eq("parent_id", session.company!.id)
        .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!data?.length) throw new ActionError("errNoRightsHere");
  revalidatePath("/", "layout");
}

// Земля локации (148): праздники земли не списываются из отпуска. У основной
// строки это земля компании — запасная для депо без своей.
export async function setDepotFederalState(input: { id: string; state: string | null }) {
  const session = await requireDepotsEdit();
  const depot = session.depots.find((d) => d.id === input.id);
  if (!depot) throw new ActionError("Forbidden");
  const state = input.state && isFederalState(input.state) ? input.state : null;
  if (input.state && !state) throw new ActionError("invalid_kind");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("organizations")
    .update({ federal_state: state })
    .eq("id", input.id)
    .or(`id.eq.${session.company!.id},parent_id.eq.${session.company!.id}`)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!data?.length) throw new ActionError("errNoRightsHere");
  revalidatePath("/", "layout");
}

// Община площадки (210): справка Gemeindesteueramt нужна от каждой общины, где
// есть Betriebsstätte (BNetzA, R-E12). Площадка = локация (П14).
export async function setDepotGemeinde(input: { id: string; gemeinde: string }) {
  const session = await requireDepotsEdit();
  const depot = session.depots.find((d) => d.id === input.id);
  if (!depot) throw new ActionError("Forbidden");
  const gemeinde = String(input.gemeinde ?? "").trim().slice(0, 120);
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("organizations")
    .update({ gemeinde })
    .eq("id", input.id)
    .or(`id.eq.${session.company!.id},parent_id.eq.${session.company!.id}`)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!data?.length) throw new ActionError("errNoRightsHere");
  revalidatePath("/settings/depots");
  revalidatePath("/marktzugang");
}

export async function moveVehicleToLocation(vehicleId: string, targetId: string): Promise<MoveResult> {
  return moveTo("move_vehicle_to_location", "p_vehicle", vehicleId, targetId);
}

export async function moveEmployeeToLocation(employeeId: string, targetId: string): Promise<MoveResult> {
  return moveTo("move_employee_to_location", "p_employee", employeeId, targetId);
}
