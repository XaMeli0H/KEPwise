// src/lib/actions/fuel-month.ts — действия месяца аудита топлива (спек 2026-10-11, § 3.3,
// 3.5, 3.8): закрыть и открыть снова, вывести машину из аудита и вернуть, принять расхождение
// по счёту и отменить, внести пробег из шага 3 и аннулировать показание там же.
//
// Гард у всех один — `requireFuelEdit()`: право «Топливо: запись» вместе с биллингом; в режиме
// «Все локации» отказ называет, что сделать (`allLocPickToEdit`). Закрывает любой с этим
// правом (решение владельца 4), в том числе сотрудник депо, не состоящий в головной.
//
// ДВА КЛИЕНТА, И У КАЖДОГО СВОЯ ГРАНИЦА:
//   • журнал месяца пишет ЧЕЛОВЕК — обычным клиентом под RLS (`writeMonthEvents`): политика
//     250 держит подпись, ручной код причины и право на топливо компании. Правок и удалений
//     нет: ошиблись — пишется обратное событие;
//   • месяц читает единый загрузчик `loadMonthViews` — служебным ключом по всем локациям
//     компании, строго ПОСЛЕ гарда: иначе сотрудник депо видел бы другое «осталось N», чем
//     головной офис. Тем же ключом — номера машин для журнала и точка пробега машины депо
//     (см. `addMonthOdometer`); граница там — машины месяца и локации компании по голове.
//
// ЗАКРЫТЫЙ МЕСЯЦ НЕ ПРАВЯТ. Пометки («вне аудита», «расхождение принято» и их отмены) и
// пробег шага 3 в месяце, который закрыт и без хвостов, отвечают `fuelMonthOpenFirst`:
// сначала человек открывает месяц сам, с причиной (`reopenMonth`).
//
// «ЗАКРЫТ ПО ЖУРНАЛУ, НО С ХВОСТАМИ» — НЕ ТУПИК. Если запись «открыт снова» после пересчёта
// не удалась, экран всё равно показывает месяц открытым (§ 3.4). Тогда действие сначала
// дописывает в журнал системное `reopened` (`openStaleClosed` → `reopenClosedMonths`: причина —
// то, что блокирует месяц уже сейчас, ДО действия человека) и только потом делает своё. Запись
// не удалась — действие не выполняется. Причин от действий человека система не выдумывает.
//
// «ОТПРАВИТЬ ПИСЬМО ЕЩЁ РАЗ» (`resendMonthSummaryMail`) — не действие над месяцем: журнал не
// пишется, кеш не сбрасывается, месяц не открывается и не пересчитывается. Письмо с PDF уходит
// владельцам от того закрытия, которое показывает экран; отказ почты — в ответе, след — в audit_log.
//
// ОТКАЗ — КОДОМ В ОТВЕТЕ. Все действия возвращают `{ ok: false, error }`; исключение
// (`ActionError`) кидает только гард.
//
// «УЖЕ ТАК» — НЕ ОШИБКА. Месяц уже закрыт, машина уже возвращена, принятие уже лежит или уже
// отменено (двойное нажатие, вторая вкладка, коллега успел раньше) — действие отвечает `ok`,
// второе событие в журнал не пишет и сбрасывает кеш раздела, чтобы отставшая вкладка догнала.
//
// Клиенту уходят только коды словаря; сырой текст базы — в лог сервера.
"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { editRefusalCode, type OrgSessionContext } from "@/lib/auth/session";
import { errorResult, trackAction } from "@/lib/activity/track-server";
import { recordAuditEvent } from "@/lib/audit/log";
import { createAdminClient } from "@/lib/supabase/admin";
import { todayIn } from "@/lib/i18n/datetime";
import { insertOdometerPointWithId, MAX_ODOMETER } from "@/lib/fleet/odometer-point";
import { prefillDecision } from "@/lib/telematics/odometer-prefill";
import { verifySnapshot } from "@/lib/telematics/odometer-snapshot";
import { writeOdometerTrace } from "@/lib/fleet/odometer-trace-server";
import { requireFuelEdit } from "@/lib/fuel-audit/fuel-edit-guard";
import { fuelOrgId } from "@/lib/fuel-audit/fuel-org";
import { fuelCompanyOrgIds } from "@/lib/fuel-audit/fuel-org-server";
import { halvesBetween, recomputeFindings, recomputeFindingsQuietly } from "@/lib/fuel-audit/findings-server";
import { activeMarks } from "@/lib/fuel-audit/month";
import {
  EXCLUDE_MAX, cleanReason, closeEventDetails, closeRefusal, collectRefusal, halfSnapshot, markGate, monthGate, monthHalfKeys,
  odometerGate, odometerRecomputeRange, odometerVoidRanges, noteWasDropped, parseMonthKey, sameAcceptance, type CloseResult,
} from "@/lib/fuel-audit/month-actions";
import { loadView, openStaleClosed, passGate } from "@/lib/fuel-audit/month-gate-server";
import { assembleMonthSummary } from "@/lib/fuel-audit/month-summary-server";
import {
  eventsBeforeClosing, keepMailAlive, MAIL_WAIT_MS, RESEND_WAIT_MS, resendMailResult, withTimeout, type ResendResult,
} from "@/lib/fuel-audit/month-summary-mail";
import { notifyOwners, sendSummaryMail } from "@/lib/fuel-audit/month-summary-mail-server";
import { isCollectedClose } from "@/lib/fuel-audit/month";
import { snapshotState } from "@/lib/fuel-audit/month-summary";
import { summarySectionKind } from "@/lib/fuel-audit/month-summary-screen";
import { assertNotDemo } from "@/lib/demo/guard";
import { isMonthClosedNow, writeMonthEvents, type MonthJournalResult, type WrittenMonthEvent } from "@/lib/fuel-audit/month-journal-server";
import { canVoidSource } from "@/lib/fuel-audit/odometer-journal";
import { isUuid } from "@/lib/fuel-audit/validate";

