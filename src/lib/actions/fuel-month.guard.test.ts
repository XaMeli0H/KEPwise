import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * Гарды и порядок проверок читаем по исходнику (тот же приём, что в
 * fuel-invoices.guard.test.ts): поднимать Supabase в unit-тесте дороже, чем сверить, что
 * вход в действие закрыт, запись идёт в голову компании от имени вызывающего, а отказ не
 * молчит. Решения («можно ли закрыть», снимок расхождения, комментарий у жёсткой находки)
 * проверены поведением — в src/lib/fuel-audit/month-actions.test.ts.
 */
const read = (path: string) => readFileSync(path, "utf8");
const src = read("src/lib/actions/fuel-month.ts");
const journal = read("src/lib/fuel-audit/month-journal-server.ts");
const guard = read("src/lib/fuel-audit/fuel-edit-guard.ts");
const gates = read("src/lib/fuel-audit/month-gate-server.ts");
const audit = read("src/lib/actions/fuel-audit.ts");

const ACTIONS = [
  "closeMonth", "reopenMonth", "excludeVehicles", "includeVehicle", "acceptHalf", "unacceptHalf", "addMonthOdometer",
  "voidMonthOdometer", "collectMonthSummary", "resendMonthSummaryMail",
] as const;

/** Тело функции: от объявления до её закрывающей скобки в начале строки. */
function body(source: string, fn: string, prefix = "export async function "): string {
  const start = source.indexOf(`${prefix}${fn}(`);
  expect(start, fn).toBeGreaterThanOrEqual(0);
  const end = source.indexOf("\n}\n", start);
  expect(end, fn).toBeGreaterThan(start);
  return source.slice(start, end);
}

/** Директива файла действий — строкой кода, а не упоминанием в комментарии. */
const USE_SERVER = /^"use server";/m;

/** Всё, что ходит в базу или пишет: до гарда ничего из этого стоять не должно. */
const DB_CALLS = [
  "createClient(", "createAdminClient(", "loadMonthViews(", "loadView(", "writeMonthEvents(", "isMonthClosedNow(",
  "recomputeFindings(", "recomputeFindingsQuietly(", "fuelCompanyOrgIds(", "insertOdometerPointWithId(", "recordAuditEvent(", "passGate(",
  "openStaleClosed(", "reopenClosedMonths(", ".from(", ".rpc(",
];
const dict = read("src/lib/i18n/action-errors.ts");

