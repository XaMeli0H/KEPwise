// Что освобождается, когда человек уходит в архив.
//
// Серверная (I/O), но НЕ "use server": вызывается изнутри уже проверенных
// экшенов, свой гард здесь был бы дублем (тот же приём, что в
// `fleet/assignment-server.ts`).
//
// Зачем: архивный сотрудник не работает, но всё, что за ним числилось,
// оставалось закреплённым. Машина показывала его водителем на `/fleet` и не
// попадала в «свободные», тур числился закрытым, карта — на руках у человека,
// которого в списках уже нет. Находка прогона 14.09; решение владельца — снимать
// всё, как это делает переезд между локациями (132).
//
// Что снимаем:
//   • туры — `assigned_employee_id`; тур становится «без ответственного», и
//     Tourenplanung показывает его как незакрытый, а не прячет;
//   • топливные карты — держатель снимается, карта возвращается в свободный
//     остаток. В журнал передач пишем `returned`: журнал append-only, и карта,
//     оказавшаяся «на базе» без записи, была бы дырой в истории. Подписи нет
//     намеренно — человек уже ушёл, подписывать некому, и это видно по записи.
//
// Чего здесь НЕТ и почему. МАШИНЫ (решение владельца 17.10): до 17.10 снимались
// здесь же, молча, — и у машины не оставалось акта сдачи с показанием и
// повреждениями на день ухода. Теперь машина уходит от водителя только актом
// «Возврат машины» / «Замена», а увольнение ждёт его (`held-vehicles-server.ts`);
// найденную здесь машину не снимаем, а отдаём в `failed`. Склад, запчасти и оборудование мастерской числятся
// за МАШИНОЙ, а не за человеком, — снимать с него нечего. Одежда и сканер —
// пункты чек-листа приёма, отдельного учёта выданного инвентаря в продукте нет.
//
// ПОЧЕМУ СЕРВИСНЫЙ КЛИЕНТ (прогон 14.09b, раздел C). Архивировать может hr:edit
// ИЛИ fleet:edit, а машины, туры и карты закрыты политиками fleet / scheduling /
// fuel. Клиентом вызывающего отказ политики — это ноль строк без ошибки: у
// координатора {fleet:edit, fuel:view} карта оставалась за уволенным, возврата в
// журнале не было, а audit_log писал «карта возвращена». Освобождение — следствие
// архива, на который у человека право уже проверено; кадровик должен уволить, не
// имея прав на автопарк и топливо. Поэтому правки идут `createAdminClient()`, но
// узко:
//   • вызывается только ПОСЛЕ гарда экшена и подтверждённого (по числу строк)
//     архива; здесь же ещё раз сверяем, что сотрудник в этой организации и
//     действительно в архиве — иначе ничего не трогаем;
//   • каждый запрос несёт `organization_id` И id сотрудника (для карт —
//     ещё и id, выбранный этим же поиском), так что чужую строку или строку
//     другого человека не задеть даже при гонке;
//   • меняются ровно два поля (тур, держатель карты), без произвольного патча.
import type { createAdminClient } from "@/lib/supabase/admin";
import { buildAuditEvent } from "@/lib/audit/event";
import { systemHandoverDate } from "@/lib/cards/journal-date";
import { vehiclesHeldBy } from "./held-vehicles-server";
import { recomputeQuietly, type RecomputeClient } from "@/lib/fuel-audit/recompute-server";
import { halvesForDates, recomputeFindingsQuietly } from "@/lib/fuel-audit/findings-server";

type AdminClient = ReturnType<typeof createAdminClient>;

/** Шаг, который не удался. Архив при этом стоит — экран должен это сказать. */
export type ReleaseFailure =
  /** За человеком числится машина: её снимает только акт возврата (17.10), не освобождение. */
  | "vehicles"
  /** Тур остался за человеком. */
  | "tours"
  /** Карта осталась за человеком (журнал не записался — держатель возвращён). */
  | "cards"
  /** Карта освобождена, но возврата в журнале передач нет и откатить не вышло. */
  | "cardJournal";

export interface ReleasedHoldings {
  /** Сколько строк реально изменено — не сколько найдено. Машин здесь нет: см. шапку. */
  tours: number;
  cards: number;
  /** Пусто — всё, что числилось, снято. */
  failed: ReleaseFailure[];
  /**
   * Увольнение задним числом (T3): что пришлось снять СЕГОДНЯ, а не днём после
   * ухода, — позже в журнале уже были записи (195). Поле есть, только если такое было.
   */
  datedToday?: "cards"[];
}

/** Увольнение задним числом (T3, /qa 28.09). */
export interface BackdatedRelease {
  /** День после последнего рабочего, раньше `today`. */
  releaseOn: string;
  /** Пометка в журнал карты, если снять пришлось сегодня (на языке того, кто увольняет). */
  lateNote: string;
}

