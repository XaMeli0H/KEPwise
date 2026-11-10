// src/lib/demo/year/people-cards.ts — карточки сотрудников «после года работы»: анкета, кадровая
// папка с файлами, чек-лист приёма, двое ушедших за год.
//
// Что и почему:
//  * Personalfragebogen — у всех заполнен до конца, кроме трёх (Orlov, Nguyen, Radu): живой
//    пример «N fehlen» должен быть, но не как норма. Три человека с полной анкетой есть уже
//    в базе (214) — их не трогаем.
//  * Документы — договор, Führerschein (годен / скоро истекает / просрочен), Aufenthaltstitel,
//    Führungszeugnis, Mitgliedsbescheinigung. Файлы — простые PDF-заглушки (people-files.ts).
//  * Отметки приёма в базе у ВСЕХ стояли «за последние 20 дней» — у сотрудника с 2023 года это
//    читалось как ошибка. Расставляем по дням после даты найма (давних — после запуска программы
//    в фирме: чек-лист им дозаполняли, когда завели).
//  * Ушедшие — два человека-исключения из «не плодим людей»: бывший сотрудник не может быть из
//    нынешней двадцатки. Оба прошли двухшаговый путь: решение («Kündigung», дата, скан) и
//    ночной архив после даты (`sweepDueDismissals`). Машины и тура за ними нет.
import { addDaysIso, addMonthsClamped } from "@/lib/marktzugang/dates";
import { buildAuditEvent } from "@/lib/audit/event";
import { must } from "./context";
import { uploadAll, type PlaceholderPdf } from "./people-files";
import { bump, loadEmps, upsertRows, type PEmp, type PeopleEnv, type Row } from "./people-env";

// ── Анкета ──────────────────────────────────────────────────────────────────

interface Personal {
  nat: string | null;
  place: string;
  gender: "m" | "w";
  birthName?: string;
}

/** Страна и место рождения — по именам и стране прав демо-фирмы; Orlov и Radu остаются без гражданства. */
const PERSONAL: Record<string, Personal> = {
  "B-02": { nat: "DE", place: "Cottbus", gender: "m" },
  "F-02": { nat: "DE", place: "Istanbul", gender: "w", birthName: "Aydın" },
  "F-03": { nat: "RO", place: "Bacău, Rumänien", gender: "m" },
  "F-04": { nat: "TR", place: "Bursa, Türkei", gender: "m" },
  "F-05": { nat: "DE", place: "Konya, Türkei", gender: "m" },
  "F-06": { nat: "TR", place: "Izmir, Türkei", gender: "m" },
  "F-07": { nat: "PL", place: "Łódź, Polen", gender: "m" },
  "F-08": { nat: "PL", place: "Kraków, Polen", gender: "m" },
  "F-09": { nat: "PL", place: "Gdańsk, Polen", gender: "m" },
  "F-10": { nat: "DE", place: "Samara, Russland", gender: "m" },
  "F-11": { nat: "DE", place: "Karaganda, Kasachstan", gender: "m" },
  "F-12": { nat: null, place: "Omsk, Russland", gender: "m" },
  "F-13": { nat: "RO", place: "Craiova, Rumänien", gender: "m" },
  "F-14": { nat: "DE", place: "Hanoi, Vietnam", gender: "m" },
  "F-15": { nat: "RO", place: "Timișoara, Rumänien", gender: "m" },
  "F-16": { nat: null, place: "Brașov, Rumänien", gender: "m" },
  "GF-01": { nat: "DE", place: "Potsdam", gender: "m" },
};
/** У этих анкета остаётся с пробелами: «N fehlen» в карточке и в списке. */
const INCOMPLETE = new Set(["F-12", "F-14", "F-16"]);
/** Полная анкета уже есть в базе (214) — не трогаем. */
const BASE_COMPLETE = new Set(["B-01", "B-03", "F-01"]);

// ── Ушедшие ─────────────────────────────────────────────────────────────────

interface Leaver {
  label: string;
  name: string;
  first: string;
  last: string;
  /** Смещения от «сегодня» в днях. */
  since: number;
  decision: number;
  until: number;
  type: "employee" | "employer";
  licence: string;
  kasse: string;
  place: string;
  note: string;
  /** Выдан ли Arbeitszeugnis. */
  certificate: boolean;
}