type Result = { ok: boolean; error?: string };

/** id в одном `in(...)`: длинный список не влезает в адрес запроса. */
const IDS_PER_QUERY = 100;

/**
 * Отказ журнала → код для человека: право отозвали — как отказ гарда, остальное — «Ошибка».
 * Имя действия в статистику пишет само действие, строкой у вызова `trackAction`: сторож
 * справочника действий (event-labels.test.ts) читает имена из кода и переменную не видит.
 */
function journalRefused(session: OrgSessionContext, r: Exclude<MonthJournalResult, "ok">): Result {
  return { ok: false, error: r === "refused" ? editRefusalCode(session) : "error" };
}

/**
 * Письмо владельцам ПОСЛЕ записи события и только когда есть снимок. Ждём его не дольше
 * `MAIL_WAIT_MS`: письмо уходит до ответа (так сказано в спеке), но месяц уже закрыт, и зависшая
 * почта его не держит. Любой сбой и истёкший срок — «failed» со строкой в логе, не исключение.
 * Опоздавшее письмо не бросаем: рассылка передана `after` и уходит и после ответа (`keepMailAlive`).
 */
async function mailSummary(
  session: OrgSessionContext, view: Parameters<typeof notifyOwners>[1],
  summary: Parameters<typeof notifyOwners>[2], ctx: Parameters<typeof notifyOwners>[3],
): Promise<"sent" | "skipped" | "failed"> {
  const sending = notifyOwners(session, view, summary, ctx).catch((e) => {
    console.error("[fuel-month] summary mail:", view.month, e);
    return "failed" as const;
  });
  // Срок ждёт только ответ: сама рассылка передана платформе (`after`) и дойдёт и после него.
  keepMailAlive(sending, after);
  return withTimeout(
    sending,
    MAIL_WAIT_MS,
    "failed" as const,
    () => console.error("[fuel-month] summary mail: timeout", view.month),
  );
}

/**
 * Повторное письмо: ждём не дольше `RESEND_WAIT_MS` и тоже передаём рассылку `after`. Сбой чтения
 * или сборки полного PDF — «failed» со строкой в логе (письма при этом нет); срок — «late».
 */
async function resendSummary(
  session: OrgSessionContext, view: Parameters<typeof sendSummaryMail>[1],
  summary: Parameters<typeof sendSummaryMail>[2], ctx: Parameters<typeof sendSummaryMail>[3],
): Promise<ResendResult> {
  const sending = sendSummaryMail(session, view, summary, ctx).then(resendMailResult).catch((e): ResendResult => {
    console.error("[fuel-month] summary mail resend:", view.month, e);
    return { ok: true, mail: "failed" };
  });
  keepMailAlive(sending, after);
  return withTimeout(
    sending,
    RESEND_WAIT_MS,
    { ok: true, mail: "late" } as ResendResult,
    () => console.error("[fuel-month] summary mail resend: timeout", view.month),
  );
}

/**
 * Подпись письма — с записанной строки, как на экране: момент — её `created_at` (часы базы, а не
 * сервера), имя автора — из её `details` (его ставит база). Строки нет — часы сервера.
 */
function stampOf(rows: readonly WrittenMonthEvent[]): { signedAt: string; eventDetails: Record<string, unknown> | null } {
  const row = rows[0];
  return { signedAt: row?.created_at ?? new Date().toISOString(), eventDetails: row?.details ?? null };
}

/** Событие записано: сбросить кеш раздела. */
function done(): Result {
  revalidatePath("/fuel", "layout");
  return { ok: true };
}

/** «Уже так»: события нет, но кеш раздела сбрасываем — отставшая вкладка увидит, как есть. */
function unchanged(): Result {
  revalidatePath("/fuel", "layout");
  return { ok: true };
}

/** «Уже закрыт / итог уже собран»: ничего не записано; непустое примечание человека — потеряно, скажем об этом. */
function unchangedClose(note: unknown): CloseResult {
  return { ...unchanged(), ...(noteWasDropped(false, note) ? { noteDropped: true } : {}) };
}

/**
 * «Закрыть месяц» (§ 3.8): отметка «кто и когда» с итогом, замка на данные нет.
 *
 * Пересчёт двух половин — СИНХРОННЫЙ и до проверки готовности: кнопки «Пересчитать» в разделе
 * нет, а тихий пересчёт после последнего события мог не сработать. Его сбой закрытие
 * останавливает: «закрыт» по вчерашним находкам хуже отказа.
 *
 * Отказы — кодом в ответе: `fuelMonthNotClosable` (месяц ещё идёт или он раньше начала
 * аудита) и `fuelMonthNotReady` (осталось N или ждёт счёт).
 */
