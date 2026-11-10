// src/lib/demo/year/people-worktime.ts — «Рабочее время» (232/233) за четыре полных месяца и текущий.
//
// Основной сид пишет только прошлый месяц и только десяти водителям. Здесь — июль…сентябрь, прошлый
// месяц тем, кого основной сид не покрыл, и текущий месяц до вчера; ставки всем, брутто — почасовым; месяцы
// июль–сентябрь выгружены в бюро расчёта зарплаты. Состояния, которые умеет показать таблица месяца:
//   * в порядке (зелёная точка);
//   * нет брутто у почасового (жёлтая: «ставка в порядке, часы неизвестны») — идущий месяц и один
//     пропущенный в сентябре (F-02);
//   * ниже минимальной оплаты ОДИН раз — F-13 в августе (брутто меньше минимума по часам);
//   * шаблон «Заполнить будни» не подтверждён — F-12 в идущем месяце (+ F-09 в прошлом, из основного сида);
//   * нет записей — механик офиса в сентябре; стажёр без оклада — жёлтая «нет ставки».
//
// Как пишется. Служебным ключом напрямую, как основной сид (RLS и функции worktime_* ему не мешают):
// каждый день сопровождается событием журнала `day_set`, а брутто, оплата, выгрузка и ставки — своими
// событиями, поэтому вкладка «Журнал» не пуста. Журнал и ставки только дописываются, поэтому пишутся
// с детерминированным id и `ignoreDuplicates`; дни — перезаписью своих id.
//
// Часы — чистые минуты дня (в таблице хранятся они, а не «с — по»): 7 ч 00 … 8 ч 15 — смена 8–9 ч
// с паузой 30–45 мин. Среднее держим ниже 8 ч, иначе сработает проверка § 3 ArbZG (M-AVG6).
// Выходные и праздники земли — без часов; дни отпуска и болезни — без часов (их табель выводит сам).
import { addDaysIso, addMonthsClamped } from "@/lib/marktzugang/dates";
import { holidaysBetween } from "@/lib/scheduling/holidays";
import { readAll } from "@/lib/supabase/paged";
import { must } from "./context";
import { bump, monthStartOf, upsertRows, weekdaysBetween, type PEmp, type PeopleEnv, type Row } from "./people-env";

type PayKind = "hourly" | "monthly";
interface TermPlan {
  code: string;
  kind: PayKind;
  cents: number;
  /** «year» — с начала года; «start» — с первого дня работы; «sep» — со сентября (повышение). */
  from: "year" | "start" | "sep";
}

/** F-01, F-02, F-03 — ставки в основном сиде (оклад, почасовая, почасовая с исправленной опечаткой). */
const TERMS: TermPlan[] = [
  { code: "F-04", kind: "monthly", cents: 275000, from: "year" },
  { code: "F-05", kind: "monthly", cents: 275000, from: "year" },
  { code: "F-06", kind: "monthly", cents: 270000, from: "year" },
  { code: "F-06", kind: "monthly", cents: 280000, from: "sep" },
  { code: "F-07", kind: "monthly", cents: 285000, from: "year" },
  { code: "F-08", kind: "monthly", cents: 275000, from: "year" },
  { code: "F-09", kind: "monthly", cents: 270000, from: "year" },
  { code: "F-10", kind: "monthly", cents: 290000, from: "year" },
  { code: "F-11", kind: "monthly", cents: 265000, from: "year" },
  { code: "F-12", kind: "monthly", cents: 265000, from: "year" },
  { code: "F-13", kind: "hourly", cents: 1420, from: "start" },
  { code: "F-14", kind: "monthly", cents: 260000, from: "start" },
  { code: "F-15", kind: "monthly", cents: 260000, from: "start" },
  { code: "leaver-a", kind: "monthly", cents: 270000, from: "start" },
  { code: "leaver-b", kind: "hourly", cents: 1400, from: "start" },
  { code: "B-01", kind: "monthly", cents: 305000, from: "year" },
  { code: "B-02", kind: "hourly", cents: 1850, from: "year" },
];
/** Основной сид уже завёл им ставки и (у F-02) брутто прошлого месяца. */
const BASE_TERMS = new Set(["F-01", "F-02", "F-03"]);
/** Брутто есть только у почасовых; у остальных оплату решает оклад. */
const HOURLY_GROSS = new Set(["F-02", "F-03", "F-13", "leaver-b", "B-02"]);
/** Не ведут учёт: оклад выше порога MiLoDokV (у Kravets — в основном сиде). */
const NOT_TRACKED = new Set(["GF-01", "B-03"]);