export const LEAVERS: Leaver[] = [
  {
    label: "leaver-a",
    name: "Andrzej Mazur",
    first: "Andrzej",
    last: "Mazur",
    since: -610,
    decision: -160,
    until: -130,
    type: "employee",
    licence: "PL",
    kasse: "TK",
    place: "Poznań, Polen",
    note: "Eigenkündigung zum Monatsende, Wechsel in die Heimat.",
    certificate: true,
  },
  {
    label: "leaver-b",
    name: "Cosmin Barbu",
    first: "Cosmin",
    last: "Barbu",
    since: -215,
    decision: -62,
    until: -48,
    type: "employer",
    licence: "RO",
    kasse: "AOK Nordost",
    place: "Ploiești, Rumänien",
    note: "Kündigung in der Probezeit.",
    certificate: false,
  },
];

const DISMISSAL_TERM: Record<string, string> = {
  employee: "Kündigung durch AN (Arbeitnehmer)",
  employer: "Kündigung durch AG (Arbeitgeber)",
};

/** Свежий Steuer-ID / SV / IBAN как у основного сида: правдоподобно и без совпадений с настоящими. */
function ibanDe(blz: string, konto: string): string {
  const body = `${blz}${konto}131400`;
  let rem = 0;
  for (const ch of body) rem = (rem * 10 + Number(ch)) % 97;
  return `DE${String(98 - rem).padStart(2, "0")}${blz}${konto}`;
}

/** Ушедшие — отдельные строки сотрудников (бывший сотрудник не может быть из нынешних 20). */
async function seedLeavers(env: PeopleEnv): Promise<void> {
  const { ctx } = env;
  const taken = new Set(env.emps.map((e) => e.employee_code));
  const freeCode = (): string => {
    for (let n = 17; ; n++) {
      const code = `F-${String(n).padStart(2, "0")}`;
      if (!taken.has(code)) {
        taken.add(code);
        return code;
      }
    }
  };
  const rows: Row[] = [];
  const audit: Row[] = [];
  for (const [i, lv] of LEAVERS.entries()) {
    const id = ctx.id(lv.label);
    // Табельный номер стабилен между запусками: тот же человек, что уже заведён, свой номер держит.
    const existing = env.emps.find((e) => e.id === id);
    const code = existing?.employee_code ?? freeCode();
    const since = ctx.D(lv.since);
    const until = ctx.D(lv.until);
    const decisionDay = ctx.D(lv.decision);
    const birth = `${Number(ctx.today.slice(0, 4)) - (31 + i * 6)}-${["04-17", "09-02"][i]}`;
    rows.push({
      id,
      organization_id: env.orgId,
      full_name: lv.name,
      first_name: lv.first,
      last_name: lv.last,
      employee_code: code,
      job_role: "driver",
      employment_type: "full_time",
      is_flex: false,
      employed_since: since,
      employed_until: until,
      internship_started_on: null,
      archived_at: env.at(addDaysIso(until, 1), "02:40"),
      archived_by: null,
      archive_reason: "Automatisch: Austrittsdatum erreicht",
      termination_type: lv.type,
      birth_date: birth,
      birth_place: lv.place,
      gender: "m",
      nationality: lv.licence,
      phone: `+49 170 ${String(2_500_300 + i * 211).slice(0, 7)}`,
      address_street: ["Pankower Allee 12", "Seestr. 88"][i],
      address_postal_code: ["13187", "13353"][i],
      address_city: "Berlin",
      tax_id: String(34_567_890_123 + i * 3_333).slice(0, 11),
      social_security_number: `${43 + i}${birth.slice(8, 10)}${birth.slice(5, 7)}${birth.slice(2, 4)}${lv.last[0]}${String(212 + i * 17)}`,
      health_insurance: lv.kasse,
      iban: ibanDe(String(10_010_100 + i * 13), String(2_600_000_000 + i * 244_913)),
      children_count: i,
      licence_categories: ["B"],
      licence_country: lv.licence,
      vacation_days_per_year: 28,
      vacation_prorated: true,
      weekly_hours: 40,
      personengruppe: "101",
      probation: true,
      probation_months: 6,
      other_employment: false,
      other_employment_marginal: null,
      notes: lv.note,
      created_at: env.at(since, "09:00"),
    });
    const scanPath = `${env.orgId}/employee-docs/${id}/kuendigung.pdf`;
    audit.push(
      buildAuditEvent({
        organizationId: env.orgId,
        actorId: env.owner,
        entityType: "employee",
        entityId: id,
        action: "dismissal_scheduled",
        payload: {
          reason: null,
          employed_until: until,
          employed_until_before: null,
          termination_type: lv.type,
          dismissal_document: { path: scanPath, saved: true, document_id: ctx.id(`doc:${lv.label}:dismissal`) },
        },
      }) as unknown as Row,
      buildAuditEvent({
        organizationId: env.orgId,
        actorId: null,
        entityType: "employee",
        entityId: id,
        action: "archived",
        payload: { auto: true, employed_until: until, termination_type: lv.type, access: "no_account" },
      }) as unknown as Row,
    );
    audit[audit.length - 2].id = ctx.id(`audit:${lv.label}:scheduled`);
    audit[audit.length - 2].created_at = env.at(decisionDay, "10:20");
    audit[audit.length - 1].id = ctx.id(`audit:${lv.label}:archived`);
    audit[audit.length - 1].created_at = env.at(addDaysIso(until, 1), "02:41");
  }
  await upsertRows(env, "employees", rows);
  await upsertRows(env, "audit_log", audit);
  await upsertRows(
    env,
    "employee_hr_health",
    rows.map((r) => ({ organization_id: env.orgId, employee_id: r.id, severe_disability: false, updated_by: env.owner })),
    { onConflict: "employee_id" },
  );
}