export async function closeMonth(month: string, note?: string): Promise<CloseResult> {
  const session = await requireFuelEdit();
  // Журнал, находки и счета — головы компании, из какой бы локации ни закрывали.
  const orgId = fuelOrgId(session);
  const tz = session.organization.timezone;
  if (!parseMonthKey(month)) return { ok: false, error: "notFound" };

  // До пересчёта — только «есть ли что закрывать»: пересчитывать месяц до начала аудита незачем.
  const early = await loadView(orgId, tz, month);
  if (!early) return { ok: false, error: "error" };
  const earlyRefusal = closeRefusal(early);
  if (earlyRefusal === "already") return unchangedClose(note);
  if (earlyRefusal === "fuelMonthNotClosable") {
    await trackAction(session, "closeFuelMonth", errorResult(earlyRefusal));
    return { ok: false, error: earlyRefusal };
  }

  try {
    const { failed } = await recomputeFindings(orgId, tz, { halves: monthHalfKeys(month) });
    if (failed > 0) {
      console.error("[fuel-month] close: recompute failed rows", month, failed);
      await trackAction(session, "closeFuelMonth", errorResult("recompute"));
      return { ok: false, error: "error" };
    }
  } catch (e) {
    console.error("[fuel-month] close: recompute", month, e);
    await trackAction(session, "closeFuelMonth", errorResult("recompute"));
    return { ok: false, error: "error" };
  }

  const view = await loadView(orgId, tz, month);
  if (!view) return { ok: false, error: "error" };
  const refusal = closeRefusal(view);
  if (refusal === "already") return unchangedClose(note);
  if (refusal) {
    // Не закрыт заново — но если по журналу он всё ещё «закрыт», а хвосты есть, журнал
    // дописываем здесь же: месяц тронули, и «открыт снова» в нём должно стоять событием.
    // Сбой записи отказ не меняет (он в логе): месяц и так показывается открытым (§ 3.4).
    if (monthGate(view) === "sync_reopen") await openStaleClosed(session, month);
    await trackAction(session, "closeFuelMonth", errorResult(refusal));
    // Пересчёт мог изменить находки — экран должен показать месяц таким, каким его не закрыли.
    revalidatePath("/fuel", "layout");
    return { ok: false, error: refusal };
  }

  // Итог месяца замораживаем в самом событии. Не собрался — месяц всё равно закрываем (его
  // потом соберёт «Собрать итог»): сбой подсчёта не должен держать работу человека.
  let summary: Awaited<ReturnType<typeof assembleMonthSummary>> | null = null;
  try {
    summary = await assembleMonthSummary(session, view);
  } catch (e) {
    console.error("[fuel-month] close: summary", month, e);
  }

  // Примечание — в `reason`: у `closed` check 250 причины не требует, а политика пускает код
  // `manual` (умолчание журнала). Без примечания в базе пустая строка, как у прочих событий.
  const rows: WrittenMonthEvent[] = [];
  const written = await writeMonthEvents(session, [
    { month, kind: "closed", reason: cleanReason(note), details: closeEventDetails(view, summary, false) },
  ], rows);
  if (written !== "ok") {
    await trackAction(session, "closeFuelMonth", errorResult(written));
    return journalRefused(session, written);
  }
  await trackAction(session, "closeFuelMonth", "ok");
  const result = done();
  const mail = summary ? await mailSummary(session, view, summary, { note: cleanReason(note), collected: false, ...stampOf(rows) }) : undefined;
  return { ...result, summary: summary ? "saved" : "missing", ...(mail ? { mail } : {}) };
}

/**
 * «Собрать итог» у месяца, закрытого раньше (до итога месяца): второе событие `closed` с
 * признаком `collected` и снимком. Месяц остаётся закрытым как был: момент закрытия и
 * статус событие не двигает (`isCollectedClose`). Пересчёта нет — снимок описывает месяц
 * таким, какой он сейчас. Уже есть снимок — «уже так», без второго события. Сбой подсчёта —
 * события нет, ответ `fuelSummaryFailed`.
 */
export async function collectMonthSummary(month: string, note?: string): Promise<CloseResult> {
  const session = await requireFuelEdit();
  const orgId = fuelOrgId(session);
  const tz = session.organization.timezone;
  if (!parseMonthKey(month)) return { ok: false, error: "notFound" };

  const view = await loadView(orgId, tz, month);
  if (!view) return { ok: false, error: "error" };
  const refusal = collectRefusal(view);
  if (refusal === "already") return unchangedClose(note);
  if (refusal) {
    await trackAction(session, "collectFuelMonthSummary", errorResult(refusal));
    return { ok: false, error: refusal };
  }

  let summary: Awaited<ReturnType<typeof assembleMonthSummary>>;
  try {
    summary = await assembleMonthSummary(session, view);
  } catch (e) {
    console.error("[fuel-month] collect: summary", month, e);
    await trackAction(session, "collectFuelMonthSummary", errorResult("summary"));
    return { ok: false, error: "fuelSummaryFailed" };
  }

  const rows: WrittenMonthEvent[] = [];
  const written = await writeMonthEvents(session, [
    { month, kind: "closed", reason: cleanReason(note), details: closeEventDetails(view, summary, true) },
  ], rows);
  if (written !== "ok") {
    await trackAction(session, "collectFuelMonthSummary", errorResult(written));
    return journalRefused(session, written);
  }
  await trackAction(session, "collectFuelMonthSummary", "ok");
  const result = done();
  const mail = await mailSummary(session, view, summary, { note: cleanReason(note), collected: true, ...stampOf(rows) });
  return { ...result, summary: "saved", mail };
}