export async function releaseEmployeeHoldings(
  /** Только `createAdminClient()`, и только после гарда вызывающего экшена. */
  db: AdminClient,
  orgId: string,
  employeeId: string,
  /** Кто освобождает. `null` — ночная задача по наступившей дате увольнения (161):
   *  у неё пользователя нет, и строка журнала передач помечается системной. */
  actorId: string | null,
  /** Сегодня в поясе компании — дата записи в журнале передач. */
  today: string,
  /** Причина в журнале передач, на языке того, кто архивирует. */
  note: string,
  /** Пояс компании — для пересчёта заправок после возврата карт. */
  tz: string,
  /**
   * Увольнение задним числом: снять днём после последнего рабочего, если это не
   * раньше последней записи журнала карты (правило 195); иначе — сегодня с пометкой. Без него всё снимается сегодня, как раньше.
   */
  backdated?: BackdatedRelease,
): Promise<ReleasedHoldings> {
  const released: ReleasedHoldings = { tours: 0, cards: 0, failed: [] };
  const fail = (step: ReleaseFailure) => {
    if (!released.failed.includes(step)) released.failed.push(step);
  };
  const datedToday = (what: "cards") => {
    released.datedToday ??= [];
    if (!released.datedToday.includes(what)) released.datedToday.push(what);
  };
  const releaseOn = backdated && backdated.releaseOn < today ? backdated.releaseOn : null;
  // Что реально освободили — область для пересчёта заправок (см. конец функции).
  // Копим id по ходу: после освобождения держателя его уже не найти тем же
  // запросом, а полный проход по таблице заправок здесь не нужен и не разрешён.
  const returnedCardIds: string[] = [];
  const journalDates = new Set<string>();

  // Последний рубеж сервисного ключа: человек этой организации и уже в архиве.
  // Без него функция, позванная не по назначению, сняла бы всё с работающего.
  const { data: employee, error: employeeError } = await db
    .from("employees")
    .select("id")
    .eq("id", employeeId)
    .eq("organization_id", orgId)
    .not("archived_at", "is", null)
    .maybeSingle();
  if (employeeError) {
    released.failed.push("vehicles", "tours", "cards");
    return released;
  }
  if (!employee) return released;

  // ── Машины ──────────────────────────────────────────────────────────────
  // НЕ снимаем (решение владельца 17.10): машина уходит от водителя только актом
  // «Возврат машины» или «Замена» — с показанием, повреждениями и подписью.
  // Вызывающие проверяют это ДО архива (`vehiclesHeldBy`): увольнение «сегодня»
  // отказывает, ночная задача человека не архивирует, откат импорта пропускает.
  // Сюда машина доходит лишь гонкой (закрепили между проверкой и архивом) — тогда
  // не снимаем молча, а говорим: «vehicles» в failed, экран и журнал это покажут.
  const held = await vehiclesHeldBy(db, orgId, employeeId);
  if (held.error || held.plates.length) fail("vehicles");

  // ── Туры ────────────────────────────────────────────────────────────────
  const { data: tours, error: toursError } = await db
    .from("tours")
    .update({ assigned_employee_id: null })
    .eq("organization_id", orgId)
    .eq("assigned_employee_id", employeeId)
    .select("id");
  if (toursError) fail("tours");
  else {
    released.tours = tours?.length ?? 0;
    // Снятие тура — в журнал тура, как «снять закрепление» на экране (scheduling.ts):
    // по последнему событию assigned/unassigned жалобы определяют, кто вёз тур (258,
    // driver-resolve). Без события уволенный выглядел бы водителем тура «знает», без
    // «проверить». Пишем этим же служебным клиентом: у ночной задачи сессии нет.
    if (tours?.length) {
      const { error: auditError } = await db.from("audit_log").insert(
        tours.map((tr) =>
          buildAuditEvent({
            organizationId: orgId,
            actorId,
            entityType: "tour",
            entityId: tr.id as string,
            action: "unassigned",
            payload: { employee_id: null, removed_employee_id: employeeId, reason: "employee_released" },
          }),
        ),
      );
      // Тур уже снят, увольнение стоит — откатывать нечего; сбой журнала — в лог.
      if (auditError) console.error("[release] tour unassign audit failed:", auditError.message);
    }
  }

  // ── Топливные карты ─────────────────────────────────────────────────────
  const { data: cards, error: cardsReadError } = await db
    .from("fuel_cards")
    .select("id")
    .eq("organization_id", orgId)
    .eq("current_holder_id", employeeId);
  if (cardsReadError) fail("cards");
  for (const c of cards ?? []) {
    const { data: changed, error } = await db
      .from("fuel_cards")
      .update({ current_holder_id: null })
      .eq("id", c.id)
      .eq("organization_id", orgId)
      .eq("current_holder_id", employeeId)
      .select("id");
    if (error) {
      fail("cards");
      continue;
    }
    if (!changed?.length) continue;

    // Не раньше последней записи журнала карты (195): выдачу могли датировать завтрашним днём.
    // Задним числом (T3): день после ухода, если журнал позже него пуст; иначе — как
    // обычно (сегодня или последняя запись) и пометка, почему не день ухода.
    let occurredOn: string;
    let rowNote = note;
    if (releaseOn) {
      const floor = await systemHandoverDate(db, orgId, c.id as string, releaseOn);
      if (floor === releaseOn) {
        occurredOn = releaseOn;
      } else {
        occurredOn = floor > today ? floor : today;
        rowNote = `${note} · ${backdated!.lateNote}`;
        datedToday("cards");
      }
    } else {
      occurredOn = await systemHandoverDate(db, orgId, c.id as string, today);
    }
    const insertReturn = (on: string, text: string) =>
      db
        .from("fuel_card_handovers")
        .insert({
          organization_id: orgId,
          card_id: c.id,
          action: "returned",
          employee_id: employeeId,
          occurred_on: on,
          note: text,
          // Автора нет — значит освобождает ночная задача по наступившей дате
          // увольнения, и строка помечается системной (161). Ограничение в схеме
          // требует согласия этих двух полей, поэтому источник считается здесь, а не
          // угадывается на экране.
          recorded_by: actorId,
          source: actorId ? "human" : "system",
        })
        .select("id");
    let { data: entry, error: journalError } = await insertReturn(occurredOn, rowNote);
    // Прошлую дату база могла не принять по своей нижней границе (перенос карты
    // между локациями, 198) — тогда сегодня с пометкой, а не карта за уволенным.
    if (journalError && releaseOn && occurredOn < today) {
      occurredOn = await systemHandoverDate(db, orgId, c.id as string, today);
      rowNote = `${note} · ${backdated!.lateNote}`;
      ({ data: entry, error: journalError } = await insertReturn(occurredOn, rowNote));
      if (!journalError && entry?.length) datedToday("cards");
    }
    if (!journalError && entry?.length) {
      released.cards++;
      returnedCardIds.push(c.id as string);
      journalDates.add(occurredOn);
      continue;
    }

    // Журнал append-only: карта «на базе» без записи о возврате — дыра в истории.
    // Возвращаем держателя, чтобы состояние совпало с журналом, и говорим, что
    // карта не снята. Условие `current_holder_id is null` — не перетереть выдачу,
    // случившуюся между нашими запросами.
    const { data: reverted, error: revertError } = await db
      .from("fuel_cards")
      .update({ current_holder_id: employeeId })
      .eq("id", c.id)
      .eq("organization_id", orgId)
      .is("current_holder_id", null)
      .select("id");
    fail(!revertError && reverted?.length ? "cards" : "cardJournal");
  }

  // Журнал передач изменился — привязка заправок к водителю тоже (спек § 5.1, решение контролёра 22).
  // Тем же сервисным клиентом, что и возврат: у кадровика может не быть права fuel, и его
  // сессией RLS отказала бы молча. Провал увольнение не отменяет — только лог; «Пересчитать»
  // догонит.
  //
  // ОБЛАСТЬ, А НЕ ВСЯ ТАБЛИЦА. Полный проход читал все заправки организации по поводу одного
  // увольнения — и под сервисным ключом, то есть без возможности проверить право (ревью
  // безопасности, пункт 2). Освобождение знает всё, что нужно: сам сотрудник (его строки
  // могли сменить машину) и карты, по которым записан возврат.
  if (released.cards > 0) {
    try {
      await recomputeQuietly(orgId, tz, "release", {
        scope: { employeeIds: [employeeId], cardIds: returnedCardIds, vehicleIds: [] },
        client: db as unknown as RecomputeClient,
      });
      // Возврат карты датирован `today` (или датой последней записи журнала, если та позже) — держатель на прошлые числа не меняется
      // (`holderAt` берёт последнюю запись журнала с occurred_on <= дата заправки), поэтому
      // A9 хватает пересчитать за половину этой даты: полный
      // проход на каждое увольнение читал бы всю историю организации без нужды.
      await recomputeFindingsQuietly(orgId, tz, "release", { halves: halvesForDates([today, ...journalDates]) });
    } catch (e) {
      // `recomputeQuietly` гасит свои ошибки сам; ловим второй раз намеренно — обещание
      // «увольнение не отменяется из-за пересчёта» не должно зависеть от чужих внутренностей.
      console.error("[release] fuel recompute after card return:", e);
    }
  }

  return released;
}