describe("fuel-month: гарды", () => {
  it("файл — server actions, наружу только десять действий", () => {
    expect(src).toMatch(USE_SERVER);
    const exported = [...src.matchAll(/\nexport (?:async function|function|const|type) (\w+)/g)].map((m) => m[1]);
    expect(exported.sort()).toEqual([...ACTIONS].sort());
  });

  it("каждое действие требует право записи в топливо ДО первого обращения к базе", () => {
    for (const fn of ACTIONS) {
      const b = body(src, fn);
      const at = b.indexOf("await requireFuelEdit()");
      expect(at, fn).toBeGreaterThan(0);
      for (const call of DB_CALLS) {
        const first = b.indexOf(call);
        if (first !== -1) expect(first, `${fn}: ${call}`).toBeGreaterThan(at);
      }
    }
  });

  it("гард — общий: право «Топливо: запись» вместе с биллингом, отказ называет «Все локации»", () => {
    expect(src).toContain('import { requireFuelEdit } from "@/lib/fuel-audit/fuel-edit-guard"');
    expect(src).not.toContain("async function requireFuelEdit");
    expect(guard).not.toMatch(USE_SERVER);
    expect(guard).toContain("hasOrgContext(session)");
    expect(guard).toContain('canEditModule(session, "fuel")');
    expect(guard).toContain("throw refuseEdit(session)");
    // Тем же гардом закрыты и решения у находки.
    expect(audit).toContain('import { requireFuelEdit } from "@/lib/fuel-audit/fuel-edit-guard"');
    expect(audit).not.toContain("async function requireFuelEdit");
  });

  it("месяц и его данные — головы компании: действия месяца идут через fuelOrgId(session)", () => {
    for (const fn of ACTIONS) expect(body(src, fn), fn).toContain("fuelOrgId(session)");
    // `reopenMonth` пишет в журнал через общий вход, а после записи тихо пересчитывает две
    // половины месяца — по голове компании, после гарда и только после удачной записи.
    const reopen = body(src, "reopenMonth");
    const quiet = reopen.indexOf('recomputeFindingsQuietly(fuelOrgId(session), session.organization.timezone, "fuel-month: reopen", { halves: monthHalfKeys(month) })');
    expect(quiet).toBeGreaterThan(reopen.indexOf("writeMonthEvents(session,"));
    expect(quiet).toBeGreaterThan(reopen.indexOf('if (written !== "ok")'));
    expect(reopen).toContain("isMonthClosedNow(session, month)");
    expect(reopen).toContain("writeMonthEvents(session,");
    expect(reopen).not.toContain("createAdminClient(");
    expect(journal.match(/fuelOrgId\(session\)/g)?.length).toBeGreaterThanOrEqual(2);
    // Сотрудник депо, не состоящий в головной, закрывает месяц: id локации в журнал не идёт.
    expect(src).not.toMatch(/organization_id:\s*session\.organization\.id/);
  });

  it("в журнал пишет только общий вход — клиентом сессии, в голову, от имени вызывающего", () => {
    expect(src).not.toContain('from("fuel_audit_month_events")');
    expect(journal).not.toContain("createAdminClient");
    expect(journal).not.toMatch(USE_SERVER);
    expect(journal).toContain("const orgId = fuelOrgId(session)");
    expect(journal).toContain("organization_id: orgId");
    expect(journal).toContain("actor_id: session.userId");
    // Имя автора в событие кладёт база (триггер 250), а не этот файл: присланное не доверяется.
    expect(journal).not.toMatch(/actor_name\s*:/);
    expect(journal).not.toContain("session.profile");
    expect(journal).toContain("details: e.details ?? {},");
    const loader = read("src/lib/fuel-audit/month-server.ts");
    // «Кто закрыл» — общим правилом подписи: команда, иначе имя из самого события.
    expect(loader).toContain("closedBy: eventActorName(closed, names),");
    expect(read("src/lib/fuel-audit/month.ts")).toContain("event.details?.actor_name");
    // Время события ставит база, человек его не присылает.
    expect(journal).not.toContain("created_at:");
    // Отказ без строк не выдаётся за успех.
    expect(journal).toContain('.insert(rows).select("id, created_at, details")');
    expect(journal).toContain("!== rows.length");
    // Правок и удалений у журнала нет.
    expect(journal).not.toMatch(/\.(update|delete|upsert)\(/);
    // В файле действий единственная правка — аннулирование показания пробега
    // (`voidMonthOdometer`, таблица журнала пробега); журнал месяца она не трогает.
    expect(src).not.toMatch(/\.(delete|upsert)\(/);
    expect(src.match(/\.update\(/g)?.length).toBe(1);
    expect(body(src, "voidMonthOdometer")).toContain('await admin.from("vehicle_odometer_entries")\n    .update({');
    expect(src).not.toMatch(/from\("fuel_audit_month_events"\)/);
  });

  it("человек пишет только ручные коды причины", () => {
    const codes = [...`${src}\n${audit}`.matchAll(/reasonCode:\s*"(\w+)"/g)].map((m) => m[1]);
    for (const code of codes) expect(["manual", "verdict_returned"]).toContain(code);
    expect(journal).toContain('reasonCode?: "manual" | "verdict_returned"');
  });

  it("closeMonth: синхронный пересчёт двух половин ДО записи, неготовый месяц — отказ кодом", () => {
    const b = body(src, "closeMonth");
    const recompute = b.indexOf("await recomputeFindings(");
    const write = b.indexOf("writeMonthEvents(");
    expect(recompute).toBeGreaterThan(0);
    expect(write).toBeGreaterThan(recompute);
    expect(b).toContain("monthHalfKeys(month)");
    // Месяц перечитывается ПОСЛЕ пересчёта: готовность решают свежие находки.
    expect(b.lastIndexOf("loadView(")).toBeGreaterThan(recompute);
    expect(b.lastIndexOf("closeRefusal(")).toBeGreaterThan(recompute);
    // Один канал отказа с соседями: код в ответе (он переживает прод-сборку) и след в статистике.
    expect(b).toContain("return { ok: false, error: refusal };");
    expect(b).toContain("return { ok: false, error: earlyRefusal };");
    expect(b.match(/trackAction\(session, "closeFuelMonth", errorResult\((refusal|earlyRefusal)\)\)/g)?.length).toBe(2);
    expect(b).toContain('kind: "closed"');
    expect(b).toContain("details: closeEventDetails(view, summary, false)");
    // Сбой итога закрытие не останавливает: ловим, пишем в лог и закрываем без снимка.
    expect(b).toContain("assembleMonthSummary(session, view)");
    expect(b).toContain('summary: summary ? "saved" : "missing"');
    // Сбой пересчёта закрытие останавливает: «закрыт» по вчерашним находкам хуже отказа.
    expect(b).toContain("failed > 0");
  });

  it("collectMonthSummary: без пересчёта, «уже есть» — без записи, сбой подсчёта — кодом и без события", () => {
    const b = body(src, "collectMonthSummary");
    expect(b).not.toContain("recomputeFindings(");
    expect(b).not.toContain("openStaleClosed(");
    expect(b).toContain("if (refusal === \"already\") return unchangedClose(note);");
    const assemble = b.indexOf("assembleMonthSummary(session, view)");
    expect(assemble).toBeGreaterThan(b.indexOf("collectRefusal(view)"));
    expect(b.indexOf("writeMonthEvents(")).toBeGreaterThan(assemble);
    expect(b).toContain('error: "fuelSummaryFailed"');
    expect(b).toContain("details: closeEventDetails(view, summary, true)");
  });

  it("письмо владельцам: после записи события, только со снимком, срок ожидания и «failed» при любом сбое", () => {
    const helper = body(src, "mailSummary", "async function ");
    expect(helper).toContain("withTimeout(");
    expect(helper).toContain("notifyOwners(session, view, summary, ctx).catch(");
    expect(helper).toContain("MAIL_WAIT_MS");
    expect(helper).toContain('return "failed" as const;');
    expect(helper).toContain("[fuel-month] summary mail:");
    // Опоздавшее письмо не бросаем: та же рассылка передана `after` до ожидания со сроком.
    expect(src).toContain('import { after } from "next/server";');
    expect(helper).toContain("keepMailAlive(sending, after);");
    expect(helper.indexOf("keepMailAlive(")).toBeLessThan(helper.indexOf("withTimeout("));
    expect(helper).toMatch(/withTimeout\(\s*sending,\s*MAIL_WAIT_MS/);
    // Закрытие: событие → статистика → письмо; без снимка письма нет; ответ несёт `mail`.
    const close = body(src, "closeMonth");
    expect(close.indexOf("mailSummary(")).toBeGreaterThan(close.indexOf("writeMonthEvents("));
    expect(close.indexOf("mailSummary(")).toBeGreaterThan(close.indexOf('trackAction(session, "closeFuelMonth", "ok")'));
    expect(close).toContain("summary ? await mailSummary(");
    expect(close).toContain("collected: false");
    expect(close).toContain("...(mail ? { mail } : {})");
    // Сбор итога: то же, письмо с признаком «собрано позже».
    const collect = body(src, "collectMonthSummary");
    expect(collect.indexOf("mailSummary(")).toBeGreaterThan(collect.indexOf("writeMonthEvents("));
    expect(collect.indexOf("mailSummary(")).toBeGreaterThan(collect.indexOf('trackAction(session, "collectFuelMonthSummary", "ok")'));
    expect(collect).toContain("collected: true");
    // Отказ записи письма не шлёт: до `written !== "ok"` письма нет.
    for (const b of [close, collect]) {
      expect(b.indexOf("mailSummary(")).toBeGreaterThan(b.indexOf('if (written !== "ok")'));
    }
    // Письмо — не до гарда и не вне закрытия/сбора.
    expect(src.match(/mailSummary\(/g)?.length).toBe(3); // объявление + два вызова
  });

  it("причина обязательна там, где человек берёт решение на себя", () => {
    for (const fn of ["reopenMonth", "excludeVehicles", "acceptHalf"]) {
      const b = body(src, fn);
      expect(b, fn).toContain("cleanReason(reason)");
      expect(b, fn).toContain('"fuelReasonRequired"');
    }
  });

  it("excludeVehicles: не больше пачки, только машины месяца, номер — в событие", () => {
    const b = body(src, "excludeVehicles");
    expect(b).toContain("EXCLUDE_MAX");
    expect(b).toContain("view.input.vehicles");
    expect(b).toContain("plate");
    expect(b).toContain('kind: "vehicle_excluded"');
  });

  it("acceptHalf пишет снимок расхождения, а не то, что прислал клиент", () => {
    const b = body(src, "acceptHalf");
    expect(b).toContain("halfSnapshot(view, half)");
    expect(b).toContain("details: snapshot");
    expect(b).toMatch(/half !== 1 && half !== 2/);
  });

  it("отказ — кодом в ответе: исключение кидает только гард", () => {
    expect(src).not.toMatch(/\bthrow\b/);
    expect(src).not.toMatch(/new ActionError|import \{ ActionError \}/);
  });

  it("пометки закрытого месяца не меняются: решает вычисленный статус, отказ — до записи", () => {
    for (const fn of ["excludeVehicles", "includeVehicle", "acceptHalf", "unacceptHalf"]) {
      const b = body(src, fn);
      const rule = b.indexOf("const refusal = await passGate(session, month, markGate(view));");
      expect(rule, fn).toBeGreaterThan(0);
      expect(b.indexOf("if (refusal) return { ok: false, error: refusal };"), fn).toBeGreaterThan(rule);
      expect(b.indexOf("writeMonthEvents("), fn).toBeGreaterThan(rule);
    }
    const rules = read("src/lib/fuel-audit/month-actions.ts");
    const gate = body(rules, "monthGate", "export function ");
    expect(gate).toContain('if (!monthClosedNow(view)) return "ok";');
    expect(gate).toContain('return view.status === "reopened" ? "sync_reopen" : "open_first";');
    const pass = body(gates, "passGate");
    expect(pass).toContain('if (gate === "open_first") return "fuelMonthOpenFirst";');
  });

  it("закрыт по журналу, но с хвостами: сначала системное «открыт снова», сбой записи — действие не идёт", () => {
    // Ворота — общий серверный модуль (не "use server"): ими же пользуется перепривязка
    // заправки из находки, и правило «закрытый месяц не правят» остаётся одним.
    expect(gates).not.toMatch(USE_SERVER);
    expect(gates).toContain('import "server-only";');
    const pass = body(gates, "passGate");
    expect(pass).toContain('return (await openStaleClosed(session, month)) ? null : "error";');
    const open = body(gates, "openStaleClosed");
    // Причину выводит проверка пересчёта из того, что блокирует; подсказки-причины от действия нет.
    expect(open).toContain("await reopenClosedMonths(fuelOrgId(session), session.organization.timezone, monthHalfKeys(month), null);");
    expect(open).toContain("return false;");
    // Системное событие зовётся только отсюда — и только по решению ворот.
    expect(src).not.toContain("reopenClosedMonths(");
    expect(gates.match(/await reopenClosedMonths\(/g)?.length).toBe(1);
    expect(gates.match(/openStaleClosed\(session, month\)/g)?.length).toBe(1);
    expect(src.match(/openStaleClosed\(session, month\)/g)?.length).toBe(1);
    expect(src).not.toContain("fuel_month_reopen");
    expect(gates).not.toContain("fuel_month_reopen");
    // closeMonth: не закрыл заново — журнал такого месяца всё равно становится правдивым.
    const close = body(src, "closeMonth");
    expect(close).toContain('if (monthGate(view) === "sync_reopen") await openStaleClosed(session, month);');
    expect(close.indexOf("openStaleClosed(")).toBeGreaterThan(close.indexOf("await recomputeFindings("));
  });

  it("«уже так» отвечает ok без события, но сбрасывает кеш раздела", () => {
    const fn = body(src, "unchanged", "function ");
    expect(fn).toContain('revalidatePath("/fuel", "layout")');
    for (const [name, count] of [["closeMonth", 2], ["reopenMonth", 1], ["excludeVehicles", 1], ["includeVehicle", 1], ["acceptHalf", 1], ["unacceptHalf", 1]] as const) {
      const re = name === "closeMonth" ? /return unchangedClose\(note\);/g : /return unchanged\(\);/g;
      expect(body(src, name).match(re)?.length, name).toBe(count);
      expect(body(src, name), name).not.toContain("return { ok: true };");
    }
    // Повторное принятие с тем же снимком — тоже «уже так».
    const accept = body(src, "acceptHalf");
    expect(accept.indexOf("sameAcceptance(view, half, snapshot)")).toBeGreaterThan(accept.indexOf("halfSnapshot(view, half)"));
    expect(accept.indexOf("sameAcceptance(view, half, snapshot)")).toBeLessThan(accept.indexOf("writeMonthEvents("));
  });

  it("новые коды отказов есть в списке известных ошибок", () => {
    for (const code of [
      "fuelMonthNotReady", "fuelMonthNotClosable", "fuelMonthOpenFirst", "fuelReasonRequired", "fuelHalfNothingToAccept",
      "odoNotGrowing", "findingVerdictNotAllowed", "findingChangedMeanwhile",
    ]) expect(dict, code).toContain(`"${code}",`);
  });

  it("addMonthOdometer: служебным ключом — только машине ЭТОГО месяца, не любой машине компании", () => {
    const b = body(src, "addMonthOdometer");
    expect(b).toMatch(/^export async function addMonthOdometer\(\s*month: string,\s*vehicleId: string,\s*odometer: number,/);
    const view = b.indexOf("await loadView(orgId, tz, month)");
    const rule = b.indexOf("const refusal = await passGate(session, month, odometerGate(view, vehicleId));");
    const stop = b.indexOf("if (refusal) return { ok: false, error: refusal };");
    expect(view).toBeGreaterThan(0);
    expect(rule).toBeGreaterThan(view);
    expect(stop).toBeGreaterThan(rule);
    // Отказ — до служебного клиента и до любой записи.
    for (const call of ["createAdminClient(", "insertOdometerPointWithId(", "fuelCompanyOrgIds("]) {
      expect(b.indexOf(call), call).toBeGreaterThan(stop);
    }
    const rules = read("src/lib/fuel-audit/month-actions.ts");
    const fn = body(rules, "odometerGate", "export function ");
    expect(fn).toContain("view.input.vehicles.some((v) => v.id === vehicleId)");
    // Чужая машина отсеивается ДО записи «открыт снова»: not_found стоит раньше sync_reopen.
    expect(fn.indexOf('return "not_found"')).toBeLessThan(fn.lastIndexOf("return gate;"));
  });

  it("addMonthOdometer: машина — компании вызывающего, точка — в организацию машины, след — в audit_log", () => {
    const b = body(src, "addMonthOdometer");
    const company = b.indexOf("fuelCompanyOrgIds(orgId)");
    expect(b).toContain("const orgId = fuelOrgId(session);");
    const audit = b.indexOf("await recordAuditEvent({");
    expect(audit).toBeGreaterThan(b.indexOf("insertOdometerPointWithId("));
    // Журнал — в локации, где человек действует (RLS audit_log), а не в организации машины.
    expect(b.slice(audit, audit + 400)).toContain("organizationId: session.organization.id, actorId: session.userId");
    const vehicle = b.indexOf('.in("organization_id", companyIds)');
    const insert = b.indexOf("insertOdometerPointWithId(");
    expect(company).toBeGreaterThan(0);
    expect(vehicle).toBeGreaterThan(company);
    expect(insert).toBeGreaterThan(vehicle);
    expect(b).toContain("orgId: vehicle.organization_id");
    expect(b).toContain("recordedBy: session.userId");
    expect(b).toContain('source: "manual"');
    expect(b).toContain('"odoNotGrowing"');
    // Момент — сейчас: задним числом показание не ставится (§ 3.5, шаг 3).
    expect(b).not.toContain("recordedAt");
    expect(b.indexOf("await recomputeFindings(")).toBeGreaterThan(insert);
  });

  it("voidMonthOdometer: показание — компании вызывающего, машина — этого месяца, отказ — до записи", () => {
    const b = body(src, "voidMonthOdometer");
    expect(b).toMatch(/^export async function voidMonthOdometer\(month: string, entryId: string, reason: string\)/);
    // Причина обязательна — до любого чтения.
    expect(b.indexOf('"fuelVoidReasonRequired"')).toBeLessThan(b.indexOf("await loadView("));
    const company = b.indexOf("fuelCompanyOrgIds(orgId)");
    const read = b.indexOf('.eq("id", entryId).in("organization_id", companyIds).maybeSingle()');
    const rule = b.indexOf("const refusal = await passGate(session, month, odometerGate(view, entry.vehicle_id as string));");
    const stop = b.indexOf("if (refusal) return { ok: false, error: refusal };");
    const write = b.indexOf(".update({");
    expect(company).toBeGreaterThan(0);
    expect(read).toBeGreaterThan(company);
    expect(rule).toBeGreaterThan(read);
    expect(stop).toBeGreaterThan(rule);
    expect(write).toBeGreaterThan(stop);
    // Только то, что внёс человек: телематика и акт — отказ с объяснением, до записи.
    for (const code of ['"odoAlreadyVoided"', '"odoActFixOnAct"', "canVoidSource(", '"odoNotVoidable"']) {
      const at = b.indexOf(code);
      expect(at, code).toBeGreaterThan(stop);
      expect(at, code).toBeLessThan(write);
    }
    // Служебному ключу страж 157/221 разрешает всё — границы держит сам запрос.
    const update = b.slice(write, b.indexOf("recordAuditEvent("));
    expect(update).toContain("voided_by: session.userId");
    expect(update).toContain('.eq("id", entryId).in("organization_id", companyIds).is("voided_at", null).select("id")');
    expect(update).toContain("if (!data?.length) return { ok: false, error: \"odoAlreadyVoided\" };");
    const audit = b.indexOf("await recordAuditEvent({");
    expect(b.slice(audit, audit + 400)).toContain("organizationId: session.organization.id, actorId: session.userId");
    expect(b.indexOf("await recomputeFindings(")).toBeGreaterThan(audit);
  });

  it("коды ошибок — через ActionError и словарь, сырой текст базы — в лог", () => {
    expect(src).not.toContain("new Error(");
    expect(src).not.toMatch(/error:\s*\w+\.message/);
    expect(src).toContain("console.error");
  });

  it("даты — в поясе фирмы, не UTC", () => {
    expect(src).not.toContain("toISOString().slice(0, 10)");
    expect(src).toContain("todayIn(");
  });
});

describe("fuel-audit: три решения у находки", () => {
  const b = body(audit, "setFindingStatus");

  it("старые значения больше не пишутся", () => {
    expect(audit).not.toMatch(/const STATUSES/);
    expect(b).toContain("isVerdict(status)");
    expect(b).toContain('"findingVerdictNotAllowed"');
    expect(b).not.toContain('"explained"');
    expect(b).not.toContain('"checked"');
  });

  it("комментарий и «не та машина» решает общее правило по severity и виду находки из БАЗЫ", () => {
    expect(b).toMatch(/select\("[^"]*severity[^"]*subject_kind/);
    expect(b).toContain("verdictRefusal(");
    expect(b).toContain("severity: before.severity");
    // Правило — тоже из строки базы: по нему заметная находка требует объяснения (13.11.2026).
    expect(b).toMatch(/select\("[^"]*\brule\b/);
    expect(b).toContain("rule: before.rule");
    expect(b).toContain("subjectKind: before.subject_kind");
    // Проверка — до записи статуса.
    expect(b.indexOf("verdictRefusal(")).toBeLessThan(b.indexOf(".update("));
  });

  it("возврат решения в закрытом месяце пишет reopened от имени человека — после записи статуса", () => {
    const update = b.indexOf(".update(");
    const reopen = b.indexOf("reopenAfterVerdictReturn(");
    expect(reopen).toBeGreaterThan(update);
    expect(b).toContain("if (isVerdictReturn(before.status");
    const helper = body(audit, "reopenAfterVerdictReturn", "async function ");
    expect(helper).toContain("findingMonth(");
    expect(helper).toContain("isMonthClosedNow(");
    expect(helper).toContain('kind: "reopened"');
    expect(helper).toContain('reasonCode: "verdict_returned"');
    expect(helper.indexOf("isMonthClosedNow(")).toBeLessThan(helper.indexOf("writeMonthEvents("));
  });

  it("запись статуса — поверх прочитанного: сменили между чтением и записью — отказ без журнала", () => {
    const update = b.indexOf(".update(");
    const cas = b.indexOf('.eq("status", before.status as string)');
    expect(cas).toBeGreaterThan(update);
    const zero = b.indexOf("if (!data?.length) {");
    expect(zero).toBeGreaterThan(cas);
    // Причина нуля строк различается перечитыванием: другой статус — «изменили», иначе «не найдена».
    const after = b.slice(zero, b.indexOf("recordAuditEvent(", zero));
    expect(after).toMatch(/\.select\("id, status"\)\.eq\("id", id\)\.eq\("organization_id", orgId\)\.maybeSingle\(\)/);
    expect(after).toContain('if (now && now.status !== before.status) return { ok: false, error: "findingChangedMeanwhile" };');
    expect(after).toContain('return { ok: false, error: "notFound" };');
    // Отказ стоит раньше обоих журналов — audit_log и журнала месяца.
    expect(b.indexOf("recordAuditEvent(")).toBeGreaterThan(zero);
    expect(b.indexOf("reopenAfterVerdictReturn(")).toBeGreaterThan(zero);
  });

  it("месяц открывает возврат только той находки, что входит в счётчик", () => {
    expect(b).toMatch(/select\("[^"]*resolved_gone/);
    expect(b).toContain("verdictReturnReopens({ severity: before.severity as string, resolvedGone: before.resolved_gone === true })");
    const at = b.indexOf("verdictReturnReopens(");
    expect(at).toBeLessThan(b.indexOf("await reopenAfterVerdictReturn("));
    expect(at).toBeGreaterThan(b.indexOf("isVerdictReturn(before.status"));
  });

  it("подпись под решением — из сессии", () => {
    expect(b).toContain("status_by: session.userId");
    expect(b).toContain('.select("id")');
  });

  it("действия шагов 2 и 4 дожидаются пересчёта затронутой половины", () => {
    // «Указать машину», отмена привязки и привязка с карточки заправки пишут через одну
    // сердцевину — она ждёт пересчёт, а не запускает его вдогонку (§ 3.8).
    const core = read("src/lib/fuel-audit/override-server.ts");
    expect(core).toMatch(/await recomputeFindingsQuietly\(orgId, tz, "fuel-transactions: override"/);
    const quiet = read("src/lib/fuel-audit/findings-server.ts");
    const fn = quiet.slice(quiet.indexOf("export async function recomputeFindingsQuietly("));
    expect(fn).toContain("await recomputeFindings(");
    for (const name of ["assignFindingVehicle", "undoFindingAssignment"]) {
      expect(body(audit, name), name).toContain("await writeVehicleOverride(");
    }
    expect(body(read("src/lib/actions/fuel-transactions.ts"), "overrideVehicle")).toContain("await writeVehicleOverride(");
  });
});

describe("fuel-audit: перепривязка заправки из находки", () => {
  const b = body(audit, "reassignFindingVehicle");

  it("право записи — до первого обращения к базе", () => {
    const at = b.indexOf("await requireFuelEdit()");
    expect(at).toBeGreaterThan(0);
    for (const call of ["readFinding(", "readFindingRows(", "bindingRefusal(", "companyFleetOn(", "writeVehicleOverride("]) {
      expect(b.indexOf(call), call).toBeGreaterThan(at);
    }
  });

  it("только находка по одной заправке; строку сервер берёт из находки, а не от клиента", () => {
    expect(b).toMatch(/^export async function reassignFindingVehicle\(\s*findingId: string,\s*vehicleId: string,\s*note: string,\s*\)/);
    expect(b).toContain('finding.subject_kind !== "transaction" || !finding.transaction_id');
    expect(b).toContain("row = (await readFindingRows(session, finding))[0];");
    // Слова человека — в заметку привязки; без них — служебный ключ.
    expect(b).toContain("[row.id], vehicleId, cleanNote || AUDIT_ASSIGNED_NOTE");
  });

  it("закрытый месяц не правят: ворота — до проверки парка и до записи", () => {
    const rule = b.indexOf("const gate = await bindingRefusal(session, [row.occurred_local]);");
    const stop = b.indexOf("if (gate) return { ok: false, error: gate };");
    expect(rule).toBeGreaterThan(b.indexOf("await requireFuelEdit()"));
    expect(stop).toBeGreaterThan(rule);
    expect(b.indexOf("companyFleetOn(")).toBeGreaterThan(stop);
    expect(b.indexOf("writeVehicleOverride(")).toBeGreaterThan(b.indexOf("fleet.some((v) => v.id === vehicleId)"));
  });

  it("«Указать машину» и «Отменить» закрытый месяц тоже не правят: те же ворота, до записи", () => {
    for (const [name, call] of [
      ["assignFindingVehicle", "const gate = await bindingRefusal(session, rows.filter((r) => chosen.includes(r.id)).map((r) => r.occurred_local));"],
      ["undoFindingAssignment", "const gate = await bindingRefusal(session, days);"],
    ] as const) {
      const fn = body(audit, name);
      const rule = fn.indexOf(call);
      const stop = fn.indexOf("if (gate) return { ok: false, error: gate };");
      expect(rule, name).toBeGreaterThan(fn.indexOf("await requireFuelEdit()"));
      expect(stop, name).toBeGreaterThan(rule);
      expect(fn.indexOf("writeVehicleOverride("), name).toBeGreaterThan(stop);
    }
  });

  it("ворота привязки — общие: месяц каждой заправки, закрытый и «до начала аудита» — отказ", () => {
    expect(body(audit, "bindingRefusal", "async function ")).toContain("return fillsRefusal(session, occurredLocal, bindingGate);");
    const fn = body(gates, "fillsRefusal");
    expect(fn).toContain("occurredLocal.map((at) => at.slice(0, 7))");
    expect(fn).toContain("const refusal = await passGate(session, month, gate(view));");
    expect(fn).toContain("if (refusal) return refusal;");
    const rules = read("src/lib/fuel-audit/month-actions.ts");
    const gate = body(rules, "bindingGate", "export function ");
    expect(gate).toContain('return view.status === "before_start" ? "not_closable" : monthGate(view);');
    // Наружу из файла действий ворота не торчат: это не server action.
    expect(audit).not.toMatch(/export (async )?function bindingRefusal/);
  });
});

describe("fuel-transactions: карточка заправки закрытый месяц не правит", () => {
  const tx = read("src/lib/actions/fuel-transactions.ts");

  it("overrideVehicle: ворота месяца заправки — после гарда и до записи; снятие привязки — тоже", () => {
    const b = body(tx, "overrideVehicle");
    const guardAt = b.indexOf("await requireFuelEdit()");
    const rule = b.indexOf("const gate = await fillsRefusal(session, [txDay.occurred_local], fillGate);");
    const stop = b.indexOf("if (gate) return { ok: false, error: gate };");
    expect(guardAt).toBeGreaterThan(0);
    expect(rule).toBeGreaterThan(guardAt);
    expect(stop).toBeGreaterThan(rule);
    // Ворота стоят ДО ветки «машина задана»: снять привязку в закрытом месяце тоже нельзя.
    expect(b.indexOf("if (vehicleId) {")).toBeGreaterThan(stop);
    expect(b.indexOf("writeVehicleOverride(")).toBeGreaterThan(stop);
    // День заправки — из базы, под головой компании, а не от клиента.
    expect(b).toContain('.eq("id", txId).eq("organization_id", orgId).maybeSingle()');
    // Аннулированной заправке отказ — ДО ворот: ворота у месяца с хвостами пишут «открыт снова».
    const voidedStop = b.indexOf('if (txDay.voided_at) return { ok: false, error: "fuelAlreadyVoided" };');
    expect(voidedStop).toBeGreaterThan(guardAt);
    expect(voidedStop).toBeLessThan(rule);
  });

  it("voidTransaction: ворота месяца заправки — до записи аннулирования", () => {
    const b = body(tx, "voidTransaction");
    const rule = b.indexOf("const gate = await fillsRefusal(session, [before.occurred_local], fillGate);");
    const stop = b.indexOf("if (gate) return { ok: false, error: gate };");
    expect(rule).toBeGreaterThan(b.indexOf("await requireFuelEdit()"));
    expect(stop).toBeGreaterThan(rule);
    expect(b.indexOf(".update({ voided_at:")).toBeGreaterThan(stop);
  });

  it("правило карточки — своё: месяц до начала аудита открыт, закрытый — нет", () => {
    const rules = read("src/lib/fuel-audit/month-actions.ts");
    expect(body(rules, "fillGate", "export function ")).toContain('return view.status === "before_start" ? "ok" : monthGate(view);');
    expect(dict).toContain('"fuelMonthOpenFirst",');
  });
});

describe("fuel-prices: ручной итог счёта закрытый месяц не правит", () => {
  const prices = read("src/lib/actions/fuel-prices.ts");
  const GATE = "const gate = await invoiceRefusal(session, input.periodFrom, input.periodTo);";
  const STOP = "if (gate) return { ok: false, error: gate };";

  it("saveInvoice: ворота месяцев периода — после гарда и отказа «итог из документа», до записи", () => {
    const b = body(prices, "saveInvoice");
    const rule = b.indexOf(GATE);
    const stop = b.indexOf(STOP);
    expect(rule).toBeGreaterThan(b.indexOf("await requireFuelEdit()"));
    // Отказ без записи не должен оставлять в журнале системное «открыт снова».
    expect(rule).toBeGreaterThan(b.indexOf('return { ok: false, error: "fuelInvoiceSaveIsDoc" };'));
    expect(stop).toBeGreaterThan(rule);
    expect(b.indexOf('.from("fuel_invoices").upsert(')).toBeGreaterThan(stop);
  });

  it("clearInvoice: ворота — после «убирать нечего» и «итог из документа», до удаления", () => {
    const b = body(prices, "clearInvoice");
    const rule = b.indexOf(GATE);
    const stop = b.indexOf(STOP);
    expect(rule).toBeGreaterThan(b.indexOf("await requireFuelEdit()"));
    expect(rule).toBeGreaterThan(b.indexOf("if (!old) return { ok: true };"));
    expect(rule).toBeGreaterThan(b.indexOf('return { ok: false, error: "fuelInvoiceClearIsDoc" };'));
    expect(stop).toBeGreaterThan(rule);
    expect(b.indexOf('.from("fuel_invoices").delete()')).toBeGreaterThan(stop);
  });

  it("ворота смотрят месяц ТОГО ЖЕ периода, что пишется: ровно половина, иначе отказ", () => {
    const fn = body(prices, "invoiceRefusal", "async function ");
    // Месяц выводится на сервере из периода записи; отдельного «месяца» от клиента нет.
    expect(fn).toContain("const month = invoiceHalfMonth(periodFrom, periodTo);");
    expect(fn).toContain('if (!month) return "fuelPriceBadPeriod";');
    expect(fn).toContain("return fillsRefusal(session, [`${month}-01`], fillGate);");
    expect(prices).not.toMatch(/export (async )?function invoiceRefusal/);
    // Запись и удаление идут по тем же input.periodFrom / input.periodTo, что прошли ворота.
    const save = body(prices, "saveInvoice");
    expect(save).toContain("period_from: input.periodFrom, period_to: input.periodTo,");
    expect(save).toContain('{ onConflict: "organization_id,provider,period_from,period_to" }');
    const clear = body(prices, "clearInvoice");
    expect(clear.slice(clear.indexOf('.from("fuel_invoices").delete()')))
      .toContain('.eq("period_from", input.periodFrom).eq("period_to", input.periodTo)');
    // Строка итога ищется по периоду, а не по id: «id с другим периодом» здесь невозможен.
    expect(save).not.toContain('.eq("id"');
    expect(clear).not.toContain('.eq("id"');
  });

  it("ворота — до записи и до побочного «открыт снова»; отказ ничего не пишет", () => {
    for (const name of ["saveInvoice", "clearInvoice"]) {
      const b = body(prices, name);
      const stop = b.indexOf(STOP);
      expect(stop, name).toBeGreaterThan(0);
      for (const write of ["auditMoney(", "reopenAfterInvoiceEdit(", "revalidatePath(", ".upsert(", ".delete()"]) {
        const at = b.indexOf(write);
        if (at !== -1) expect(at, `${name}: ${write}`).toBeGreaterThan(stop);
      }
    }
  });

  it("resendMonthSummaryMail: гард первым, демо — до любого чтения, без revalidatePath, след после отправки", () => {
    const b = body(src, "resendMonthSummaryMail");
    expect(b.indexOf("await requireFuelEdit()")).toBeGreaterThan(0);
    const demo = b.indexOf("assertNotDemo(session)");
    expect(demo).toBeGreaterThan(b.indexOf("await requireFuelEdit()"));
    // Служебное действие: только провайдер, отказ до любого чтения (решение владельца 12.11).
    const provider = b.indexOf('if (!session.isPlatformAdmin) return { ok: false, error: "forbidden" }');
    expect(provider).toBeGreaterThan(demo);
    for (const call of DB_CALLS) {
      const first = b.indexOf(call);
      if (first !== -1) expect(first, call).toBeGreaterThan(provider);
    }
    // Месяц не менялся: кеш не сбрасываем, журнал месяца не пишем.
    expect(b).not.toContain("revalidatePath");
    expect(b).not.toContain("writeMonthEvents(");
    // Есть ли итог — тем же правилом, что у экрана и «Скачать PDF».
    expect(b).toContain('summarySectionKind(view.status, state) !== "block" || state.state !== "snapshot"');
    expect(b).toContain('error: "fuelSumPdfNone"');
    // Подписывает закрывший, вид письма — по событиям до его закрытия, отчёт обязателен.
    expect(b).toContain("signer: { actorId: event.actor_id ?? null }");
    expect(b).toContain("eventsBefore: eventsBeforeClosing(view.input.events, event)");
    expect(b).toContain("fullReportRequired: true");
    // Отправка раньше следа: строка audit_log несёт исход; её сбой ответ не меняет.
    const send = b.indexOf("resendSummary(");
    const audit = b.indexOf("recordAuditEvent(");
    expect(send).toBeGreaterThan(0);
    expect(audit).toBeGreaterThan(send);
    expect(b).toContain("organizationId: session.organization.id");
    expect(b).not.toMatch(/entityId\s*:/);
    expect(b).toContain('trackAction(session, "resendFuelMonthSummaryMail"');
    const wrapper = body(src, "resendSummary", "async function ");
    expect(wrapper).toContain("RESEND_WAIT_MS");
    expect(wrapper).toContain("keepMailAlive(sending, after)");
  });
});