/**
 * «Открыть снова»: закрыли по ошибке — или нужно поправить пометки и пробег закрытого месяца.
 * Причина словами обязательна (и в базе — check 250). Месяц, который сейчас не закрыт,
 * открывать нечем — ответ `ok` без события. После записи — тихий пересчёт двух половин месяца.
 */
export async function reopenMonth(month: string, reason: string): Promise<Result> {
  const session = await requireFuelEdit();
  if (!parseMonthKey(month)) return { ok: false, error: "notFound" };
  const why = cleanReason(reason);
  if (!why) return { ok: false, error: "fuelReasonRequired" };

  let closed: boolean;
  try {
    // Журнал головы компании: к голове сессию приводит сам вход журнала (month-journal-server.ts).
    closed = await isMonthClosedNow(session, month);
  } catch (e) {
    console.error("[fuel-month] reopen: journal read", month, e);
    return { ok: false, error: "error" };
  }
  if (!closed) return unchanged();

  const written = await writeMonthEvents(session, [{ month, kind: "reopened", reasonCode: "manual", reason: why }]);
  if (written !== "ok") {
    await trackAction(session, "reopenFuelMonth", errorResult(written));
    return journalRefused(session, written);
  }
  // Открытый месяц снова считается рядовым пересчётом — в том числе размораживается (решение
  // 11): догоняем его сразу, чтобы находки по нынешним порогам человек увидел на этом же
  // экране, а не после чьего-то следующего действия. Месяц уже открыт; провал пересчёта его
  // не закрывает обратно — только лог, догонит следующий проход.
  await recomputeFindingsQuietly(fuelOrgId(session), session.organization.timezone, "fuel-month: reopen", { halves: monthHalfKeys(month) });
  await trackAction(session, "reopenFuelMonth", "ok");
  return done();
}

/**
 * Номера машин для журнала: журнал живёт 10 лет, а машину могут удалить (250, решение 2).
 * Служебным ключом — машина депо, в котором человек не состоит, под его RLS не видна;
 * граница — локации компании по голове из сессии. ВЫЗЫВАТЬ ТОЛЬКО ПОСЛЕ ГАРДА.
 * Сбой чтения — null и строка в логе.
 */
async function vehiclePlates(head: string, ids: readonly string[]): Promise<Map<string, string> | null> {
  const out = new Map<string, string>();
  try {
    const companyIds = await fuelCompanyOrgIds(head);
    const admin = createAdminClient();
    for (let i = 0; i < ids.length; i += IDS_PER_QUERY) {
      const { data, error } = await admin.from("vehicles").select("id, plate_number")
        .in("organization_id", companyIds).in("id", ids.slice(i, i + IDS_PER_QUERY)).limit(IDS_PER_QUERY);
      if (error) {
        console.error("[fuel-month] plates read:", error.message);
        return null;
      }
      for (const v of data ?? []) out.set(v.id as string, typeof v.plate_number === "string" ? v.plate_number : "");
    }
  } catch (e) {
    console.error("[fuel-month] plates read:", e);
    return null;
  }
  return out;
}

/**
 * «Вне аудита за этот месяц» — одной или нескольким машинам с общей причиной (решение
 * владельца 7: без пробега месяц закрыть можно). Событие — на каждую машину, с номером на
 * момент пометки. Принимаются только машины МЕСЯЦА (с привязанными заправками в нём) — их
 * список строит загрузчик, id от клиента сами ничего не решают. Уже помеченные пропускаются.
 */
export async function excludeVehicles(month: string, vehicleIds: string[], reason: string): Promise<Result> {
  const session = await requireFuelEdit();
  const orgId = fuelOrgId(session);
  if (!parseMonthKey(month)) return { ok: false, error: "notFound" };
  if (!Array.isArray(vehicleIds) || vehicleIds.length === 0) return { ok: false, error: "notFound" };
  if (vehicleIds.length > EXCLUDE_MAX) {
    // Экран шлёт пачками не больше EXCLUDE_MAX; сюда попадает только вызов мимо экрана.
    console.error("[fuel-month] exclude: too many vehicles", vehicleIds.length);
    return { ok: false, error: "error" };
  }
  if (!vehicleIds.every((id) => isUuid(id))) return { ok: false, error: "notFound" };
  const why = cleanReason(reason);
  if (!why) return { ok: false, error: "fuelReasonRequired" };

  const view = await loadView(orgId, session.organization.timezone, month);
  if (!view) return { ok: false, error: "error" };
  const refusal = await passGate(session, month, markGate(view));
  if (refusal) return { ok: false, error: refusal };

  const ids = [...new Set(vehicleIds)];
  const ofMonth = new Set(view.input.vehicles.map((v) => v.id));
  // Чужая машина, машина без заправок в месяце, выдуманный id — отказ всей пачке, а не
  // молчаливый пропуск: человек считал бы, что пометил всех.
  if (!ids.every((id) => ofMonth.has(id))) return { ok: false, error: "notFound" };
  const already = activeMarks(view.input.events).excludedVehicles;
  const fresh = ids.filter((id) => !already.has(id));
  if (fresh.length === 0) return unchanged();

  const plates = await vehiclePlates(orgId, fresh);
  if (!plates) return { ok: false, error: "error" };

  const written = await writeMonthEvents(session, fresh.map((id) => ({
    month, kind: "vehicle_excluded" as const, vehicleId: id, reason: why, details: { plate: plates.get(id) ?? "" },
  })));
  if (written !== "ok") {
    await trackAction(session, "excludeFuelVehicles", errorResult(written));
    return journalRefused(session, written);
  }
  await trackAction(session, "excludeFuelVehicles", "ok");
  return done();
}