// ── Анкета и поля карточки ──────────────────────────────────────────────────

async function seedQuestionnaire(env: PeopleEnv): Promise<void> {
  const { ctx } = env;
  const healthRows: Row[] = [];
  let filled = 0;
  for (const e of env.emps) {
    const code = e.employee_code ?? "";
    const p = PERSONAL[code];
    if (!p || BASE_COMPLETE.has(code)) continue;
    const incomplete = INCOMPLETE.has(code);
    const hiredRecently = e.employed_since ? e.employed_since > ctx.D(-200) : false;
    const patch: Row = {
      gender: p.gender,
      birth_place: p.place,
      birth_name: p.birthName ?? "",
      personengruppe: "101",
    };
    if (!incomplete || code === "F-12") patch.weekly_hours = 40;
    if (!incomplete) {
      patch.nationality = p.nat;
      patch.other_employment = false;
      patch.other_employment_marginal = null;
      patch.probation = hiredRecently;
      patch.probation_months = hiredRecently ? 6 : null;
    }
    if (code === "F-14") {
      // Один пробел — Wochenarbeitszeit: нет часов по договору, остальное в порядке.
      patch.weekly_hours = null;
      patch.nationality = p.nat;
      patch.other_employment = false;
      patch.other_employment_marginal = null;
      patch.probation = true;
      patch.probation_months = 6;
    }
    if (code === "F-16") {
      patch.weekly_hours = null;
      delete patch.personengruppe;
    }
    await must(ctx.admin.from("employees").update(patch).eq("id", e.id).select("id"), `questionnaire ${code}`);
    filled++;
    if (!incomplete || code === "F-14") {
      healthRows.push({ organization_id: env.orgId, employee_id: e.id, severe_disability: false, updated_by: env.owner });
    }
  }
  bump(env, "employees (anketa)", filled);
  if (healthRows.length) {
    await upsertRows(env, "employee_hr_health", healthRows, { onConflict: "employee_id" });
  }
  // Офису права тоже вписываем: карточка без классов при лежащем Führerschein читалась бы как забытое поле.
  await must(
    ctx.admin.from("employees").update({ licence_categories: ["B"] }).eq("organization_id", env.orgId).neq("job_role", "driver").eq("licence_categories", "{}").select("id"),
    "office licence categories",
  );
  // Дни рождения на этой неделе: живая строка «Geburtstag» в ленте напоминаний. Год остаётся прежним.
  for (const [code, offset] of [["F-07", 4], ["F-02", 6]] as const) {
    const e = env.byCode(code);
    const row = (await must(ctx.admin.from("employees").select("birth_date").eq("id", e.id).single(), `birth ${code}`)) as { birth_date: string };
    const md = ctx.D(offset).slice(5);
    await must(ctx.admin.from("employees").update({ birth_date: `${row.birth_date.slice(0, 4)}-${md === "02-29" ? "02-28" : md}` }).eq("id", e.id).select("id"), `birthday ${code}`);
  }
  // Часы по договору нужны и тем, у кого анкета в базе полная: без них отпуск и праздник в табеле «не посчитать».
  await must(
    ctx.admin
      .from("employees")
      .update({ weekly_hours: 40 })
      .eq("organization_id", env.orgId)
      .is("weekly_hours", null)
      .in("employee_code", ["B-02", "F-03", "F-04", "F-05", "F-06", "F-07", "F-08", "F-09", "F-10", "F-11", "F-13", "F-15", "GF-01"])
      .select("id"),
    "weekly hours",
  );
}

