// src/lib/demo/year/people-absences.ts — отпуска и больничные «после года работы».
//
// База уже даёт каждому по четыре отпускных блока и 8 больничных без единого скана. Сверху:
//  * заявки в обоих статусах модуля (planned — ждёт решения, approved);
//  * другие виды: неоплачиваемый отпуск, «прочее» (Sonderurlaub, обучение), Elternzeit (v0.115);
//  * больничные во всех состояниях скана: скан приложен (в т.ч. Folgebescheinigung), eAU,
//    «оригинал в офисе», «не требуется», «другое» с пояснением, и ОДИН ещё ждёт Krankenschein
//    (четвёртый день прошёл, запись свежая — жёлтая строка в /reminders).
//
// Чего не трогаем: отпуска и больничные этой и следующей недели (по ним собран план туров) —
// новые отпуска ближе чем через 20 дней не ставим, а единственный свежий больничный — у
// механика офиса, не у водителя. Новые отпуска этого года тоже не ставим вперёд: остаток
// отпуска в карточках уже привязан к сегодняшнему дню, лишний декабрьский отпуск увёл бы его в минус.
//
// Каждая запись проверяется на пересечение с уже лежащими отсутствиями человека и с днями
// табеля основного сида (прошлый месяц): два отсутствия в один день и часы на день отпуска
// читаются как ошибка данных.
import { addDaysIso } from "@/lib/marktzugang/dates";
import { dateIn } from "@/lib/i18n/datetime";
import { sickCertState } from "@/lib/personnel/sick-certificate";
import { readAll } from "@/lib/supabase/paged";
import { must } from "./context";
import { uploadAll, type PlaceholderPdf } from "./people-files";
import { bump, toWorkday, upsertRows, type PEmp, type PeopleEnv, type Row } from "./people-env";

interface LeavePlan {
  label: string;
  code: string;
  type: "vacation" | "unpaid" | "parental" | "other";
  status: "approved" | "planned";
  /** Смещение начала от «сегодня» в днях. */
  at: number;
  /** Календарных дней. */
  len: number;
  note?: string;
}

const LEAVES: LeavePlan[] = [
  // Мосты и короткие отпуска прошлого: одобрены.
  { label: "bridge-f03", code: "F-03", type: "vacation", status: "approved", at: -179, len: 1, note: "Brückentag" },
  { label: "bridge-f06", code: "F-06", type: "vacation", status: "approved", at: -179, len: 1, note: "Brückentag" },
  { label: "short-f09", code: "F-09", type: "vacation", status: "approved", at: -240, len: 3 },
  { label: "short-f11", code: "F-11", type: "vacation", status: "approved", at: -130, len: 2 },
  { label: "short-f12", code: "F-12", type: "vacation", status: "approved", at: -250, len: 2 },
  { label: "short-f02", code: "F-02", type: "vacation", status: "approved", at: -100, len: 3 },
  { label: "short-b02", code: "B-02", type: "vacation", status: "approved", at: -75, len: 2 },
  { label: "short-f14", code: "F-14", type: "vacation", status: "approved", at: -160, len: 3 },
  { label: "leaver-a-vac", code: "leaver-a", type: "vacation", status: "approved", at: -300, len: 7 },
  { label: "leaver-b-vac", code: "leaver-b", type: "vacation", status: "approved", at: -150, len: 5 },
  // Заявки на следующий год: ждут решения.
  { label: "req-f02", code: "F-02", type: "vacation", status: "planned", at: 62, len: 5, note: "Skiurlaub" },
  { label: "req-f07", code: "F-07", type: "vacation", status: "planned", at: 75, len: 5 },
  { label: "req-f12", code: "F-12", type: "vacation", status: "planned", at: 68, len: 5 },
  { label: "req-f03", code: "F-03", type: "vacation", status: "planned", at: 110, len: 5 },
  { label: "req-f05", code: "F-05", type: "vacation", status: "planned", at: 90, len: 5 },
  { label: "req-f14", code: "F-14", type: "vacation", status: "planned", at: 130, len: 7, note: "Familienbesuch" },
  { label: "req-b02", code: "B-02", type: "vacation", status: "planned", at: 100, len: 5 },
  // Другие виды отсутствия.
  { label: "other-f07", code: "F-07", type: "other", status: "approved", at: -60, len: 1, note: "Sonderurlaub: Umzug" },
  { label: "other-f09", code: "F-09", type: "other", status: "approved", at: -120, len: 1, note: "Behördentermin: Einbürgerungstest" },
  { label: "other-b02", code: "B-02", type: "other", status: "approved", at: -140, len: 2, note: "Fortbildung Gabelstapler (extern)" },
  { label: "other-f12", code: "F-12", type: "other", status: "approved", at: -200, len: 2, note: "Sonderurlaub: Hochzeit" },
  { label: "unpaid-f04", code: "F-04", type: "unpaid", status: "approved", at: -95, len: 14, note: "Unbezahlter Urlaub: Familienbesuch" },
  { label: "unpaid-f10", code: "F-10", type: "unpaid", status: "planned", at: 85, len: 14, note: "Unbezahlter Urlaub: Heimatbesuch" },
  { label: "parental-f06", code: "F-06", type: "parental", status: "approved", at: -262, len: 56, note: "Elternzeit (zwei Monate)" },
  { label: "parental-f08", code: "F-08", type: "parental", status: "planned", at: 120, len: 56, note: "Elternzeit angemeldet" },
];