/** «Вернуть в аудит»: обратное событие к пометке. В закрытом месяце — сначала открыть. */
export async function includeVehicle(month: string, vehicleId: string): Promise<Result> {
  const session = await requireFuelEdit();
  const orgId = fuelOrgId(session);
  if (!parseMonthKey(month) || !isUuid(vehicleId)) return { ok: false, error: "notFound" };

  const view = await loadView(orgId, session.organization.timezone, month);
  if (!view) return { ok: false, error: "error" };
  const refusal = await passGate(session, month, markGate(view));
  if (refusal) return { ok: false, error: refusal };
  const mark = activeMarks(view.input.events).excludedVehicles.get(vehicleId);
  if (!mark) return unchanged();

  // Номер — тот, что записан при пометке: возвращают ту же машину, под тем же номером.
  const plate = typeof mark.details?.plate === "string" ? mark.details.plate : "";
  const written = await writeMonthEvents(session, [{ month, kind: "vehicle_included", vehicleId, details: { plate } }]);
  if (written !== "ok") {
    await trackAction(session, "includeFuelVehicle", errorResult(written));
    return journalRefused(session, written);
  }
  await trackAction(session, "includeFuelVehicle", "ok");
  return done();
}

/**
 * «Принять расхождение» / «Счёта не будет» у половины. В журнал ложится СНИМОК расхождения,
 * посчитанный сервером на момент решения (нетто либо `no_invoice`), — клиент его не присылает.
 * Принятие действует, пока расхождение то же: новый счёт, выписка или правка итога гасят его,
 * и половина возвращается в счётчик (§ 3.5, шаг 1). Принятие с тем же снимком уже лежит —
 * второе событие не пишется.
 */
export async function acceptHalf(month: string, half: 1 | 2, reason: string): Promise<Result> {
  const session = await requireFuelEdit();
  const orgId = fuelOrgId(session);
  if (!parseMonthKey(month)) return { ok: false, error: "notFound" };
  if (half !== 1 && half !== 2) return { ok: false, error: "notFound" };
  const why = cleanReason(reason);
  if (!why) return { ok: false, error: "fuelReasonRequired" };

  const view = await loadView(orgId, session.organization.timezone, month);
  if (!view) return { ok: false, error: "error" };
  const refusal = await passGate(session, month, markGate(view));
  if (refusal) return { ok: false, error: refusal };
  const snapshot = halfSnapshot(view, half);
  // Половина сходится или фирма счета не сверяет: принимать нечего.
  if (!snapshot) return { ok: false, error: "fuelHalfNothingToAccept" };
  if (sameAcceptance(view, half, snapshot)) return unchanged();

  const written = await writeMonthEvents(session, [{ month, kind: "half_accepted", half, reason: why, details: snapshot }]);
  if (written !== "ok") {
    await trackAction(session, "acceptFuelHalf", errorResult(written));
    return journalRefused(session, written);
  }
  await trackAction(session, "acceptFuelHalf", "ok");
  return done();
}

/** Отмена принятия: обратное событие. В закрытом месяце — сначала открыть. */
export async function unacceptHalf(month: string, half: 1 | 2): Promise<Result> {
  const session = await requireFuelEdit();
  const orgId = fuelOrgId(session);
  if (!parseMonthKey(month)) return { ok: false, error: "notFound" };
  if (half !== 1 && half !== 2) return { ok: false, error: "notFound" };

  const view = await loadView(orgId, session.organization.timezone, month);
  if (!view) return { ok: false, error: "error" };
  const refusal = await passGate(session, month, markGate(view));
  if (refusal) return { ok: false, error: refusal };
  if (!activeMarks(view.input.events).acceptedHalves.has(half)) return unchanged();

  const written = await writeMonthEvents(session, [{ month, kind: "half_unaccepted", half }]);
  if (written !== "ok") {
    await trackAction(session, "unacceptFuelHalf", errorResult(written));
    return journalRefused(session, written);
  }
  await trackAction(session, "unacceptFuelHalf", "ok");
  return done();
}