// ── Принят недавно: практика, потом договор ────────────────────────────────

/**
 * Lucian Marin (F-15): практика четыре недели, потом договор (3 июня); чек-лист закрыт по дням.
 * Дату договора НЕ сдвигаем: ведомости инструктажей основного сида (закрытые, неизменяемые)
 * уже датированы июлем и августом, и «принят месяц назад» оставил бы подписи раньше найма.
 */
async function hireF15(env: PeopleEnv): Promise<void> {
  const e = env.byCode("F-15");
  if (!e.employed_since) return;
  const internshipFrom = addDaysIso(e.employed_since, -28);
  await must(env.ctx.admin.from("employees").update({ internship_started_on: internshipFrom }).eq("id", e.id).select("id"), "F-15 internship");
  e.internship_started_on = internshipFrom;
}

// ── Чек-лист приёма ─────────────────────────────────────────────────────────

/** Смещения от начала договора: практика за четыре недели до него, оформление договора — в последние дни. */
const F15_PLAN: Record<string, number> = {
  internship_contract: -29,
  personnel_questionnaire: -28,
  id: -27,
  briefings: -26,
  accommodation_docs: -25,
  parenthood_proof: -23,
  scanner: -22,
  training: -21,
  tour: -19,
  docs: -17,
  vehicle: -15,
  card: -14,
  equipment_instructions: -12,
  clothing: -10,
  timesheet: -7,
  sublease: -5,
  internship_contract_change: -2,
  contract: -1,
  contract_change: 0,
};
const INTERN_PLAN: Record<string, number> = {
  internship_contract: -12,
  internship_contract_change: -11,
  personnel_questionnaire: -10,
  briefings: -8,
  id: -7,
};

async function seedOnboarding(env: PeopleEnv): Promise<void> {
  const { ctx } = env;
  const items = (await must(
    ctx.admin.from("onboarding_items").select("key, sort_order").eq("organization_id", env.orgId).eq("is_active", true).order("sort_order").limit(200),
    "onboarding items",
  )) as { key: string }[];
  const keys = items.map((i) => i.key);
  const authors = [env.owner, env.dispatcher];
  const mark = (date: string, i: number) => ({
    at: env.at(date, `${String(9 + (i % 6)).padStart(2, "0")}:${String((i * 13) % 60).padStart(2, "0")}`),
    by: authors[i % 2],
  });
  const programStart = ctx.D(-360);
  // Давние сотрудники: программа в фирме около года, чек-лист им дозаполняли по очереди — у каждого свои дни.
  const settled = env.emps.filter((e) => e.employed_since && e.employed_since < programStart && e.employee_code !== "F-16");
  let n = 0;
  for (const e of env.emps) {
    if (!e.employee_code) continue;
    let marks: Record<string, unknown> | null = null;
    if (e.employee_code === "F-15") {
      marks = Object.fromEntries(keys.filter((k) => k in F15_PLAN).map((k, i) => [k, mark(addDaysIso(e.employed_since ?? ctx.today, F15_PLAN[k]), i)]));
    } else if (e.employee_code === "F-16") {
      marks = Object.fromEntries(keys.filter((k) => k in INTERN_PLAN).map((k, i) => [k, mark(ctx.D(INTERN_PLAN[k]), i)]));
    } else if (e.employed_since) {
      const idx = settled.findIndex((s) => s.id === e.id);
      const start = idx >= 0 ? addDaysIso(programStart, 5 + idx * 3) : e.employed_since;
      marks = Object.fromEntries(keys.map((k, i) => [k, mark(addDaysIso(start, Math.floor(i * 0.8)), i)]));
    }
    if (!marks) continue;
    await must(ctx.admin.from("employees").update({ onboarding: marks }).eq("id", e.id).select("id"), `onboarding ${e.employee_code}`);
    n++;
  }
  bump(env, "employees (onboarding marks)", n);
}