type CertMark = "eau" | "original_in_office" | "not_required" | "other";

interface SickPlan {
  label: string;
  code: string;
  at: number;
  len: number;
  /** Сканы: первичный и, если есть, Folgebescheinigung. */
  scans?: Array<"initial" | "follow_up">;
  mark?: CertMark;
  markNote?: string;
}

const SICK: SickPlan[] = [
  { label: "f03", code: "F-03", at: -200, len: 9, scans: ["initial", "follow_up"] },
  { label: "f07", code: "F-07", at: -118, len: 5, scans: ["initial"] },
  { label: "f13", code: "F-13", at: -88, len: 7, scans: ["initial"] },
  { label: "b01", code: "B-01", at: -52, len: 4, scans: ["initial"] },
  { label: "f06", code: "F-06", at: -170, len: 6, mark: "original_in_office" },
  { label: "f12", code: "F-12", at: -75, len: 2, mark: "not_required" },
  { label: "f10", code: "F-10", at: -150, len: 3, mark: "other", markNote: "Krankenschein beim Hausarzt angefordert, kommt per Post" },
  { label: "f09", code: "F-09", at: -240, len: 8, mark: "eau" },
  { label: "f04", code: "F-04", at: -30, len: 4, mark: "eau" },
  { label: "leaver-a", code: "leaver-a", at: -215, len: 3, mark: "not_required" },
  { label: "leaver-b", code: "leaver-b", at: -95, len: 4, mark: "eau" },
];

interface Span {
  from: string;
  to: string;
}

const overlaps = (a: Span, b: Span) => a.from <= b.to && b.from <= a.to;