/**
 * «Внести» пробег в шаге 3 месяца — по праву «Топливо: запись», без права на Check-up и для
 * машины любой локации компании (§ 4.3). Точка пишется сегодняшним моментом: задним числом
 * показание не ставится, а шагу 3 годится любое показание не раньше чем за 7 дней до конца месяца.
 *
 * ПОЧЕМУ СЛУЖЕБНЫЙ КЛЮЧ. Политика вставки журнала пробега (157) требует членства в
 * организации МАШИНЫ, а топливо ведут на всю фирму из одной локации: под своим клиентом
 * человек из головы не внёс бы пробег машине депо, и месяц нельзя было бы довести до нуля.
 *
 * ПОЭТОМУ КРУГ МАШИН — УЗКИЙ, И ЗАДАЁТ ЕГО СЕРВЕР. Право на топливо — не право на автопарк:
 * пробег двигает и график ТО. Принимается только машина ЭТОГО месяца — с привязанными
 * заправками в нём, по списку загрузчика (тот же, что у «вне аудита»); месяц — не раньше
 * начала аудита и не закрытый без хвостов (`odometerGate`). Затем вторая граница: машина лежит в
 * одной из локаций компании вызывающего (список — из `organizations` по голове из сессии, не
 * из ввода). Точка ложится в организацию машины, автор — вызывающий; событие — в `audit_log`
 * локации, где человек действует.
 *
 * Показание меньше последнего живого — отказ `odoNotGrowing`: счётчик назад не идёт, а
 * опечатку прошлого показания чинят аннулированием в «Журнале пробега».
 */
export async function addMonthOdometer(
  month: string,
  vehicleId: string,
  odometer: number,
  // Снимок показания трекера и признак «число взято из него без правки» (спек 2026-10-17):
  // подлинность и равенство `snapshot.km` проверяет `writeOdometerTrace`.
  tracker?: { token: string; filled: boolean },
): Promise<Result> {
  const session = await requireFuelEdit();
  const orgId = fuelOrgId(session);
  const tz = session.organization.timezone;
  if (!parseMonthKey(month) || !isUuid(vehicleId)) return { ok: false, error: "notFound" };
  const km = typeof odometer === "number" ? odometer : Number.NaN;
  if (!Number.isInteger(km) || km <= 0 || km > MAX_ODOMETER) return { ok: false, error: "odoBadReading" };

  const view = await loadView(orgId, tz, month);
  if (!view) return { ok: false, error: "error" };
  const refusal = await passGate(session, month, odometerGate(view, vehicleId));
  if (refusal) return { ok: false, error: refusal };

  let companyIds: string[];
  try {
    companyIds = await fuelCompanyOrgIds(orgId);
  } catch (e) {
    console.error("[fuel-month] odometer: company read", e);
    return { ok: false, error: "error" };
  }
  if (companyIds.length === 0) return { ok: false, error: "notFound" };

  const admin = createAdminClient();
  const { data: vehicle, error: vehicleErr } = await admin.from("vehicles").select("id, organization_id, plate_number, current_odometer")
    .eq("id", vehicleId).in("organization_id", companyIds).maybeSingle();
  if (vehicleErr) {
    console.error("[fuel-month] odometer: vehicle read", vehicleErr.message);
    return { ok: false, error: "error" };
  }
  // Машину удалили или она ушла в другую фирму — «не найдена», как и несуществующая.
  if (!vehicle) return { ok: false, error: "notFound" };

  // Последнее живое показание — по всем локациям компании: журнал машины, переехавшей между
  // депо, лежит в обеих.
  const { data: last, error: lastErr } = await admin.from("vehicle_odometer_entries").select("odometer, recorded_at")
    .in("organization_id", companyIds).eq("vehicle_id", vehicleId).is("voided_at", null)
    .order("recorded_at", { ascending: false }).order("id", { ascending: false }).limit(1);
  if (lastErr) {
    console.error("[fuel-month] odometer: last reading", lastErr.message);
    return { ok: false, error: "error" };
  }
  const previous = last?.[0] ?? null;
  if (previous && km < Number(previous.odometer)) return { ok: false, error: "odoNotGrowing" };

  const { error: pointError, id: pointId } = await insertOdometerPointWithId(admin, {
    orgId: vehicle.organization_id as string,
    vehicleId,
    odometer: km,
    recordedBy: session.userId,
    source: "manual",
  });
  if (pointError) {
    console.error("[fuel-month] odometer: insert", pointError);
    await trackAction(session, "addFuelMonthOdometer", errorResult("insert"));
    return { ok: false, error: pointError === "odoBadReading" ? pointError : "error" };
  }

  // След источника (с трекера / вручную) — только после записанной точки; отказы выше до него
  // не доходят. Сбой следа показание не отменяет (writeOdometerTrace не бросает).
  if (pointId) {
    const snap = verifySnapshot(tracker?.token, vehicleId);
    const trackerFillable = snap !== null && prefillDecision(snap, Number(vehicle.current_odometer ?? 0)) === "fill";
    await writeOdometerTrace({
      orgId: vehicle.organization_id as string,
      vehicleId,
      process: "monthly_round",
      recordId: pointId,
      odometer: km,
      token: tracker?.token,
      // Только годный снимок и решение fill: скачок (jump) «с трекера» не хранится.
      filled: tracker?.filled === true && trackerFillable,
      recordedBy: session.userId,
    });
  }

  try {
    await recordAuditEvent({
      // Журнал — в локации, где человек действует: вставку в audit_log RLS пускает только в
      // свою организацию, а в организации машины человек может не состоять.
      organizationId: session.organization.id, actorId: session.userId,
      entityType: "vehicle", entityId: vehicleId, action: "odometer_added_fuel_month",
      payload: {
        month, odometer: km, previous: previous ? Number(previous.odometer) : null,
        vehicle_organization_id: vehicle.organization_id, plate: vehicle.plate_number ?? "",
      },
    });
  } catch (e) {
    // Точка уже в журнале пробега со своим автором и моментом (recorded_by/recorded_at) и
    // снимается только аннулированием — показание не отменяем, пропуск — в логе сервера.
    console.error("[fuel-month] odometer audit failed (reading kept, signed on row):", vehicleId, e);
  }

  // Новая точка закрывает интервал от прошлого показания до сегодня — расход меняется во
  // всех его половинах. Пересчёт ждём: человек должен увидеть месяц уже с новыми находками.
  // Его сбой показание не отменяет — точка записана, находки догонит следующий пересчёт.
  const previousDay = typeof previous?.recorded_at === "string" ? previous.recorded_at.slice(0, 10) : null;
  const range = odometerRecomputeRange(todayIn(tz), previousDay);
  try {
    const { failed } = await recomputeFindings(orgId, tz, { halves: halvesBetween(range.from, range.to) });
    if (failed > 0) console.error("[fuel-month] odometer: recompute failed rows", failed);
  } catch (e) {
    console.error("[fuel-month] odometer: recompute", e);
  }

  await trackAction(session, "addFuelMonthOdometer", "ok");
  revalidatePath("/fuel", "layout");
  // Триггер 157 поднял `current_odometer` машины; обход считает «нет пробега за месяц» по
  // живым точкам — обе страницы обязаны показать новое число.
  revalidatePath("/inspection", "layout");
  revalidatePath("/fleet", "layout");
  return { ok: true };
}