// ── Кадровая папка ──────────────────────────────────────────────────────────

const LICENCE_ISSUER: Record<string, string> = {
  DE: "Fahrerlaubnisbehörde Berlin",
  RO: "DRPCIV Rumänien",
  PL: "Wydział Komunikacji (PL)",
  TR: "Emniyet Müdürlüğü (TR)",
  UA: "Fahrerlaubnisbehörde Berlin",
};

async function seedDocuments(env: PeopleEnv): Promise<void> {
  const { ctx } = env;
  const docs: Row[] = [];
  const files: Array<{ path: string } & PlaceholderPdf> = [];
  const mine = new Set<string>();

  const add = (e: PEmp, label: string, doc: { doc_type: string; provider?: string; number: string; issued_on: string | null; expires_on: string | null; retention_until?: string | null; fileTitle: string; lines?: string[]; file?: string }) => {
    const id = ctx.id(`doc:${e.employee_code}:${label}`);
    mine.add(id);
    const path = `${e.organization_id}/employee-docs/${e.id}/${doc.file ?? label}.pdf`;
    files.push({ path, title: doc.fileTitle, person: e.full_name, lines: doc.lines });
    docs.push({
      id,
      organization_id: e.organization_id,
      employee_id: e.id,
      doc_type: doc.doc_type,
      provider: doc.provider ?? "",
      number: doc.number,
      issued_on: doc.issued_on,
      expires_on: doc.expires_on,
      file_path: path,
      retention_until: doc.retention_until ?? null,
      created_at: env.at(doc.issued_on && doc.issued_on < ctx.today ? doc.issued_on : ctx.D(-30), "10:00"),
    });
  };

  const licenceNo = (code: string) => {
    const r = ctx.rand(`licence:${code}`);
    const L = "BCDFGHKLMNPRSTVWXZ";
    return `${L[Math.floor(r() * L.length)]}${String(10 + Math.floor(r() * 89))}${Array.from({ length: 3 }, () => L[Math.floor(r() * L.length)]).join("")}${String(1000 + Math.floor(r() * 8999))}`;
  };
  const LICENCE_EXPIRY: Record<string, number> = { "F-05": 27, "F-09": 52, "F-13": -18 };
  const TITLE_EXPIRY: Record<string, number> = { "F-04": 210, "F-06": 38 };

  for (const [i, e] of env.emps.entries()) {
    const code = e.employee_code ?? `X${i}`;
    const isDriver = e.job_role === "driver";
    const start = e.employed_since ?? e.internship_started_on;
    const leftOn = e.employed_until;
    const retention = leftOn ? addMonthsClamped(leftOn, 72) : null;
    // Договор: у стажёра его ещё нет.
    if (e.employed_since) {
      add(e, "contract", {
        doc_type: "contract",
        provider: "KEPwise Kurier",
        number: `AV-${2400 + i}`,
        issued_on: addDaysIso(e.employed_since, -3),
        expires_on: null,
        retention_until: retention,
        fileTitle: "Arbeitsvertrag – Kopie liegt vor",
        lines: [`Beginn: ${e.employed_since}`, "Original in der Personalakte."],
      });
    }
    // Führerschein лежит у всех: в карточке «не заведено» показывается пунктиром даже у офиса
    // (механик и диспетчер ездят на машинах фирмы по делам).
    {
      const expiryOffset = LICENCE_EXPIRY[code];
      const expires = expiryOffset !== undefined ? ctx.D(expiryOffset) : ctx.D(160 + Math.floor(ctx.rand(`licexp:${code}`)() * 2600));
      add(e, "licence", {
        doc_type: "drivers_license",
        provider: LICENCE_ISSUER[e.licence_country ?? "DE"] ?? "Fahrerlaubnisbehörde",
        number: licenceNo(code),
        issued_on: addMonthsClamped(expires, -180),
        expires_on: leftOn ? addMonthsClamped(leftOn, 24) : expires,
        retention_until: retention,
        fileTitle: "Führerschein – Kopie liegt vor",
        lines: ["Klasse B (Vorder- und Rückseite)", "Kontrolle bei Einstellung und halbjährlich."],
      });
    }
    if (TITLE_EXPIRY[code] !== undefined) {
      add(e, "aufenthaltstitel", {
        doc_type: "other",
        provider: "Landesamt für Einwanderung Berlin",
        number: "Aufenthaltstitel",
        issued_on: addMonthsClamped(ctx.D(TITLE_EXPIRY[code]), -36),
        expires_on: ctx.D(TITLE_EXPIRY[code]),
        fileTitle: "Aufenthaltstitel – Kopie liegt vor",
        lines: ["Erwerbstätigkeit gestattet.", "Wiedervorlage vor Ablauf in der Personalakte."],
      });
    }
    // Новички последнего года: Führungszeugnis и Mitgliedsbescheinigung лежат в папке.
    if (isDriver && start && start > ctx.D(-365) && !leftOn) {
      add(e, "fuehrungszeugnis", {
        doc_type: "other",
        number: "Führungszeugnis",
        issued_on: addDaysIso(start, -9),
        expires_on: null,
        fileTitle: "Führungszeugnis – Kopie liegt vor",
        lines: ["Zur Vorlage beim Auftraggeber (Zustellerzuverlässigkeit)."],
      });
      add(e, "mitgliedsbescheinigung", {
        doc_type: "insurance",
        provider: e.health_insurance,
        number: "Mitgliedsbescheinigung",
        issued_on: addDaysIso(start, -2),
        expires_on: null,
        fileTitle: "Mitgliedsbescheinigung – Kopie liegt vor",
        lines: [`Krankenkasse: ${e.health_insurance}`],
      });
    }
  }
  // Ушедшие: скан увольнения (так его заводит архивация) и Arbeitszeugnis.
  for (const lv of LEAVERS) {
    const e = env.emps.find((x) => x.id === ctx.id(lv.label));
    if (!e) continue;
    const decision = ctx.D(lv.decision);
    const id = ctx.id(`doc:${lv.label}:dismissal`);
    mine.add(id);
    const path = `${e.organization_id}/employee-docs/${e.id}/kuendigung.pdf`;
    files.push({ path, title: "Kündigung – Kopie liegt vor", person: e.full_name, lines: [DISMISSAL_TERM[lv.type], `Zum: ${ctx.D(lv.until)}`] });
    docs.push({
      id,
      organization_id: e.organization_id,
      employee_id: e.id,
      doc_type: "other",
      provider: "",
      number: DISMISSAL_TERM[lv.type],
      issued_on: decision,
      expires_on: null,
      file_path: path,
      retention_until: addMonthsClamped(ctx.D(lv.until), 72),
      created_at: env.at(decision, "10:20"),
    });
    if (lv.certificate) add(e, "zeugnis", {
      doc_type: "other",
      number: "Arbeitszeugnis",
      issued_on: ctx.D(lv.until),
      expires_on: null,
      retention_until: addMonthsClamped(ctx.D(lv.until), 72),
      fileTitle: "Arbeitszeugnis – Kopie liegt vor",
      lines: ["Qualifiziertes Zeugnis, Ausfertigung zum Austritt."],
    });
  }

  // Прежние строки основного сида (договор и права «без файла»): заменяем своими, с файлами и сроками.
  const stale = (await must(
    ctx.admin.from("employee_documents").select("id").eq("organization_id", env.orgId).in("doc_type", ["contract", "drivers_license"]).is("file_path", null).limit(1000),
    "stale docs",
  )) as { id: string }[];
  const staleIds = stale.map((s) => s.id).filter((id) => !mine.has(id));
  for (let i = 0; i < staleIds.length; i += 200) {
    await must(ctx.admin.from("employee_documents").delete().in("id", staleIds.slice(i, i + 200)).select("id"), "stale docs delete");
  }
  bump(env, "employee_documents (base removed)", staleIds.length);
  await uploadAll(ctx.admin, files);
  await upsertRows(env, "employee_documents", docs);
  bump(env, "storage (employee-docs)", files.length);
}

/** Анкета, документы, чек-лист и ушедшие — в порядке, где одно опирается на другое. */
export async function seedCards(env: PeopleEnv): Promise<void> {
  await seedLeavers(env);
  // Ушедшие — в общий список: документам, отметкам приёма, отпускам и табелю они нужны наравне с остальными.
  env.emps = await loadEmps(env.ctx);
  await seedQuestionnaire(env);
  await hireF15(env);
  await seedOnboarding(env);
  await seedDocuments(env);
}