export async function seedAbsences(env: PeopleEnv, statuses: Record<string, number>): Promise<void> {
  const { ctx, admin, orgId } = env;
  const mineIds = new Set<string>([...LEAVES.map((l) => ctx.id(`leave:${l.label}`)), ...SICK.map((s) => ctx.id(`sick:${s.label}`)), ctx.id("sick:waiting")]);
  const isMine = (id: string) => mineIds.has(id);
  // Ушедшие — по метке, а не по табельному номеру: номер им выдаётся первым свободным.
  const empOf = (ref: string): PEmp => {
    if (ref.startsWith("leaver-")) {
      const e = env.emps.find((x) => x.id === ctx.id(ref));
      if (!e) throw new Error(`demo year people: ушедшего «${ref}» нет в составе`);
      return e;
    }
    return env.byCode(ref);
  };

  // 1. Отпуска до приёма на работу: база нарезала блоки «на год назад» всем, и у принятых позже (в т.ч. у F-13…F-15)
  // отпуск оказывался раньше найма.
  let pruned = 0;
  for (const e of env.emps) {
    const start = e.internship_started_on ?? e.employed_since;
    if (!start || e.employee_code === "GF-01") continue;
    const gone = await must(admin.from("leaves").delete().eq("employee_id", e.id).lt("ends_on", start).select("id"), "leaves before hire");
    pruned += (gone as unknown[]).length;
  }
  bump(env, "leaves (before hire, removed)", pruned);

  // 2. Что уже лежит у людей.
  const [leaveRead, sickRead, dayRead] = await Promise.all([
    readAll<{ id: string; employee_id: string; starts_on: string; ends_on: string }>((from, to) =>
      admin.from("leaves").select("id, employee_id, starts_on, ends_on").eq("organization_id", orgId).order("starts_on").order("id").range(from, to),
    ),
    readAll<{ id: string; employee_id: string; starts_on: string; ends_on: string | null }>((from, to) =>
      admin.from("sick_leaves").select("id, employee_id, starts_on, ends_on").eq("organization_id", orgId).order("starts_on").order("id").range(from, to),
    ),
    readAll<{ id: string; employee_id: string; work_date: string }>((from, to) =>
      admin.from("worktime_days").select("id, employee_id, work_date").eq("organization_id", orgId).order("work_date").order("id").range(from, to),
    ),
  ]);
  for (const r of [leaveRead, sickRead, dayRead]) if (r.error) throw new Error(`demo year people absences read: ${r.error.message}`);

  const busy = new Map<string, Span[]>();
  const addBusy = (emp: string, span: Span) => busy.set(emp, [...(busy.get(emp) ?? []), span]);
  for (const l of leaveRead.data) if (!isMine(l.id)) addBusy(l.employee_id, { from: l.starts_on, to: l.ends_on });
  for (const s of sickRead.data) if (!isMine(s.id)) addBusy(s.employee_id, { from: s.starts_on, to: s.ends_on ?? "9999-12-31" });
  // Дни табеля основного сида (не наши): на них часы уже стоят, отсутствие поверх даст предупреждение D-ABS.
  const baseDays = new Map<string, Set<string>>();
  for (const d of dayRead.data) {
    if (d.id === ctx.id(`wd:${d.employee_id}:${d.work_date}`)) continue;
    const set = baseDays.get(d.employee_id) ?? new Set<string>();
    set.add(d.work_date);
    baseDays.set(d.employee_id, set);
  }
  const hasBaseDay = (emp: string, span: Span) => [...(baseDays.get(emp) ?? [])].some((d) => d >= span.from && d <= span.to);

  const startOf = (e: PEmp) => e.internship_started_on ?? e.employed_since ?? "0000-01-01";
  const place = (e: PEmp, at: number, len: number, future: boolean): Span | null => {
    let start = toWorkday(ctx.D(at));
    for (let tries = 0; tries < 14; tries++) {
      const span = { from: start, to: addDaysIso(start, len - 1) };
      const inEmployment = span.from >= startOf(e) && (e.employed_until === null || span.to <= e.employed_until);
      const timeOk = future ? span.from >= ctx.D(20) : span.to < ctx.D(-1);
      if (inEmployment && timeOk && !(busy.get(e.id) ?? []).some((b) => overlaps(b, span)) && !hasBaseDay(e.id, span)) {
        addBusy(e.id, span);
        return span;
      }
      start = toWorkday(addDaysIso(start, future ? 7 : -7));
    }
    return null;
  };

  // 3. Отпуска.
  const leaveRows: Row[] = [];
  for (const plan of LEAVES) {
    const e = empOf(plan.code);
    const span = place(e, plan.at, plan.len, plan.status === "planned");
    if (!span) {
      env.notes.push(`отпуск «${plan.label}» не поставлен: нет свободного окна у ${plan.code}`);
      continue;
    }
    leaveRows.push({
      id: ctx.id(`leave:${plan.label}`),
      organization_id: e.organization_id,
      employee_id: e.id,
      leave_type: plan.type,
      starts_on: span.from,
      ends_on: span.to,
      status: plan.status,
      note: plan.note ?? "",
      created_by: env.owner,
      created_at: env.at(plan.status === "planned" ? ctx.D(-2 - Math.floor(ctx.rand(`req:${plan.label}`)() * 9)) : addDaysIso(span.from, -21), "09:15"),
    });
  }
  await upsertRows(env, "leaves", leaveRows);

  // 4. Больничные и сканы.
  const sickRows: Row[] = [];
  const certRows: Row[] = [];
  const files: Array<{ path: string } & PlaceholderPdf> = [];
  const mark = (e: PEmp, s: SickPlan, span: Span) =>
    s.mark
      ? {
          no_certificate_at: env.at(addDaysIso(span.from, 3), "10:05"),
          no_certificate_by: env.owner,
          no_certificate_reason: s.mark,
          no_certificate_note: s.mark === "other" ? (s.markNote ?? "") : null,
        }
      : { no_certificate_at: null, no_certificate_by: null, no_certificate_reason: null, no_certificate_note: null };
  for (const s of SICK) {
    const e = empOf(s.code);
    const span = place(e, s.at, s.len, false);
    if (!span) {
      env.notes.push(`больничный «${s.label}» не поставлен: нет свободного окна у ${s.code}`);
      continue;
    }
    const id = ctx.id(`sick:${s.label}`);
    sickRows.push({
      id,
      organization_id: e.organization_id,
      employee_id: e.id,
      starts_on: span.from,
      ends_on: span.to,
      note: "",
      created_by: env.owner,
      created_at: env.at(addDaysIso(span.from, 1), "08:40"),
      ...mark(e, s, span),
    });
    for (const [k, kind] of (s.scans ?? []).entries()) {
      const path = `${e.organization_id}/sick-notes/${e.id}/au-${s.label}-${k + 1}.pdf`;
      files.push({
        path,
        title: kind === "initial" ? "Krankenschein – Scan liegt vor" : "Folgebescheinigung – Scan liegt vor",
        person: e.full_name,
        lines: [kind === "initial" ? "Erstbescheinigung" : "Folgebescheinigung", "Zur Lohnabrechnung an das Büro übergeben."],
      });
      certRows.push({
        id: ctx.id(`sick:${s.label}:cert${k + 1}`),
        organization_id: e.organization_id,
        sick_leave_id: id,
        file_path: path,
        kind,
        created_by: env.owner,
        created_at: env.at(addDaysIso(span.from, kind === "initial" ? 2 : 6), "11:20"),
      });
    }
  }
  // Единственный больничный «скана всё ещё нет» (жёлтое «Krankenschein fehlt»): водитель болел
  // пять дней на прошлой неделе, вышел — а бумагу так и не принёс. Больничный ЗАКРЫТ, а не идёт
  // сейчас: до 11.11 он был открытым у механика Stefan Richter — и тот же Stefan «сегодня» в чате
  // сдавал отремонтированную машину и оформлял передачи. Человек на больничном не может быть
  // в тот же день в переписке и в актах, поэтому: водитель без входа в чат, дни в прошлом.
  // Пять дней — не меньше четырёх: закрытый больничный до трёх дней скана не требует вовсе.
  {
    const span = { from: addDaysIso(ctx.today, -9), to: addDaysIso(ctx.today, -5) };
    const e = ["F-04", "F-07", "F-10", "F-03"].map((code) => env.byCode(code)).find((x) => !(busy.get(x.id) ?? []).some((b) => overlaps(b, span)));
    if (!e) {
      env.notes.push("больничный «скана нет» не поставлен: у всех кандидатов пересечение с отсутствием");
    } else {
      sickRows.push({
        id: ctx.id("sick:waiting"),
        organization_id: e.organization_id,
        employee_id: e.id,
        starts_on: span.from,
        ends_on: span.to,
        note: "",
        created_by: env.owner,
        created_at: env.at(addDaysIso(span.from, 1), "08:12"),
        no_certificate_at: null,
        no_certificate_by: null,
        no_certificate_reason: null,
        no_certificate_note: null,
      });
    }
  }
  await uploadAll(admin, files);
  await upsertRows(env, "sick_leaves", sickRows);
  // Сканы неизменяемы (сторож sick_leave_certificates_guard): повтор их не переписывает.
  await upsertRows(env, "sick_leave_certificates", certRows, { ignoreDuplicates: true });
  bump(env, "storage (sick-notes)", files.length);

  // 5. Сводка: статусы отпусков и состояние скана каждого больничного — по функции приложения.
  const [allLeaves, allSick] = await Promise.all([
    readAll<{ leave_type: string; status: string }>((from, to) =>
      admin.from("leaves").select("leave_type, status").eq("organization_id", orgId).order("id").range(from, to),
    ),
    readAll<{ id: string; starts_on: string; ends_on: string | null; created_at: string; no_certificate_at: string | null }>((from, to) =>
      admin.from("sick_leaves").select("id, starts_on, ends_on, created_at, no_certificate_at").eq("organization_id", orgId).order("id").range(from, to),
    ),
  ]);
  const certs = await readAll<{ sick_leave_id: string }>((from, to) =>
    admin.from("sick_leave_certificates").select("sick_leave_id").eq("organization_id", orgId).order("id").range(from, to),
  );
  const certCount = new Map<string, number>();
  for (const c of certs.data) certCount.set(c.sick_leave_id, (certCount.get(c.sick_leave_id) ?? 0) + 1);
  for (const l of allLeaves.data) {
    const key = `leave ${l.leave_type}/${l.status}`;
    statuses[key] = (statuses[key] ?? 0) + 1;
  }
  for (const s of allSick.data) {
    const state = sickCertState(
      { starts_on: s.starts_on, ends_on: s.ends_on, created_at: s.created_at, createdDay: dateIn(s.created_at, ctx.timezone), certificates: certCount.get(s.id) ?? 0, no_certificate_at: s.no_certificate_at },
      ctx.today,
    );
    const key = `sick ${state}`;
    statuses[key] = (statuses[key] ?? 0) + 1;
  }
}