/** Столько же, сколько у аннулирования на обходе (`voidOdometerEntry`). */
const VOID_REASON_MAX = 300;

/**
 * «Аннулировать» показание в «Журнале пробега» шага 3 — для машины ЛЮБОЙ локации компании
 * (§ 4.3: единственное место, где человек с одним правом на топливо чинит опечатку в пробеге).
 * Обычное аннулирование (`voidOdometerEntry`) работает только в локации сессии, а опечатка
 * «999 999» у машины депо не дала бы внести верное число: `addMonthOdometer` отвечал бы
 * `odoNotGrowing`.
 *
 * Границы — те же, что у `addMonthOdometer`, и задаёт их сервер: показание читается служебным
 * ключом только среди локаций компании вызывающего; его машина обязана быть машиной ЭТОГО
 * месяца, а месяц — не раньше начала аудита и не закрытый без хвостов (`odometerGate`).
 * Аннулируется только то, что внёс человек (`canVoidSource`): показание телематики прислал
 * прибор, пробег акта исправляют на самом акте.
 *
 * Страж 157/221 (`vehicle_odometer_entries_guard_update`) служебному ключу правку разрешает
 * целиком, поэтому правила стража повторены здесь: аннулирование не снимается (строка
 * обновляется только пока `voided_at` пуст), подпись — вызывающий. Причина обязательна.
 */
export async function voidMonthOdometer(month: string, entryId: string, reason: string): Promise<Result> {
  const session = await requireFuelEdit();
  const orgId = fuelOrgId(session);
  const tz = session.organization.timezone;
  if (!parseMonthKey(month) || !isUuid(entryId)) return { ok: false, error: "notFound" };
  const why = cleanReason(reason).slice(0, VOID_REASON_MAX);
  if (!why) return { ok: false, error: "fuelVoidReasonRequired" };

  const view = await loadView(orgId, tz, month);
  if (!view) return { ok: false, error: "error" };

  let companyIds: string[];
  try {
    companyIds = await fuelCompanyOrgIds(orgId);
  } catch (e) {
    console.error("[fuel-month] odometer void: company read", e);
    return { ok: false, error: "error" };
  }
  if (companyIds.length === 0) return { ok: false, error: "notFound" };

  const admin = createAdminClient();
  const { data: entry, error: readErr } = await admin.from("vehicle_odometer_entries")
    .select("id, organization_id, vehicle_id, odometer, recorded_at, source, voided_at")
    .eq("id", entryId).in("organization_id", companyIds).maybeSingle();
  if (readErr) {
    console.error("[fuel-month] odometer void: read", readErr.message);
    return { ok: false, error: "error" };
  }
  // Показание чужой фирмы — «не найдено», как и несуществующее.
  if (!entry) return { ok: false, error: "notFound" };

  const refusal = await passGate(session, month, odometerGate(view, entry.vehicle_id as string));
  if (refusal) return { ok: false, error: refusal };
  if (entry.voided_at) return { ok: false, error: "odoAlreadyVoided" };
  if (entry.source === "handover") return { ok: false, error: "odoActFixOnAct" };
  if (!canVoidSource(entry.source as string)) return { ok: false, error: "odoNotVoidable" };

  const { data, error } = await admin.from("vehicle_odometer_entries")
    .update({ voided_at: new Date().toISOString(), voided_by: session.userId, void_reason: why })
    .eq("id", entryId).in("organization_id", companyIds).is("voided_at", null).select("id");
  if (error) {
    console.error("[fuel-month] odometer void:", error.message);
    await trackAction(session, "voidFuelMonthOdometer", errorResult(error.code));
    return { ok: false, error: "error" };
  }
  // Ноль строк без ошибки: показание аннулировали между чтением и записью.
  if (!data?.length) return { ok: false, error: "odoAlreadyVoided" };

  try {
    await recordAuditEvent({
      // Журнал — в локации, где человек действует: в организации машины он может не состоять.
      organizationId: session.organization.id, actorId: session.userId,
      entityType: "vehicle_odometer_entry", entityId: entryId, action: "voided",
      payload: {
        month, reason: why, source: entry.source, vehicle_id: entry.vehicle_id,
        vehicle_organization_id: entry.organization_id, odometer: entry.odometer, recorded_at: entry.recorded_at,
      },
    });
  } catch (e) {
    // Аннулирование уже подписано на самой строке (кто, когда, почему) и не снимается.
    console.error("[fuel-month] odometer void audit failed (void kept, signed on row):", entryId, e);
  }

  // Исчезнувшая точка меняет интервал и до себя, и после — до сегодня: расход считается
  // заново во всех этих половинах. Пересчёт ждём; его сбой аннулирование не отменяет.
  const halves = [...new Set(
    odometerVoidRanges(todayIn(tz), String(entry.recorded_at).slice(0, 10)).flatMap((r) => halvesBetween(r.from, r.to)),
  )];
  try {
    const { failed } = await recomputeFindings(orgId, tz, { halves });
    if (failed > 0) console.error("[fuel-month] odometer void: recompute failed rows", failed);
  } catch (e) {
    console.error("[fuel-month] odometer void: recompute", e);
  }

  await trackAction(session, "voidFuelMonthOdometer", "ok");
  revalidatePath("/fuel", "layout");
  // Триггер 157 пересчитал `current_odometer` по живым точкам — он мог упасть, и обход с
  // карточкой машины обязаны показать новое число.
  revalidatePath("/inspection", "layout");
  revalidatePath("/fleet", "layout");
  return { ok: true };
}