const MINUTES = [420, 450, 465, 480, 480, 480, 495]; // среднее 467 мин ≈ 7 ч 47 мин

export async function seedWorktime(env: PeopleEnv, statuses: Record<string, number>): Promise<void> {
  const { ctx, admin, orgId } = env;
  const cur = monthStartOf(ctx.today);
  const months = [-4, -3, -2, -1, 0].map((k) => addMonthsClamped(cur, k));
  const lastClosed = months[3];
  const holidays = holidaysBetween(Number(months[0].slice(0, 4)), Number(cur.slice(0, 4)), "BE");
  const refOf = (e: PEmp): string => (e.id === ctx.id("leaver-a") ? "leaver-a" : e.id === ctx.id("leaver-b") ? "leaver-b" : (e.employee_code ?? ""));
  const empOf = (ref: string): PEmp => {
    if (ref.startsWith("leaver-")) return env.emps.find((x) => x.id === ctx.id(ref)) as PEmp;
    return env.byCode(ref);
  };
  const tracked = env.emps.filter((e) => !NOT_TRACKED.has(e.employee_code ?? ""));
  const startOf = (e: PEmp) => e.internship_started_on ?? e.employed_since ?? "0000-01-01";
  const rangeOf = (e: PEmp) => ({ start: startOf(e), end: e.employed_until ?? "9999-12-31" });

  // ── Что уже лежит: наши дни — стираем, чужие (основной сид) — обходим ──
  const existing = await readAll<{ id: string; employee_id: string; work_date: string }>((from, to) =>
    admin.from("worktime_days").select("id, employee_id, work_date").eq("organization_id", orgId).order("work_date").order("id").range(from, to),
  );
  if (existing.error) throw new Error(`demo year people worktime read: ${existing.error.message}`);
  const dayId = (emp: string, date: string) => ctx.id(`wd:${emp}:${date}`);
  const baseMonths = new Set<string>(); // «сотрудник|месяц», где основной сид уже ставил часы
  const mineOld: string[] = [];
  for (const d of existing.data) {
    if (d.id === dayId(d.employee_id, d.work_date)) mineOld.push(d.id);
    else baseMonths.add(`${d.employee_id}|${monthStartOf(d.work_date)}`);
  }
  for (let i = 0; i < mineOld.length; i += 200) {
    await must(admin.from("worktime_days").delete().in("id", mineOld.slice(i, i + 200)).select("id"), "worktime days clear");
  }

  // ── Отсутствия: одобренные отпуска любых видов и больничные ──
  const [leaves, sicks] = await Promise.all([
    readAll<{ employee_id: string; leave_type: string; starts_on: string; ends_on: string }>((from, to) =>
      admin.from("leaves").select("employee_id, leave_type, starts_on, ends_on").eq("organization_id", orgId).eq("status", "approved").order("starts_on").order("id").range(from, to),
    ),
    readAll<{ employee_id: string; starts_on: string; ends_on: string | null }>((from, to) =>
      admin.from("sick_leaves").select("employee_id, starts_on, ends_on").eq("organization_id", orgId).order("starts_on").order("id").range(from, to),
    ),
  ]);
  if (leaves.error || sicks.error) throw new Error(`demo year people worktime absences: ${leaves.error?.message ?? sicks.error?.message}`);
  const absence = new Map<string, Map<string, string>>(); // сотрудник → дата → вид
  const mark = (emp: string, from: string, to: string, kind: string) => {
    const m = absence.get(emp) ?? new Map<string, string>();
    const stop = to < ctx.today ? to : ctx.today;
    for (let d = from < months[0] ? months[0] : from; d <= stop; d = addDaysIso(d, 1)) m.set(d, kind);
    absence.set(emp, m);
  };
  for (const l of leaves.data) mark(l.employee_id, l.starts_on, l.ends_on, l.leave_type);
  for (const s of sicks.data) mark(s.employee_id, s.starts_on, s.ends_on ?? ctx.today, "sick");

  // ── Дни ──
  interface Day {
    emp: PEmp;
    date: string;
    minutes: number;
    source: "manual" | "template";
    confirmed: boolean;
  }
  const days: Day[] = [];
  const mDays = new Map<string, Day[]>(); // «сотрудник|месяц» → дни
  const gaps = new Set(["B-02|" + months[2]]); // механик офиса не вёл часы в сентябре: «нет записей»
  const templateMonths = new Set(["F-12|" + cur]); // шаблон в идущем месяце не подтверждён
  for (const e of tracked) {
    const code = refOf(e);
    const { start, end } = rangeOf(e);
    for (const month of months) {
      if (baseMonths.has(`${e.id}|${month}`) || gaps.has(`${code}|${month}`)) continue;
      const template = templateMonths.has(`${code}|${month}`);
      const rnd = ctx.rand(`wt:${code}:${month}`);
      const to = month === cur ? addDaysIso(ctx.today, -1) : addDaysIso(addMonthsClamped(month, 1), -1);
      for (const date of weekdaysBetween(month, to)) {
        if (date < start || date > end || holidays.has(date)) continue;
        if (absence.get(e.id)?.has(date)) continue;
        const day: Day = {
          emp: e,
          date,
          minutes: template ? 480 : MINUTES[Math.floor(rnd() * MINUTES.length)],
          source: template ? "template" : "manual",
          confirmed: !template,
        };
        days.push(day);
        const key = `${e.id}|${month}`;
        mDays.set(key, [...(mDays.get(key) ?? []), day]);
      }
    }
  }
  await upsertRows(
    env,
    "worktime_days",
    days.map((d) => ({
      id: dayId(d.emp.id, d.date),
      organization_id: orgId,
      employee_id: d.emp.id,
      work_date: d.date,
      code: null,
      absent_minutes: null,
      minutes: d.minutes,
      source: d.source,
      confirmed: d.confirmed,
      updated_by: env.dispatcher,
      updated_at: env.at(addDaysIso(d.date, 1), "07:15"),
    })),
  );
  const dayEvents: Row[] = days.map((d) => ({
    id: ctx.id(`wev:day:${d.emp.id}:${d.date}`),
    organization_id: orgId,
    kind: "day_set",
    batch_id: ctx.id(`wbatch:${d.emp.id}:${d.date}`),
    employee_id: d.emp.id,
    work_date: d.date,
    month: monthStartOf(d.date),
    before: null,
    after: { date: d.date, minutes: d.minutes, code: null, absent_minutes: null, source: d.source, confirmed: d.confirmed },
    source: d.source,
    reason: null,
    actor: env.dispatcher,
    actor_name: env.dispatcherName,
    created_at: env.at(addDaysIso(d.date, 1), "07:15"),
  }));
  await upsertRows(env, "worktime_events", dayEvents, { ignoreDuplicates: true });

  // ── Ставки ──
  const year = ctx.today.slice(0, 4);
  const sepMonth = months[2];
  const termRows: Row[] = [];
  const termEvents: Row[] = [];
  const termOf = new Map<string, { kind: PayKind; cents: number; validFrom: string }[]>();
  for (const [i, t] of TERMS.entries()) {
    const e = empOf(t.code);
    const validFrom = t.from === "year" ? (startOf(e) > `${year}-01-01` ? startOf(e) : `${year}-01-01`) : t.from === "sep" ? sepMonth : startOf(e);
    const id = ctx.id(`term:${t.code}:${validFrom}`);
    const createdAt = env.at(addDaysIso(validFrom, t.from === "sep" ? 2 : 0), "09:30");
    termRows.push({
      id,
      organization_id: orgId,
      employee_id: e.id,
      valid_from: validFrom,
      kind: t.kind,
      amount_cents: t.cents,
      created_by: env.owner,
      created_at: createdAt,
      voided_at: null,
      voided_by: null,
      void_reason: null,
    });
    termEvents.push({
      id: ctx.id(`wev:term:${i}:${t.code}`),
      organization_id: orgId,
      kind: "pay_terms_added",
      batch_id: ctx.id(`wbatch:term:${t.code}:${validFrom}`),
      employee_id: e.id,
      work_date: null,
      month: monthStartOf(createdAt.slice(0, 10)),
      before: null,
      after: { id, valid_from: validFrom, kind: t.kind, amount_cents: t.cents },
      source: null,
      reason: null,
      actor: env.owner,
      actor_name: env.ownerName,
      created_at: createdAt,
    });
    termOf.set(t.code, [...(termOf.get(t.code) ?? []), { kind: t.kind, cents: t.cents, validFrom }]);
  }
  // Ставки только дописываются (employee_pay_terms_append_only): повтор не переписывает.
  await upsertRows(env, "employee_pay_terms", termRows, { ignoreDuplicates: true });
  await upsertRows(env, "worktime_events", termEvents, { ignoreDuplicates: true });

  // ── Брутто почасовых ──
  const MIN_WAGE = 1390; // MiLoV5, с 1.1.2026 (таблица minimum_wage_rates)
  const paidAbsenceDays = (e: PEmp, month: string): number => {
    const { start, end } = rangeOf(e);
    const last = addDaysIso(addMonthsClamped(month, 1), -1);
    let n = 0;
    for (const date of weekdaysBetween(month, last)) {
      if (date < start || date > end || date >= ctx.today) continue;
      const kind = absence.get(e.id)?.get(date);
      if (holidays.has(date) || kind === "vacation" || kind === "sick") n++;
    }
    return n;
  };
  const grossRows: Row[] = [];
  const grossEvents: Row[] = [];
  for (const code of HOURLY_GROSS) {
    const e = empOf(code);
    const term = (termOf.get(code) ?? [])[0];
    const rate = term?.cents ?? 1500; // F-02, F-03: ставка 15,00 € из основного сида
    for (const month of months.slice(0, 4)) {
      const rows = mDays.get(`${e.id}|${month}`);
      if (!rows?.length) continue;
      if (baseMonths.has(`${e.id}|${month}`)) continue;
      if (code === "F-02" && month === months[2]) continue; // брутто за сентябрь не внесли: жёлтая строка
      const worked = rows.reduce((s, d) => s + d.minutes, 0);
      const minutes = worked + 480 * paidAbsenceDays(e, month);
      let gross = Math.round((minutes / 60) * rate);
      // Один раз ниже минимума: в августе вписали сумму без доплаты за часть часов.
      if (code === "F-13" && month === months[1]) gross = Math.round(Math.ceil((minutes * MIN_WAGE) / 60) * 0.89);
      grossRows.push({
        id: ctx.id(`wem:${code}:${month}`),
        organization_id: orgId,
        employee_id: e.id,
        month,
        gross_cents: gross,
        paid_on: null,
        note: null,
        added_manually: false,
        updated_at: env.at(addDaysIso(addMonthsClamped(month, 1), 3), "14:00"),
      });
      grossEvents.push({
        id: ctx.id(`wev:gross:${code}:${month}`),
        organization_id: orgId,
        kind: "employee_month_set",
        batch_id: ctx.id(`wbatch:gross:${code}:${month}`),
        employee_id: e.id,
        work_date: null,
        month,
        before: null,
        after: { gross_cents: gross, paid_on: null, note: null, added_manually: false },
        source: null,
        reason: null,
        actor: env.owner,
        actor_name: env.ownerName,
        created_at: env.at(addDaysIso(addMonthsClamped(month, 1), 3), "14:00"),
      });
    }
  }
  // Брутто — не журнал, его можно переписать: стираем всё наше (по детерминированным id) и пишем заново.
  const grossUniverse = tracked.flatMap((e) => months.slice(0, 4).map((m) => ctx.id(`wem:${refOf(e)}:${m}`)));
  for (let i = 0; i < grossUniverse.length; i += 200) {
    await must(admin.from("worktime_employee_months").delete().in("id", grossUniverse.slice(i, i + 200)).select("id"), "worktime gross clear");
  }
  await upsertRows(env, "worktime_employee_months", grossRows, { onConflict: "employee_id,month" });
  await upsertRows(env, "worktime_events", grossEvents, { ignoreDuplicates: true });

  // ── Месяцы: дата выплаты (июль–сентябрь) и выгрузка в бюро (август, сентябрь) ──
  // Выгрузка датируется МОМЕНТОМ ЗАПИСИ, а не прошлым: экран «Nach dem Export geändert» сравнивает её с
  // созданием любой ставки (в т.ч. основного сида, её события пишутся «сейчас») и с датой ставки
  // минимальной оплаты. Выгрузка в прошлом подняла бы жёлтую плашку на всех месяцах.
  const monthRows: Row[] = [];
  const monthEvents: Row[] = [];
  const exportedNow = new Date().toISOString();
  for (const [mi, month] of months.slice(0, 3).entries()) {
    const next = addMonthsClamped(month, 1);
    const paidOn = addDaysIso(next, 14);
    const exported = mi >= 1;
    const snapshot: Record<string, { worked: number; absence: number | null; paid: number | null }> = {};
    for (const e of tracked) {
      const { start, end } = rangeOf(e);
      if (start > addDaysIso(next, -1) || end < month) continue;
      const worked = (mDays.get(`${e.id}|${month}`) ?? []).reduce((s, d) => s + d.minutes, 0);
      const n = paidAbsenceDays(e, month);
      const abs = e.weekly_hours == null ? (n > 0 ? null : 0) : Math.round(((e.weekly_hours as number) * 60) / 5) * n;
      snapshot[e.id] = { worked, absence: abs, paid: abs === null ? null : worked + abs };
    }
    monthRows.push({
      id: ctx.id(`wm:${month}`),
      organization_id: orgId,
      month,
      paid_on: paidOn,
      exported_at: exported ? exportedNow : null,
      exported_by: exported ? env.owner : null,
      updated_at: exported ? exportedNow : env.at(addDaysIso(next, 2), "10:00"),
    });
    monthEvents.push({
      id: ctx.id(`wev:month:${month}`),
      organization_id: orgId,
      kind: "month_set",
      batch_id: ctx.id(`wbatch:month:${month}`),
      employee_id: null,
      work_date: null,
      month,
      before: null,
      after: { paid_on: paidOn },
      source: null,
      reason: null,
      actor: env.owner,
      actor_name: env.ownerName,
      created_at: env.at(addDaysIso(next, 2), "10:00"),
    });
    if (exported) {
      monthEvents.push({
        id: ctx.id(`wev:export:${month}`),
        organization_id: orgId,
        kind: "month_exported",
        batch_id: ctx.id(`wbatch:export:${month}`),
        employee_id: null,
        work_date: null,
        month,
        before: null,
        after: snapshot,
        source: null,
        reason: null,
        actor: env.owner,
        actor_name: env.ownerName,
        created_at: exportedNow,
      });
    }
  }
  await upsertRows(env, "worktime_months", monthRows, { onConflict: "organization_id,month" });
  await upsertRows(env, "worktime_events", monthEvents, { ignoreDuplicates: true });

  // ── Не ведут учёт: Geschäftsführer ──
  const gf = env.byCode("GF-01");
  const reason = "Geschäftsführer – keine Aufzeichnungspflicht";
  await upsertRows(env, "worktime_employee_settings", [{ id: ctx.id("wset:GF-01"), organization_id: orgId, employee_id: gf.id, tracking: false, reason }], {
    onConflict: "employee_id",
  });
  await upsertRows(
    env,
    "worktime_events",
    [
      {
        id: ctx.id("wev:settings:GF-01"),
        organization_id: orgId,
        kind: "settings_set",
        batch_id: ctx.id("wbatch:settings:GF-01"),
        employee_id: gf.id,
        work_date: null,
        month: lastClosed,
        before: { tracking: true, reason: null },
        after: { tracking: false, reason },
        source: null,
        reason,
        actor: env.owner,
        actor_name: env.ownerName,
        created_at: env.at(addDaysIso(months[0], 1), "10:00"),
      },
    ],
    { ignoreDuplicates: true },
  );

  // ── Сводка: наша классификация строк «сотрудник × месяц» (экран считает по тем же правилам, см. board.ts) ──
  const wageFail = (e: PEmp, month: string): boolean => {
    const g = grossRows.find((r) => r.employee_id === e.id && r.month === month);
    if (!g) return false;
    const rows = mDays.get(`${e.id}|${month}`) ?? [];
    const minutes = rows.reduce((s, d) => s + d.minutes, 0) + 480 * paidAbsenceDays(e, month);
    return (g.gross_cents as number) * 60 < minutes * MIN_WAGE;
  };
  for (const month of months) {
    for (const e of tracked) {
      const { start, end } = rangeOf(e);
      if (start > addDaysIso(addMonthsClamped(month, 1), -1) || end < month) continue;
      const rows = mDays.get(`${e.id}|${month}`) ?? [];
      const hasBase = baseMonths.has(`${e.id}|${month}`);
      let state: string;
      if (!rows.length && !hasBase) state = "no_records";
      else if (rows.some((d) => !d.confirmed)) state = "unconfirmed";
      else if (wageFail(e, month)) state = "below_minimum";
      else if (HOURLY_GROSS.has(refOf(e)) && !grossRows.some((r) => r.employee_id === e.id && r.month === month) && !hasBase) state = "gross_missing";
      else if (!termOf.has(refOf(e)) && !BASE_TERMS.has(refOf(e))) state = "no_rate";
      else state = "ok";
      const key = `worktime ${month.slice(0, 7)} ${state}`;
      statuses[key] = (statuses[key] ?? 0) + 1;
    }
  }
  bump(env, "worktime months exported", monthRows.filter((r) => r.exported_at).length);
}