/**
 * «Отправить письмо ещё раз» у закрытого месяца с итогом: то же письмо с полным PDF, что уходит при
 * закрытии, — от закрытия, которое показывает экран, без открытия и пересчёта месяца. Месяц и итог
 * сервер читает сам; от клиента приходит только ключ месяца. Подписывает закрывший (не нажавший),
 * решения в PDF — на момент отправки. Журнал месяца не трогаем и кеш не сбрасываем: месяц не менялся.
 * След — строка в `audit_log` после отправки (с исходом); её сбой ответ не меняет.
 *
 * СЛУЖЕБНОЕ ДЕЙСТВИЕ — только провайдер, вошедший в фирму (решение владельца 12.11.2026: «кнопка
 * нужна разово, клиентам она не нужна»). Сотрудник фирмы, даже с правом «Топливо: запись», получает
 * отказ; строку с кнопкой ему не показывают. Гард права остаётся: провайдер действует в фирме с тем
 * же правом на топливо и той же подпиской, что и её сотрудник.
 */
export async function resendMonthSummaryMail(month: string): Promise<ResendResult> {
  const session = await requireFuelEdit();
  // `requireFuelEdit` демо не отсекает (у посетителя право на топливо есть): письма в демо закрыты явно.
  assertNotDemo(session);
  // Только провайдер: отказ до любого чтения (см. шапку действия).
  if (!session.isPlatformAdmin) return { ok: false, error: "forbidden" };
  if (!parseMonthKey(month)) return { ok: false, error: "notFound" };

  const view = await loadView(fuelOrgId(session), session.organization.timezone, month);
  if (!view) return { ok: false, error: "error" };
  // Итог есть тем же правилом, что у экрана и «Скачать PDF»: «закрыт по журналу, но с хвостами» итога не даёт.
  const state = snapshotState(view.input.events);
  if (summarySectionKind(view.status, state) !== "block" || state.state !== "snapshot") {
    return { ok: false, error: "fuelSumPdfNone" };
  }
  const { event } = state;

  const result = await resendSummary(session, view, state.summary, {
    note: event.reason ?? "",
    signedAt: event.created_at,
    collected: isCollectedClose({ kind: "closed", details: event.details }),
    eventDetails: event.details,
    signer: { actorId: event.actor_id ?? null },
    eventsBefore: eventsBeforeClosing(view.input.events, event),
    asOf: new Date().toISOString(),
    fullReportRequired: true,
  });

  try {
    await recordAuditEvent({
      // В локации, где человек действует (вставку в audit_log RLS пускает только в свою организацию).
      // Ключ месяца — не uuid, поэтому `entityId` пуст: месяц и исход — в `payload`.
      organizationId: session.organization.id, actorId: session.userId,
      entityType: "fuel", action: "month_summary_mail_resent",
      payload: { month, outcome: result.mail, delivered: result.delivered ?? null, total: result.total ?? null },
    });
  } catch (e) {
    // Письмо уже ушло (или нет) — след не должен менять ответ; пропуск — в логе сервера.
    console.error("[fuel-month] resend audit failed:", month, e);
  }

  await trackAction(session, "resendFuelMonthSummaryMail", result.mail === "failed" ? errorResult("mail") : "ok");
  return result;
}
