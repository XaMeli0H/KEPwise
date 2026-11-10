// src/lib/demo/year/acts.ts — часть «год работы»: история машин — акты передачи, повреждения,
// задачи по машинам, журнал пробега.
//
// ЗАЧЕМ. После года работы у машины должна быть читаемая жизнь: кто её водил, когда она стояла
// в мастерской и что ездило вместо неё, какие царапины открыты, а какие починены. Базовый засев
// даёт три акта без снимков (роут акта отдаёт ТОЛЬКО сохранённый снимок из бакета reports —
// все три открывались как «не найдено»), один осмотр и семь задач.
//
// ЧТО ДЕЛАЕТ ЧАСТЬ (всё по правде, а не «для картинки»):
//   * журнал закреплений машин головной фирмы пересобирается: к базовым периодам добавляются
//     подмена на время отпуска и Ersatzfahrzeug на время ремонта. Акт и строка журнала — одно
//     событие: время закрепления = время подписания акта, поэтому «кто вёл машину в день X»
//     у истории, актов и топлива (seed-fuel.ts, он читает тот же журнал) не расходится;
//   * акты ставятся ТОЛЬКО там, где в базе нет заправок этой машины в этот день (заправки
//     привязаны к водителю по старому журналу), и подмены — только в окна подтверждённых
//     отпусков: пока владелец в отпуске, заправок на нём по определению нет;
//   * акты — те же ноги, что в приложении: «выдача» (база → водитель) и «возврат» (водитель →
//     база); замена на время ремонта — четыре ноги (возврат старой, выдача резервной, потом
//     наоборот), как в мастере «Fahrzeugwechsel»;
//   * пробег акта — точка журнала `source = 'handover'` на линии базовых месячных точек (та же
//     линейная модель, что и у seed-fuel.ts: месячные литры не сдвигаются);
//   * подписи двух сторон (водитель + представитель фирмы), снимок отчёта в `reports` и хэш в
//     `vehicle_handover_report_hashes` — тем же сборщиком, что и боевой код;
//   * осмотры повреждений: полные (три подписи, виновник или «неизвестен», оценка), «лёгкие» из
//     мастера замены (одна подпись; одно ждёт дозаполнения, одно дозаполнено сторонней виной),
//     ремонты закрывают большинство отметок — открытые видны на схеме в новейших актах;
//   * задачи по машинам (открытые, скоро срок, просроченные, сделанные), точки трекера и ручные
//     точки журнала пробега.
//
// ПОВТОРНЫЙ ЗАПУСК. Акты головной фирмы, их подписи/фото/снимки, закрепления её машин, осмотры,
// ремонты и задачи этой части убираются и собираются заново. Исключение — след источника пробега
// (`odometer_reading_traces`, только добавление): при повторе на живой фирме остаются следы
// прежних id актов (на экране не видны); на свежей фирме — без хвостов.
import sharp from "sharp";
import { createHash } from "node:crypto";
import { dateIn } from "@/lib/i18n/datetime";
import { t } from "@/lib/i18n/messages";
import { addDaysIso } from "@/lib/marktzugang/dates";
import { buildHandoverReportFile } from "@/lib/report/handover-report-html";
import { orgDateStr } from "@/lib/report/report-date";
import { REPORT_LOCALE } from "@/lib/report/report-locale";
import { holidaysBetween } from "@/lib/scheduling/holidays";
import { sketchForView } from "@/components/fleet/van-sketch/paths";
import { readAll } from "@/lib/supabase/paged";
import type { DamageMark, DamageType, MarkKind, VehicleView } from "@/types/vehicle-inspection";
import type { FederalState } from "@/types/database";
import { SIGNATURE_VARIANTS, signaturePng } from "../signatures";
import { zonedInstant } from "./time";
import { insertRows, must, type YearCtx, type YearPartSummary, type YearVehicle } from "./context";

// ───────────────────────── Общие мелочи ─────────────────────────

type Row = Record<string, unknown>;
const MIN = 60_000;
const SPARE_PLATE = "B-DT 2012";
/** Комментарии закреплений, которые ставит эта часть: по ним базовая история восстанавливается при повторе. */
const COVER_COMMENT = "Urlaubsvertretung";
const SPARE_COMMENT = "Ersatzfahrzeug";
/** Ручные точки пробега этой части — по тексту их находит повторный запуск. */
const MANUAL_COMMENTS = ["Stand bei Wochenkontrolle notiert", "Stand beim Tanken notiert", "Stand bei Reifenwechsel", "Stand bei HU-Vorbereitung"];
const STATUS_WORKSHOP = "Werkstatt ·";
const STATUS_SPARE = "Ersatzfahrzeug ·";

const fmtDM = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.`;
const weekday = (iso: string) => new Date(`${iso}T12:00:00Z`).getUTCDay();

type Person = { id: string; name: string };
interface Seg {
  emp: string;
  from: number;
  to: number | null;
  comment: string;
  assignedBy: string;
}

/** Задуманный акт — всё, что нужно, чтобы записать его, его подписи, пробег и снимок. */
interface ActSpec {
  key: string;
  vehicle: YearVehicle;
  at: number;
  kind: "issue" | "return";
  emp: Person;
  reason: "breakdown" | "accident" | "scheduled" | "reassignment" | "other";
  reasonNote: string;
  note: string | null;
  /** line — на линии месячных точек; park — машина стояла: прежний пробег + extra. */
  odo: { mode: "line" } | { mode: "park"; extra: number };
  replacement: { fromPlate: string; toPlate: string } | null;
  by: "stefan" | "thomas";
  km?: number;
}

export async function seedYearActs(ctx: YearCtx): Promise<YearPartSummary> {
  const { admin, companyId, timezone: tz } = ctx;
  const at = (day: string, hhmm: string) => Date.parse(zonedInstant(day, hhmm, tz));
  const iso = (ms: number) => new Date(ms).toISOString();
  const dayOf = (ms: number) => dateIn(iso(ms), tz);

  const stefan = ctx.employee("B-02");
  const thomas = ctx.employee("GF-01");
  const userOf = { stefan: ctx.userByName.get(stefan.full_name) ?? ctx.ownerUserId, thomas: ctx.ownerUserId };
  const signerName = { stefan: stefan.full_name, thomas: thomas.full_name };
  const person = (code: string): Person => {
    const e = ctx.employee(code);
    return { id: e.id, name: e.full_name };
  };

  // ── Рабочие дни: будни без праздников земли фирмы ──
  const orgRow = await must(admin.from("organizations").select("name, federal_state").eq("id", companyId).single(), "organization");
  const year = Number(ctx.today.slice(0, 4));
  const holidays = new Set(holidaysBetween(year - 2, year + 1, (orgRow as { federal_state: string | null }).federal_state as FederalState | null).keys());
  const isWork = (d: string) => weekday(d) >= 1 && weekday(d) <= 5 && !holidays.has(d);
  const nextWork = (d: string, step: 1 | -1, inclusive = false) => {
    let x = inclusive ? d : addDaysIso(d, step);
    while (!isWork(x)) x = addDaysIso(x, step);
    return x;
  };

  const orgId = companyId;
  const fleet = ctx.fleet;
  const spare = ctx.vehicle(SPARE_PLATE);
  const vehicleIds = fleet.map((v) => v.id);
  const plateOf = new Map(fleet.map((v) => [v.id, v.plate_number]));

  // ───────────────────────── Чтение базы ─────────────────────────
  const empRows = (await must(
    admin.from("employees").select("id, full_name, employed_since").eq("organization_id", companyId).limit(500),
    "employees",
  )) as { id: string; full_name: string; employed_since: string | null }[];
  const employedSince = new Map(empRows.map((e) => [e.id, e.employed_since]));

  const leaves = (await readAll<{ employee_id: string; starts_on: string; ends_on: string; leave_type: string; status: string }>((from, to) =>
    admin.from("leaves").select("employee_id, starts_on, ends_on, leave_type, status").eq("organization_id", companyId).order("starts_on").order("id").range(from, to),
  )).data;
  const sicks = (await readAll<{ employee_id: string; starts_on: string; ends_on: string | null }>((from, to) =>
    admin.from("sick_leaves").select("employee_id, starts_on, ends_on").eq("organization_id", companyId).order("starts_on").order("id").range(from, to),
  )).data;
  const absentOn = (empId: string, from: string, to: string) =>
    leaves.some((l) => l.employee_id === empId && l.starts_on <= to && l.ends_on >= from) ||
    sicks.some((s) => s.employee_id === empId && s.starts_on <= to && (s.ends_on ?? "9999-12-31") >= from);

  const repairRows = (await readAll<{ vehicle_id: string; status: string; kind: string; started_at: string | null; finished_at: string | null; description: string }>((from, to) =>
    admin.from("repairs").select("vehicle_id, status, kind, started_at, finished_at, description").eq("organization_id", companyId).order("id").range(from, to),
  )).data;

  // Дни, когда у машины в базе есть заправка: акт и мастерская в такой день расходились бы с топливом.
  const fuelDays = new Set(
    (await readAll<{ vehicle_id: string | null; occurred_at: string }>((from, to) =>
      admin.from("fuel_transactions").select("vehicle_id, occurred_at").eq("organization_id", companyId).is("voided_at", null).not("vehicle_id", "is", null).order("occurred_at").order("id").range(from, to),
    )).data.map((r) => `${r.vehicle_id}|${dateIn(r.occurred_at, tz)}`),
  );
  const fuelBetween = (vid: string, from: string, to: string) => {
    for (let d = from; d <= to; d = addDaysIso(d, 1)) if (fuelDays.has(`${vid}|${d}`)) return true;
    return false;
  };

  // ── Базовая история закреплений: без наших строк, с слиянием кусков одного водителя ──
  const asgRows = (await readAll<{ vehicle_id: string; employee_id: string; assigned_at: string; released_at: string | null; assigned_by: string; comment: string }>((from, to) =>
    admin.from("vehicle_assignments").select("vehicle_id, employee_id, assigned_at, released_at, assigned_by, comment").in("vehicle_id", vehicleIds).order("assigned_at").order("id").range(from, to),
  )).data;
  const timeline = new Map<string, Seg[]>();
  for (const v of fleet) {
    const own = asgRows.filter((r) => r.vehicle_id === v.id && r.comment !== COVER_COMMENT && r.comment !== SPARE_COMMENT);
    const merged: Seg[] = [];
    for (const r of own) {
      const seg: Seg = { emp: r.employee_id, from: Date.parse(r.assigned_at), to: r.released_at ? Date.parse(r.released_at) : null, comment: r.comment, assignedBy: r.assigned_by };
      const last = merged[merged.length - 1];
      if (last && last.emp === seg.emp) last.to = seg.to;
      else merged.push(seg);
    }
    timeline.set(v.id, merged);
  }
  const segsOf = (vid: string) => timeline.get(vid) as Seg[];
  const holdsAny = (empId: string, from: number, to: number) =>
    [...timeline.values()].some((segs) => segs.some((s) => s.emp === empId && s.from < to && (s.to ?? Infinity) > from));
  const vehicleBusy = (vid: string, from: number, to: number) => segsOf(vid).some((s) => s.from < to && (s.to ?? Infinity) > from);

  /** Вынуть [from, to) из периода водителя: слева и справа остаётся он, в середине — `cover` или пусто. */
  const carve = (vid: string, from: number, to: number, cover: { emp: string; comment: string } | null): boolean => {
    const segs = segsOf(vid);
    const idx = segs.findIndex((s) => s.from <= from && (s.to ?? Infinity) >= to);
    if (idx < 0) return false;
    const s = segs[idx];
    const pieces: Seg[] = [{ ...s, to: from }];
    if (cover) pieces.push({ emp: cover.emp, from, to, comment: cover.comment, assignedBy: s.assignedBy });
    pieces.push({ ...s, from: to });
    segs.splice(idx, 1, ...pieces);
    return true;
  };
  /** Резервная машина: свободный период, водитель — тот, кого подменяют. */
  const addSeg = (vid: string, seg: Seg) => {
    const segs = segsOf(vid);
    segs.push(seg);
    segs.sort((a, b) => a.from - b.from);
  };

  // ── Журнал пробега: базовые точки (без наших) — линия, по которой лягут пробеги актов ──
  const ourOdo = await admin.from("vehicle_odometer_entries").delete().eq("organization_id", companyId).in("vehicle_id", vehicleIds).in("source", ["handover", "telematics"]).select("id");
  if (ourOdo.error) throw new Error(`demo year — odometer clear: ${ourOdo.error.message}`);
  await must(admin.from("vehicle_odometer_entries").delete().eq("organization_id", companyId).in("vehicle_id", vehicleIds).eq("source", "manual").in("comment", MANUAL_COMMENTS).select("id"), "manual odometer clear");
  const odoPts = new Map<string, { t: number; km: number }[]>();
  for (const r of (await readAll<{ vehicle_id: string; odometer: number; recorded_at: string }>((from, to) =>
    admin.from("vehicle_odometer_entries").select("vehicle_id, odometer, recorded_at").in("vehicle_id", vehicleIds).is("voided_at", null).order("recorded_at").order("id").range(from, to),
  )).data) {
    const list = odoPts.get(r.vehicle_id) ?? [];
    list.push({ t: Date.parse(r.recorded_at), km: Number(r.odometer) });
    odoPts.set(r.vehicle_id, list);
  }
  const lineAt = (vid: string, ms: number): number => {
    const pts = odoPts.get(vid) ?? [];
    if (!pts.length) return 1000;
    if (ms <= pts[0].t) return pts[0].km;
    for (let i = 1; i < pts.length; i++) {
      if (ms <= pts[i].t) {
        const a = pts[i - 1];
        const b = pts[i];
        return Math.round(a.km + ((b.km - a.km) * (ms - a.t)) / Math.max(1, b.t - a.t));
      }
    }
    return pts[pts.length - 1].km;
  };
  const nextPointKm = (vid: string, ms: number): number => (odoPts.get(vid) ?? []).find((p) => p.t > ms)?.km ?? Infinity;

  // ───────────────────────── Планирование ─────────────────────────
  const specs: ActSpec[] = [];
  const spec = (s: ActSpec) => void specs.push(s);
  const horizon = ctx.D(-2);
  const earliest = ctx.D(-368);

  // 1. Базовые границы между водителями (у первой машины: Mihai → Ionuț → Mihai): возврат и выдача
  //    с тем же временем, что у закрепления. Границу ставим на ранний час: заправки базы с 06:00.
  for (const v of fleet) {
    const segs = segsOf(v.id);
    for (let i = 1; i < segs.length; i++) {
      const prev = segs[i - 1];
      const next = segs[i];
      if (prev.to === null) continue;
      const retDay = dayOf(prev.to);
      const issDay = dayOf(next.from);
      if (retDay < earliest) continue;
      prev.to = at(retDay, "15:00");
      next.from = at(issDay, "05:45");
      const a = { id: prev.emp, name: nameOf(prev.emp) };
      const b = { id: next.emp, name: nameOf(next.emp) };
      spec({
        key: `base:${v.id}:${i}:ret`,
        vehicle: v,
        at: prev.to,
        kind: "return",
        emp: a,
        reason: "reassignment",
        reasonNote: "",
        note: `Fahrerwechsel auf der Tour: ${a.name} gibt das Fahrzeug an der Basis ab, ${b.name} übernimmt am nächsten Morgen.`,
        odo: { mode: "line" },
        replacement: null,
        by: "stefan",
      });
      spec({
        key: `base:${v.id}:${i}:iss`,
        vehicle: v,
        at: next.from,
        kind: "issue",
        emp: b,
        reason: "reassignment",
        reasonNote: "",
        note: next.to !== null ? "Übernahme der Tour im Wechsel, Fahrzeug sauber und vollgetankt." : "Rückkehr auf das eigene Fahrzeug, Zustand unverändert.",
        odo: { mode: "park", extra: 0 },
        replacement: null,
        by: "stefan",
      });
    }
  }
  function nameOf(empId: string): string {
    return empRows.find((e) => e.id === empId)?.full_name ?? "—";
  }

  // 2. Замена на время мастерской: четыре ноги (старая → база, резервная → водителю, потом обратно).
  interface EventSpec {
    key: string;
    plate: string;
    around: number;
    wd: number;
    reason: "breakdown" | "accident" | "scheduled";
    note: string;
    shop: string;
  }
  const EVENTS: EventSpec[] = [
    { key: "insp2002", plate: "B-DT 2002", around: -21, wd: 2, reason: "scheduled", note: "Inspektion und Bremsenprüfung in der Vertragswerkstatt", shop: "Inspektion und Bremsenprüfung" },
    { key: "insp2003", plate: "B-DT 2003", around: -341, wd: 2, reason: "scheduled", note: "Jahresinspektion in der Vertragswerkstatt", shop: "Jahresinspektion" },
    { key: "brk2009", plate: "B-DT 2009", around: -319, wd: 2, reason: "breakdown", note: "Anlasser defekt, Fahrzeug morgens nicht angesprungen und abgeschleppt", shop: "Anlasser defekt" },
    { key: "chg2006", plate: "B-DT 2006", around: -352, wd: 2, reason: "breakdown", note: "Ladebuchse klemmt, Fahrzeug lädt nicht mehr, Elektrik-Werkstatt prüft", shop: "Ladebuchse defekt" },
    { key: "ac2001", plate: "B-DT 2001", around: -188, wd: 1, reason: "breakdown", note: "Klimaanlage ohne Kühlleistung, Instandsetzung in der Werkstatt", shop: "Klimaanlage defekt" },
    { key: "hu2007", plate: "B-DT 2007", around: -252, wd: 2, reason: "scheduled", note: "Hauptuntersuchung (HU) bei der Prüfstelle, Fahrzeug vorab gereinigt", shop: "Hauptuntersuchung (HU)" },
    { key: "acc2005", plate: "B-DT 2005", around: -300, wd: 3, reason: "accident", note: "Rangierschaden Heck, Stoßfänger wird in der Karosseriewerkstatt instand gesetzt", shop: "Karosserie: Stoßfänger hinten" },
    { key: "acc2008", plate: "B-DT 2008", around: -216, wd: 3, reason: "accident", note: "Parkschaden links, Karosseriearbeiten an Kotflügel und Fahrertür", shop: "Karosserie: Kotflügel, Fahrertür" },
    { key: "svc2011", plate: "B-DT 2011", around: -7, wd: 2, reason: "scheduled", note: "Ölwechsel und Inspektion in der Vertragswerkstatt", shop: "Ölwechsel und Inspektion" },
    { key: "brk2010", plate: "B-DT 2010", around: -62, wd: 2, reason: "breakdown", note: "Lichtmaschine defekt, Fahrzeug nach Pannendienst in die Werkstatt gebracht", shop: "Lichtmaschine defekt" },
  ];
  // Ремонт из базы с известными датами (done): его окно — окно замены.
  const baseRepair = repairRows.find((r) => r.status === "done" && r.kind === "repair" && r.started_at && r.finished_at);
  if (baseRepair) {
    const v = fleet.find((x) => x.id === baseRepair.vehicle_id);
    if (v) EVENTS.push({ key: "repair", plate: v.plate_number, around: -10, wd: 2, reason: "breakdown", note: `Werkstatt: ${baseRepair.description}`, shop: baseRepair.description });
  }
  const eventWindows = new Map<string, { plate: string; from: string; to: string; shop: string; note: string }>();
  for (const e of EVENTS) {
    const x = ctx.vehicle(e.plate);
    const exact = e.key === "repair" ? { s: dateIn(baseRepair!.started_at as string, tz), e: dateIn(baseRepair!.finished_at as string, tz) } : null;
    let start = nextWork(ctx.D(e.around), 1, true);
    for (let tries = 0; tries < 45; tries++, start = nextWork(start, 1)) {
      let end = start;
      for (let k = 1; k < e.wd; k++) end = nextWork(end, 1);
      if (exact) {
        start = exact.s;
        end = exact.e;
        if (!isWork(start) || !isWork(end)) break;
      }
      if (end > horizon || start < earliest) break;
      const t1 = at(start, "06:30");
      const t4 = at(end, "15:45");
      const seg = segsOf(x.id).find((s) => s.from <= t1 && (s.to ?? Infinity) >= t4);
      if (!seg) { if (exact) break; continue; }
      if (absentOn(seg.emp, start, end) || vehicleBusy(spare.id, t1 - 10 * MIN, t4 + 10 * MIN) || fuelBetween(x.id, start, end) || fuelBetween(spare.id, start, end)) { if (exact) break; continue; }
      const driver = { id: seg.emp, name: nameOf(seg.emp) };
      const t2 = at(start, "06:40");
      const t3 = at(end, "15:30");
      carve(x.id, t1, t4, null);
      addSeg(spare.id, { emp: seg.emp, from: t2, to: t3, comment: SPARE_COMMENT, assignedBy: seg.assignedBy });
      const rep = (from: string, to: string) => ({ fromPlate: from, toPlate: to });
      const base = { reason: e.reason, reasonNote: "", emp: driver, by: "stefan" as const };
      spec({ ...base, key: `ev:${e.key}:1`, vehicle: x, at: t1, kind: "return", note: e.note, odo: { mode: "line" }, replacement: rep(x.plate_number, spare.plate_number) });
      spec({ ...base, key: `ev:${e.key}:2`, vehicle: spare, at: t2, kind: "issue", note: "Ersatzfahrzeug für die Dauer der Reparatur, Zustand kontrolliert.", odo: { mode: "line" }, replacement: rep(x.plate_number, spare.plate_number) });
      spec({ ...base, key: `ev:${e.key}:3`, vehicle: spare, at: t3, kind: "return", note: "Ersatzfahrzeug zurück, Ladestand ausreichend.", odo: { mode: "line" }, replacement: rep(spare.plate_number, x.plate_number) });
      spec({ ...base, key: `ev:${e.key}:4`, vehicle: x, at: t4, kind: "issue", note: "Fahrzeug aus der Werkstatt zurück, Reparatur abgenommen.", odo: { mode: "park", extra: 6 }, replacement: rep(spare.plate_number, x.plate_number) });
      eventWindows.set(e.key, { plate: e.plate, from: start, to: end, shop: e.shop, note: e.note });
      break;
    }
  }

  // 3. Подмена на время отпуска: четыре ноги (возврат владельцем накануне, выдача подмене, потом обратно).
  const swapCandidates: { leave: (typeof leaves)[number]; v: YearVehicle }[] = [];
  const vanByHolder = (empId: string, ms: number) => fleet.find((v) => segsOf(v.id).some((s) => s.emp === empId && s.from <= ms && (s.to ?? Infinity) > ms));
  for (const l of leaves) {
    if (l.leave_type !== "vacation" || l.status !== "approved" || l.ends_on > ctx.D(-6) || l.starts_on < ctx.D(-350)) continue;
    const w1 = nextWork(l.starts_on, 1, true);
    if (w1 > l.ends_on) continue;
    const v = vanByHolder(l.employee_id, at(w1, "06:00"));
    if (v && v.id !== spare.id) swapCandidates.push({ leave: l, v });
  }
  const covers = ["F-12", "F-14", "F-15", "F-13"].map(person);
  const swapDone: { v: YearVehicle; h: Person; c: Person; from: string; to: string }[] = [];
  const pick = ctx.rand("acts:swap");
  const wantSwaps = 5;
  // Равномерно по году: сперва «опорные» отпуска (k-я седьмая часть списка), потом остальные — пока не наберётся.
  const sorted = [...swapCandidates].sort((a, b) => a.leave.starts_on.localeCompare(b.leave.starts_on));
  const anchors = Array.from({ length: wantSwaps }, (_, k) => Math.floor(((k + 0.5) * sorted.length) / wantSwaps));
  const attemptOrder = [...new Set([...anchors, ...sorted.map((_, i) => i)])];
  for (const i of attemptOrder) {
    if (swapDone.length >= wantSwaps) break;
    const { leave: l, v } = sorted[i];
    const w1 = nextWork(l.starts_on, 1, true);
    const w2 = nextWork(l.ends_on, -1, true);
    if (w2 < w1) continue;
    const prevW = nextWork(w1, -1);
    const nextW = nextWork(l.ends_on, 1);
    if (nextW > ctx.D(-1) || prevW < earliest) continue;
    const a1 = at(prevW, "17:00");
    const a2 = at(w1, "06:30");
    const a3 = at(w2, "17:30");
    const a4 = at(nextW, "05:50");
    const seg = segsOf(v.id).find((s) => s.emp === l.employee_id && s.from <= a1 && (s.to ?? Infinity) >= a4);
    if (!seg || sicks.some((s) => s.employee_id === l.employee_id && s.starts_on <= nextW && (s.ends_on ?? "9999-12-31") >= prevW)) continue;
    const order = [...covers].sort(() => pick() - 0.5);
    const cover = order.find((c) => {
      const since = employedSince.get(c.id);
      return since != null && since <= prevW && !absentOn(c.id, prevW, nextW) && !holdsAny(c.id, a1, a4);
    });
    if (!cover) continue;
    const home = { id: l.employee_id, name: nameOf(l.employee_id) };
    carve(v.id, a1, a4, null);
    // Две реальные ноги дома и две — подмены; машина между ними на базе.
    segsOf(v.id).push({ emp: cover.id, from: a2, to: a3, comment: COVER_COMMENT, assignedBy: seg.assignedBy });
    segsOf(v.id).sort((x, y) => x.from - y.from);
    const holiday = `Urlaub ${fmtDM(l.starts_on)}–${fmtDM(l.ends_on)}`;
    const tourNo = v.tour_id ? "der Tour" : "dem Fahrzeug";
    spec({ key: `sw:${v.id}:${l.starts_on}:1`, vehicle: v, at: a1, kind: "return", emp: home, reason: "other", reasonNote: holiday, note: `Fahrzeug vor dem Urlaub abgestellt, Rückgabe an der Basis.`, odo: { mode: "line" }, replacement: null, by: "stefan" });
    spec({ key: `sw:${v.id}:${l.starts_on}:2`, vehicle: v, at: a2, kind: "issue", emp: cover, reason: "reassignment", reasonNote: "", note: `Urlaubsvertretung für ${home.name} auf ${tourNo}.`, odo: { mode: "park", extra: 0 }, replacement: null, by: "stefan" });
    spec({ key: `sw:${v.id}:${l.starts_on}:3`, vehicle: v, at: a3, kind: "return", emp: cover, reason: "reassignment", reasonNote: "", note: "Vertretung beendet, Fahrzeug an der Basis abgestellt.", odo: { mode: "line" }, replacement: null, by: "stefan" });
    spec({ key: `sw:${v.id}:${l.starts_on}:4`, vehicle: v, at: a4, kind: "issue", emp: home, reason: "other", reasonNote: `Rückkehr aus dem Urlaub (${fmtDM(l.ends_on)})`, note: "Fahrzeug unverändert übernommen.", odo: { mode: "park", extra: 0 }, replacement: null, by: "stefan" });
    swapDone.push({ v, h: home, c: cover, from: l.starts_on, to: l.ends_on });
  }

  // ───────────────────────── Пробег актов ─────────────────────────
  specs.sort((a, b) => a.at - b.at || a.key.localeCompare(b.key));
  const lastKm = new Map<string, number>();
  for (const s of specs) {
    const prev = lastKm.get(s.vehicle.id) ?? 0;
    let km: number;
    if (s.odo.mode === "park") km = prev + s.odo.extra;
    else km = Math.max(lineAt(s.vehicle.id, s.at), prev + 25);
    km = Math.min(km, nextPointKm(s.vehicle.id, s.at) - 1);
    km = Math.max(km, prev);
    s.km = km;
    lastKm.set(s.vehicle.id, km);
  }

  // ───────────────────────── Файлы: подписи, фото, сцены ─────────────────────────
  // У каждого человека свой росчерк: две одинаковые подписи в акте читаются как заглушка.
  const sigWave = (name: string) => createHash("sha256").update(name).digest()[0] % SIGNATURE_VARIANTS;
  const sigCache = new Map<string, Buffer>();
  const sigPng = async (name: string) => {
    let b = sigCache.get(name);
    if (!b) sigCache.set(name, (b = await signaturePng(sigWave(name))));
    return b;
  };
  const uploadFile = async (bucket: string, path: string, body: Buffer, contentType: string) => {
    const { error } = await admin.storage.from(bucket).upload(path, body, { contentType, upsert: true });
    if (error) throw new Error(`demo year — upload ${bucket}/${path}: ${error.message}`);
  };
  const pool = async <T,>(items: T[], n: number, fn: (x: T) => Promise<void>) => {
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) await fn(items[i++]); }));
  };
  const shrink = async (buf: Buffer, width: number) => sharp(buf).rotate().resize({ width, withoutEnlargement: true }).jpeg({ quality: 70 }).toBuffer();

  // Сцены владельца: пока файлов нет — карточки без фото (ctx.asset вернёт null).
  const SCENE_KEYS = ["front", "rear", "left", "right", "dashboard", "cargo"] as const;
  const SCENE_NOTE: Record<(typeof SCENE_KEYS)[number], string> = {
    front: "Vorderansicht",
    rear: "Heckansicht",
    left: "Fahrerseite",
    right: "Beifahrerseite mit Schiebetür",
    dashboard: "Armaturenbrett: Kilometerstand und Tankanzeige",
    cargo: "Laderaum",
  };
  const scenePaths = new Map<(typeof SCENE_KEYS)[number], string>();
  const sceneBuf = new Map<string, Buffer>();
  for (const k of SCENE_KEYS) {
    const raw = await ctx.asset(`scenes/van-${k}.jpg`);
    if (!raw) continue;
    const small = await shrink(raw, 900);
    const path = `${companyId}/damage-marks/${ctx.id(`scene:${k}`)}.jpg`;
    await uploadFile("damage-photos", path, small, "image/jpeg");
    scenePaths.set(k, path);
    sceneBuf.set(path, small);
  }

  // ───────────────────────── Повреждения ─────────────────────────
  const dmg = await seedDamage();

  // ───────────────────────── Очистка прежних строк части ─────────────────────────
  const oldActs = (await readAll<{ id: string }>((from, to) =>
    admin.from("vehicle_handovers").select("id").eq("organization_id", companyId).order("id").range(from, to),
  )).data.map((r) => r.id);
  if (oldActs.length) {
    const sigPaths: string[] = [];
    for (let i = 0; i < oldActs.length; i += 100) {
      const chunk = oldActs.slice(i, i + 100);
      const sg = await must(admin.from("vehicle_handover_signatures").select("signature_path").in("handover_id", chunk), "old signatures");
      sigPaths.push(...(sg as { signature_path: string }[]).map((r) => r.signature_path));
    }
    if (sigPaths.length) for (let i = 0; i < sigPaths.length; i += 100) await admin.storage.from("signatures").remove(sigPaths.slice(i, i + 100));
    for (let i = 0; i < oldActs.length; i += 100) await admin.storage.from("reports").remove(oldActs.slice(i, i + 100).map((id) => `${companyId}/${id}.html`));
    for (let i = 0; i < oldActs.length; i += 100) await must(admin.from("vehicle_handovers").delete().in("id", oldActs.slice(i, i + 100)).select("id"), "old handovers clear");
  }
  await must(admin.from("vehicle_assignments").delete().in("vehicle_id", vehicleIds).select("id"), "assignments clear");
  await must(admin.from("vehicle_status_events").delete().eq("organization_id", companyId).or(`comment.like.${STATUS_WORKSHOP}%,comment.like.${STATUS_SPARE}%`).select("id"), "status events clear");

  // ───────────────────────── Запись актов ─────────────────────────
  const odoRows: Row[] = [];
  const handoverRows: Row[] = [];
  const sigRows: Row[] = [];
  const photoRows: Row[] = [];
  const traceRows: Row[] = [];
  const sigFiles: { path: string; name: string }[] = [];
  const idOf = (s: ActSpec) => ctx.id(`ho:${s.key}`);
  const rr = ctx.rand("acts:meta");
  const traceFrom = at(ctx.D(-130), "00:00");
  for (const s of specs) {
    const id = idOf(s);
    const submitted = Math.min(s.at, ctx.now.getTime() - 5 * MIN);
    const driverRole = s.kind === "issue" ? "driver_to" : "driver_from";
    handoverRows.push({
      id,
      organization_id: orgId,
      vehicle_id: s.vehicle.id,
      from_employee_id: s.kind === "return" ? s.emp.id : null,
      to_employee_id: s.kind === "issue" ? s.emp.id : null,
      odometer_km: s.km,
      reason: s.reason,
      reason_note: s.reasonNote || null,
      note: s.note,
      status: "submitted",
      created_by: userOf[s.by],
      created_at: iso(submitted - 7 * MIN),
      submitted_at: iso(submitted),
      fuel_percent: Math.round(35 + rr() * 60),
      fuel_liters: null,
      reading_source: "manual",
      telematics_fuel_percent: null,
      telematics_fuel_liters: null,
      telematics_at: null,
      telematics_fuel_used_liters: null,
      assignment_applied_at: iso(submitted),
      assignment_previous_employee_id: s.kind === "return" ? s.emp.id : null,
      assignment_reverted_at: null,
    });
    for (const [role, signer] of [[driverRole, s.emp.name], ["company", signerName[s.by]]] as const) {
      const path = `${orgId}/handover/${id}/${role}.png`;
      sigFiles.push({ path, name: signer });
      sigRows.push({
        organization_id: orgId,
        handover_id: id,
        role,
        signer_employee_id: role === "company" ? null : s.emp.id,
        signer_name: signer,
        signature_path: path,
        signed_at: iso(submitted + (role === "company" ? 2 * MIN : 0)),
      });
    }
    odoRows.push({
      organization_id: orgId,
      vehicle_id: s.vehicle.id,
      odometer: s.km,
      recorded_at: iso(submitted),
      recorded_by: userOf[s.by],
      comment: "",
      source: "handover",
      handover_id: id,
    });
    // След «откуда пробег» — у недавних актов (трекеры подключены не с первого дня).
    if (submitted >= traceFrom) {
      const roll = rr();
      traceRows.push({
        id: ctx.id(`trace:${s.key}`),
        organization_id: orgId,
        vehicle_id: s.vehicle.id,
        process: "handover",
        record_id: id,
        odometer: s.km,
        source: roll < 0.62 ? "telematics" : "manual",
        telematics_km: roll < 0.62 ? s.km : roll < 0.9 ? Math.max(1, (s.km as number) - 3 - Math.floor(rr() * 30)) : null,
        telematics_at: roll < 0.9 ? iso(submitted - 3 * MIN) : null,
        recorded_by: userOf[s.by],
        created_at: iso(submitted),
      });
    }
    // Фото акта: 2–4 сцены, приборная панель — всегда (на ней виден пробег и топливо).
    if (scenePaths.size) {
      const wanted = SCENE_KEYS.filter((k) => k === "dashboard" || rr() < (s.kind === "issue" ? 0.7 : 0.45)).filter((k) => scenePaths.has(k));
      wanted.forEach((k) => {
        photoRows.push({
          organization_id: orgId,
          handover_id: id,
          photo_path: scenePaths.get(k) as string,
          note: SCENE_NOTE[k],
          created_at: iso(submitted - 4 * MIN),
        });
      });
    }
  }
  await insertRows(admin, "vehicle_handovers", handoverRows, "handovers");
  await insertRows(admin, "vehicle_handover_signatures", sigRows, "handover signatures");
  if (photoRows.length) await insertRows(admin, "vehicle_handover_photos", photoRows, "handover photos");
  await insertRows(admin, "vehicle_odometer_entries", odoRows, "handover odometer");
  if (traceRows.length) await must(admin.from("odometer_reading_traces").upsert(traceRows, { onConflict: "id", ignoreDuplicates: true }), "odometer traces");
  await pool(sigFiles, 8, async (f) => uploadFile("signatures", f.path, await sigPng(f.name), "image/png"));

  // ── Журнал закреплений: пересобран по таймлайну ──
  const asgOut: Row[] = [];
  for (const v of fleet) {
    for (const s of segsOf(v.id)) {
      if (s.to !== null && s.to <= s.from) continue;
      asgOut.push({
        id: ctx.id(`asg:${v.id}:${s.from}`),
        organization_id: orgId,
        vehicle_id: v.id,
        employee_id: s.emp,
        assigned_at: iso(s.from),
        released_at: s.to === null ? null : iso(s.to),
        assigned_by: s.assignedBy,
        comment: s.comment,
        start_known: true,
        end_known: true,
      });
    }
  }
  await insertRows(admin, "vehicle_assignments", asgOut, "assignments");

  // ── События статуса: Werkstatt и резерв в окнах замены ──
  const statusRows: Row[] = [];
  for (const w of eventWindows.values()) {
    const x = ctx.vehicle(w.plate);
    const from = at(w.from, "06:30");
    const to = at(w.to, "15:45");
    statusRows.push(
      { organization_id: orgId, vehicle_id: x.id, previous_status: "active", new_status: "in_maintenance", event_type: "manual", actor_id: userOf.stefan, comment: `${STATUS_WORKSHOP} ${w.shop}`, created_at: iso(from + MIN) },
      { organization_id: orgId, vehicle_id: x.id, previous_status: "in_maintenance", new_status: "active", event_type: "manual", actor_id: userOf.stefan, comment: `${STATUS_WORKSHOP} Reparatur abgeschlossen`, created_at: iso(to + MIN) },
      { organization_id: orgId, vehicle_id: spare.id, previous_status: "at_base", new_status: "active", event_type: "manual", actor_id: userOf.stefan, comment: `${STATUS_SPARE} für ${w.plate}`, created_at: iso(from + 12 * MIN) },
      { organization_id: orgId, vehicle_id: spare.id, previous_status: "active", new_status: "at_base", event_type: "manual", actor_id: userOf.stefan, comment: `${STATUS_SPARE} zurück an der Basis`, created_at: iso(to - 10 * MIN) },
    );
  }
  if (statusRows.length) await insertRows(admin, "vehicle_status_events", statusRows, "status events");

  // ── Точки пробега: трекер (раз в две недели, шесть машин) и ручные записи ──
  const extraOdo: Row[] = [];
  // Точки трекера и ручные не ставим в дни актов и в окна мастерской: машина там стояла, и точка
  // «по линии» оказалась бы выше пробега акта (журнал пошёл бы вниз).
  const blocked = new Set<string>();
  for (const s of specs) blocked.add(`${s.vehicle.id}|${dayOf(s.at)}`);
  for (const w of eventWindows.values()) {
    const x = ctx.vehicle(w.plate);
    for (let d = w.from; d <= w.to; d = addDaysIso(d, 1)) blocked.add(`${x.id}|${d}`);
  }
  const rp = ctx.rand("acts:odo");
  const trackerVans = fleet.filter((v) => v.fuel_type !== "electric" && v.assigned_employee_id).slice(0, 6);
  for (const v of trackerVans) {
    for (let back = 118 + Math.floor(rp() * 6); back > 4; back -= 14) {
      const day = nextWork(ctx.D(-back), 1, true);
      const when = at(day, "05:" + String(10 + Math.floor(rp() * 40)).padStart(2, "0"));
      if (when > ctx.now.getTime() - 3 * 3_600_000 || blocked.has(`${v.id}|${day}`)) continue;
      extraOdo.push({ organization_id: orgId, vehicle_id: v.id, odometer: lineAt(v.id, when), recorded_at: iso(when), recorded_by: null, comment: "", source: "telematics", handover_id: null });
    }
  }
  fleet.forEach((v, i) => {
    for (const [k, back] of [[0, 40 + ((i * 29) % 80)], [1, 150 + ((i * 41) % 170)]] as const) {
      const day = nextWork(ctx.D(-back), 1, true);
      if (blocked.has(`${v.id}|${day}`)) continue;
      const when = at(day, "16:" + String(10 + ((i * 7 + k * 13) % 40)).padStart(2, "0"));
      extraOdo.push({
        organization_id: orgId,
        vehicle_id: v.id,
        odometer: lineAt(v.id, when),
        recorded_at: iso(when),
        recorded_by: userOf.stefan,
        comment: MANUAL_COMMENTS[(i + k) % MANUAL_COMMENTS.length],
        source: "manual",
        handover_id: null,
      });
    }
  });
  if (extraOdo.length) await insertRows(admin, "vehicle_odometer_entries", extraOdo, "extra odometer");

  // ───────────────────────── Снимки актов ─────────────────────────
  const snapshots = await buildSnapshots();

  // ───────────────────────── Задачи по машинам ─────────────────────────
  const tasks = await seedTasks();

  const byReason: Record<string, number> = {};
  for (const s of specs) byReason[`handover ${s.kind} · ${s.reason}`] = (byReason[`handover ${s.kind} · ${s.reason}`] ?? 0) + 1;
  return {
    rows: {
      vehicle_handovers: handoverRows.length,
      vehicle_handover_signatures: sigRows.length,
      vehicle_handover_photos: photoRows.length,
      handover_report_snapshots: snapshots,
      vehicle_assignments: asgOut.length,
      vehicle_odometer_entries: odoRows.length + extraOdo.length,
      odometer_reading_traces: traceRows.length,
      vehicle_status_events: statusRows.length,
      ...dmg.rows,
      vehicle_tasks: tasks.total,
    },
    statuses: { ...byReason, ...dmg.statuses, ...tasks.statuses },
    notes: [
      `Замены на время ремонта: ${[...eventWindows.entries()].map(([k, w]) => `${k} ${w.plate} ${w.from}…${w.to}`).join("; ")}`,
      `Подмены на время отпуска: ${swapDone.map((s) => `${plateOf.get(s.v.id)} ${s.h.name}→${s.c.name} ${s.from}…${s.to}`).join("; ")}`,
      scenePaths.size ? `Фото сцен: ${scenePaths.size} из 6 в актах` : "Фото сцен (scenes/van-*.jpg, damage-*.jpg) пока нет — акты и метки без фото",
    ],
  };

  // ═════════════════════════ Внутренние блоки ═════════════════════════

  /** Центр панели схемы: точки и линии метки ложатся внутрь детали, а не на край картинки. */
  function panelCenter(view: VehicleView, zoneId: string): { cx: number; cy: number; label: string } {
    const { data, mirrored } = sketchForView(view);
    const panel = data.panels.find((p) => p.id === zoneId);
    if (!panel) throw new Error(`demo year: зоны «${zoneId}» нет на виде ${view}`);
    const s = panel.shape;
    let xs: number[] = [];
    let ys: number[] = [];
    if (s.kind === "rect") {
      xs = [s.x, s.x + s.w];
      ys = [s.y, s.y + s.h];
    } else if (s.kind === "circle") {
      xs = [s.cx - s.r, s.cx + s.r];
      ys = [s.cy - s.r, s.cy + s.r];
    } else {
      const tokens = s.d.match(/[A-Za-z]|-?\d+(?:\.\d+)?/g) ?? [];
      let cmd = "";
      for (let i = 0; i < tokens.length; ) {
        if (/[A-Za-z]/.test(tokens[i])) { cmd = tokens[i++]; continue; }
        const take = cmd === "A" ? 7 : cmd === "Q" ? 4 : 2;
        const nums = tokens.slice(i, i + take).map(Number);
        i += take;
        if (cmd === "Z" || nums.length < 2) continue;
        xs.push(nums[nums.length - 2]);
        ys.push(nums[nums.length - 1]);
      }
    }
    const width = Number(data.viewBox.split(" ")[2]);
    let cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    if (mirrored) cx = width - cx;
    return { cx: Math.round(cx), cy: Math.round(cy), label: t("de", panel.labelKey) };
  }

  interface MarkSpec {
    view: VehicleView;
    zone: string;
    type: DamageType;
    severity: "light" | "medium" | "severe";
    kind: MarkKind;
    comment: string;
    dx?: number;
    dy?: number;
    photo?: string;
    repaired?: "repaired" | "replaced";
  }
  interface InspSpec {
    key: string;
    plate: string;
    /** День осмотра: смещение назад или привязка к окну замены (ремонт закрывает отметки в конце окна). */
    back: number;
    time: string;
    kind: "full" | "light";
    culprit: string | null;
    /** Кто расписался как водитель, если он не виновник (лёгкий осмотр с виной третьего лица). */
    signer?: string;
    culpritNote: string;
    estimate: number | null;
    estimateNote: string | null;
    marks: MarkSpec[];
    repair?: { back?: number; event?: string; note: string; cost: number };
    completion?: { fault: "ours" | "third_party" | "unknown"; culprit: string | null; note: string; estimate: number | null; estimateNote: string | null; party?: { name: string; plate: string; insurer: string } };
  }

  async function seedDamage(): Promise<{ rows: Record<string, number>; statuses: Record<string, number> }> {
    const SHOP = "Karosseriebau Hoffmann GmbH";
    const INSPECTIONS: InspSpec[] = [
      { key: "d2005", plate: "B-DT 2005", back: 332, time: "10:20", kind: "full", culprit: "F-05", culpritNote: "Beim Rückwärtsrangieren an der Laderampe gegen den Poller gefahren, Fahrer hat es selbst gemeldet.", estimate: 420, estimateNote: `Kostenvoranschlag ${SHOP}: Stoßfänger ausbeulen und lackieren.`, marks: [
        { view: "rear", zone: "bumper-rear", type: "dent", severity: "medium", kind: "point", comment: "Delle links neben dem Kennzeichen", photo: "scenes/damage-dent-bumper.jpg", repaired: "repaired" },
        { view: "rear", zone: "taillight-right", type: "other", severity: "light", kind: "zone", comment: "Rücklicht-Abdeckung gesprungen", repaired: "replaced" },
      ], repair: { event: "acc2005", note: `Stoßfänger ausgebeult und lackiert, Rücklicht-Abdeckung ersetzt (${SHOP}).`, cost: 465 } },
      { key: "d2008", plate: "B-DT 2008", back: 222, time: "09:40", kind: "full", culprit: null, culpritNote: "Verursacher unbekannt: Schaden über Nacht auf dem Parkplatz entstanden, Fahrer hat ihn morgens bei der Abfahrtkontrolle entdeckt.", estimate: 310, estimateNote: `Kostenvoranschlag ${SHOP}: Kotflügel und Fahrertür lackieren.`, marks: [
        { view: "left", zone: "door-front", type: "scratch", severity: "medium", kind: "line", comment: "Langer Kratzer in Griffhöhe", photo: "scenes/damage-scratch-door.jpg", repaired: "repaired" },
        { view: "left", zone: "fender-front", type: "dent", severity: "light", kind: "point", comment: "Kleine Delle am Kotflügel", repaired: "repaired" },
      ], repair: { event: "acc2008", note: `Kotflügel und Fahrertür gerichtet und lackiert (${SHOP}).`, cost: 340 } },
      { key: "d2002a", plate: "B-DT 2002", back: 240, time: "11:05", kind: "full", culprit: null, culpritNote: "Beim Parken beschädigt, Verursacher unbekannt. Fahrerin hat den Schaden morgens bemerkt.", estimate: 280, estimateNote: "Schätzung Werkstatt: Schiebetür lackieren, Stoßfänger ausbeulen.", marks: [
        { view: "right", zone: "door-sliding", type: "scratch", severity: "light", kind: "line", comment: "Kratzer an der Schiebetür, lackiert noch nicht", photo: "scenes/damage-scratch-door.jpg" },
        { view: "front", zone: "bumper-front", type: "dent", severity: "medium", kind: "point", comment: "Delle im vorderen Stoßfänger", photo: "scenes/damage-dent-bumper.jpg", repaired: "repaired" },
      ], repair: { back: 206, note: "Stoßfänger vorn ausgebeult und lackiert, Schiebetür bleibt zurückgestellt (nur Kratzer, kein Rost).", cost: 230 } },
      { key: "d2002b", plate: "B-DT 2002", back: 130, time: "08:55", kind: "full", culprit: null, culpritNote: "Steinschlag auf der A10, kein Verursacher.", estimate: 190, estimateNote: "Scheibenreparatur beim Glasservice, Termin steht aus.", marks: [
        { view: "front", zone: "windshield", type: "chip", severity: "light", kind: "point", comment: "Steinschlag Fahrerseite, Durchmesser ca. 5 mm", photo: "scenes/damage-windshield.jpg" },
      ] },
      { key: "d2002c", plate: "B-DT 2002", back: 75, time: "14:10", kind: "full", culprit: null, culpritNote: "Außenspiegel beim Abbiegen gestreift, Verursacher nicht feststellbar.", estimate: 95, estimateNote: "Spiegelgehäuse neu lackieren.", marks: [
        { view: "front", zone: "mirror-right", type: "scratch", severity: "light", kind: "zone", comment: "Gehäuse zerkratzt, Spiegelglas heil", photo: "scenes/damage-mirror.jpg" },
      ] },
      { key: "d2001", plate: "B-DT 2001", back: 200, time: "13:30", kind: "full", culprit: "F-13", culpritNote: "Beim Einfahren in die Tiefgarage an der Wand entlanggeschrammt, Fahrer hat sofort gemeldet.", estimate: 350, estimateNote: `Kostenvoranschlag ${SHOP}: Schiebetür lackieren, Seitenwand polieren.`, marks: [
        { view: "right", zone: "door-sliding", type: "scratch", severity: "medium", kind: "line", comment: "Kratzer über die ganze Schiebetür", photo: "scenes/damage-scratch-door.jpg", repaired: "repaired" },
        { view: "right", zone: "panel-rear", type: "scratch", severity: "light", kind: "point", comment: "Leichter Kratzer an der Seitenwand hinten" },
      ], repair: { back: 170, note: `Schiebetür lackiert (${SHOP}); Kratzer an der Seitenwand bleibt vorerst offen.`, cost: 295 } },
      { key: "d2007", plate: "B-DT 2007", back: 150, time: "10:45", kind: "full", culprit: null, culpritNote: "Fremdverschulden: Lieferwagen hat den Spiegel beim Abbiegen gestreift, Kennzeichen nicht notiert.", estimate: 520, estimateNote: "Spiegel samt Glas und Gehäuse ersetzen, Preis laut Teiledienst.", marks: [
        { view: "front", zone: "mirror-left", type: "other", severity: "severe", kind: "zone", comment: "Spiegelgehäuse abgebrochen", photo: "scenes/damage-mirror.jpg", repaired: "replaced" },
      ], repair: { back: 140, note: "Außenspiegel links komplett ersetzt.", cost: 610 } },
      { key: "d2009", plate: "B-DT 2009", back: 100, time: "15:20", kind: "full", culprit: "F-09", culpritNote: "Beim Wenden gegen den Bordstein gefahren, Fahrer hat es selbst gemeldet.", estimate: 640, estimateNote: "Kostenvoranschlag Reifendienst: Felge instand setzen oder tauschen.", marks: [
        { view: "left", zone: "wheel-front", type: "dent", severity: "medium", kind: "point", comment: "Felge vorn verbogen, Reifenflanke angescheuert", photo: "scenes/damage-wheel-arch.jpg", repaired: "replaced" },
      ], repair: { back: 82, note: "Felge und Reifen vorn links ersetzt, Spur eingestellt.", cost: 590 } },
      { key: "d2006", plate: "B-DT 2006", back: 190, time: "12:15", kind: "full", culprit: "F-06", culpritNote: "Beim Rangieren am Depot an die Ladesäule gestoßen.", estimate: 210, estimateNote: "Schätzung Werkstatt: Tür ausbeulen.", marks: [
        { view: "rear", zone: "door-rear-left", type: "dent", severity: "light", kind: "point", comment: "Kleine Delle in der linken Hecktür", repaired: "repaired" },
      ], repair: { back: 176, note: "Delle ohne Lackschaden ausgedrückt (Smart-Repair).", cost: 180 } },
      // «Лёгкие» осмотры из мастера замены: подпись одного водителя. Первый ждёт дозаполнения, второй — дозаполнен.
      { key: "l2010", plate: "B-DT 2010", back: 44, time: "06:50", kind: "light", culprit: null, culpritNote: "", estimate: null, estimateNote: null, marks: [
        { view: "front", zone: "hood", type: "chip", severity: "light", kind: "point", comment: "Steinschlag auf der Motorhaube, neu bei der Übernahme" },
      ] },
      { key: "l2011", plate: "B-DT 2011", back: 58, time: "07:05", kind: "light", culprit: null, signer: "F-11", culpritNote: "", estimate: null, estimateNote: null, marks: [
        { view: "rear", zone: "bumper-rear", type: "dent", severity: "medium", kind: "point", comment: "Auffahrunfall an der Ampel, Delle im Heckstoßfänger", photo: "scenes/damage-dent-bumper.jpg" },
      ], completion: { fault: "third_party", culprit: null, note: "Fremdverschulden: ein Pkw ist auf unser stehendes Fahrzeug aufgefahren, Daten ausgetauscht.", estimate: 380, estimateNote: "Gutachten der gegnerischen Versicherung angefordert.", party: { name: "Heinrich Bau GmbH", plate: "B-XK 4471", insurer: "Nordstern Versicherung AG" } } },
      { key: "d2004", plate: "B-DT 2004", back: 26, time: "09:10", kind: "full", culprit: null, culpritNote: "Verursacher unbekannt, Kratzer wurde beim Wechsel der Fahrzeugpapiere bemerkt.", estimate: 150, estimateNote: "Politur und Lackstift, kein Werkstatttermin nötig.", marks: [
        { view: "left", zone: "door-front", type: "scratch", severity: "light", kind: "line", comment: "Kratzer an der Fahrertür", photo: "scenes/damage-scratch-door.jpg" },
      ] },
    ];
    const clearIds = INSPECTIONS.map((i) => ctx.id(`insp:${i.key}`));
    // Осмотры этой части: каскад уносит отметки, подписи и дозаполнения; ремонты и позиции — отдельно.
    const repIds = INSPECTIONS.filter((i) => i.repair).map((i) => ctx.id(`rep:${i.key}`));
    if (repIds.length) await must(admin.from("vehicle_damage_repairs").delete().in("id", repIds).select("id"), "damage repairs clear");
    await must(admin.from("vehicle_damage_inspections").delete().in("id", clearIds).select("id"), "damage inspections clear");

    const inspRows: Row[] = [];
    const markRows: Row[] = [];
    const sigR: Row[] = [];
    const compRows: Row[] = [];
    const repRows: Row[] = [];
    const itemRows: Row[] = [];
    const files: { path: string; name: string }[] = [];
    const photoFiles: { path: string; buf: Buffer }[] = [];
    const photoOfKey = new Map<string, string>();
    for (const key of new Set(INSPECTIONS.flatMap((i) => i.marks.map((m) => m.photo).filter(Boolean) as string[]))) {
      const raw = await ctx.asset(key);
      if (!raw) continue;
      const path = `${orgId}/damage-marks/${ctx.id(`dphoto:${key}`)}.jpg`;
      photoFiles.push({ path, buf: await shrink(raw, 1000) });
      photoOfKey.set(key, path);
    }
    const witnesses = ["F-01", "F-03", "F-07", "F-08", "F-10", "F-12"].map(person);
    let wi = 0;
    let open = 0;
    let closed = 0;
    let partial = 0;
    let needsCompletion = 0;

    for (const i of INSPECTIONS) {
      const v = ctx.vehicle(i.plate);
      const inspId = ctx.id(`insp:${i.key}`);
      const day = nextWork(ctx.D(-i.back), -1, true);
      const when = Math.min(at(day, i.time), ctx.now.getTime() - 30 * MIN);
      const culprit = i.culprit ? person(i.culprit) : null;
      const driverP = culprit ?? (i.signer ? person(i.signer) : v.assigned_employee_id ? { id: v.assigned_employee_id, name: nameOf(v.assigned_employee_id) } : person("F-12"));
      inspRows.push({
        id: inspId,
        organization_id: orgId,
        vehicle_id: v.id,
        created_by: userOf.stefan,
        status: "submitted",
        created_at: iso(when - 25 * MIN),
        submitted_at: iso(when),
        culprit_employee_id: culprit?.id ?? null,
        culprit_note: i.culpritNote || null,
        culprit_note_i18n: i.culpritNote ? { src: "de", de: i.culpritNote } : null,
        repair_cost_estimate: i.estimate,
        estimate_note: i.estimateNote,
        estimate_note_i18n: i.estimateNote ? { src: "de", de: i.estimateNote } : null,
        origin: "inspection",
      });
      const roles = i.kind === "full"
        ? [["driver", driverP.name, driverP.id, null], ["inspector", stefan.full_name, null, userOf.stefan], ["witness", witnesses[wi++ % witnesses.length].name, null, null]]
        : [["driver", driverP.name, driverP.id, null]];
      for (const [role, name, empId, userId] of roles as [string, string, string | null, string | null][]) {
        const path = `${orgId}/${inspId}/${role}.png`;
        files.push({ path, name });
        sigR.push({ organization_id: orgId, inspection_id: inspId, role, signer_employee_id: empId, signer_user_id: userId, signer_name: name, signature_path: path, signed_at: iso(when + (role === "driver" ? 0 : role === "inspector" ? 3 * MIN : 5 * MIN)) });
      }
      const markIds: string[] = [];
      i.marks.forEach((m, k) => {
        const c = panelCenter(m.view, m.zone);
        const markId = ctx.id(`mark:${i.key}:${k}`);
        markIds.push(markId);
        const points = m.kind === "zone" ? null : m.kind === "line" ? [{ x: c.cx - 26, y: c.cy + 4 }, { x: c.cx + 26, y: c.cy - 3 }] : [{ x: c.cx + (m.dx ?? 0), y: c.cy + (m.dy ?? 0) }];
        markRows.push({
          id: markId,
          organization_id: orgId,
          inspection_id: inspId,
          view: m.view,
          zone_id: m.zone,
          label: c.label,
          severity: m.severity,
          comment: m.comment,
          photo_url: m.photo ? (photoOfKey.get(m.photo) ?? null) : null,
          created_at: iso(when),
          damage_type: m.type,
          mark_kind: m.kind,
          points,
          source: "manual",
        });
      });
      if (i.completion) {
        const c = i.completion;
        const cu = c.culprit ? person(c.culprit) : null;
        compRows.push({
          id: ctx.id(`comp:${i.key}`),
          organization_id: orgId,
          inspection_id: inspId,
          culprit_employee_id: cu?.id ?? null,
          culprit_note: c.note,
          culprit_note_i18n: { src: "de", de: c.note },
          repair_cost_estimate: c.estimate,
          estimate_note: c.estimateNote,
          estimate_note_i18n: c.estimateNote ? { src: "de", de: c.estimateNote } : null,
          created_by: userOf.stefan,
          created_at: iso(when + 6 * 3_600_000),
          fault: c.fault,
          other_party_name: c.party?.name ?? "",
          other_party_plate: c.party?.plate ?? "",
          other_party_insurer: c.party?.insurer ?? "",
        });
      } else if (i.kind === "light") needsCompletion++;
      if (i.repair) {
        const win = i.repair.event ? eventWindows.get(i.repair.event) : null;
        const repDay = win ? win.to : nextWork(ctx.D(-(i.repair.back ?? Math.max(3, i.back - 14))), -1, true);
        const repId = ctx.id(`rep:${i.key}`);
        const repAt = Math.min(at(repDay, "14:30"), ctx.now.getTime() - 30 * MIN);
        const fixed = i.marks.map((m, k) => ({ m, id: markIds[k] })).filter((x) => x.m.repaired);
        repRows.push({
          id: repId,
          organization_id: orgId,
          vehicle_id: v.id,
          created_by: userOf.stefan,
          note: i.repair.note,
          repaired_at: dateIn(iso(repAt), tz),
          created_at: iso(repAt),
          actual_cost: i.repair.cost,
          note_i18n: { src: "de", de: i.repair.note },
        });
        for (const f of fixed) itemRows.push({ id: ctx.id(`ritem:${f.id}`), organization_id: orgId, repair_id: repId, mark_id: f.id, resolution: f.m.repaired, created_at: iso(repAt) });
        closed += fixed.length;
        open += i.marks.length - fixed.length;
        if (fixed.length && fixed.length < i.marks.length) partial++;
      } else open += i.marks.length;
    }
    // Осмотр обязан быть подписан до submitted: подписи и отметки — после строки осмотра, до повторного чтения.
    await insertRows(admin, "vehicle_damage_inspections", inspRows, "damage inspections");
    await insertRows(admin, "vehicle_damage_marks", markRows, "damage marks");
    await insertRows(admin, "vehicle_damage_signatures", sigR, "damage signatures");
    if (compRows.length) await insertRows(admin, "vehicle_damage_inspection_completions", compRows, "damage completions");
    if (repRows.length) await insertRows(admin, "vehicle_damage_repairs", repRows, "damage repairs");
    if (itemRows.length) await insertRows(admin, "vehicle_damage_repair_items", itemRows, "damage repair items");
    await pool(files, 8, async (f) => uploadFile("signatures", f.path, await sigPng(f.name), "image/png"));
    for (const f of photoFiles) await uploadFile("damage-photos", f.path, f.buf, "image/jpeg");
    // Фото сцен для актов нужны и в карточке отчёта: словарь путей уже загружен выше.
    return {
      rows: { vehicle_damage_inspections: inspRows.length, vehicle_damage_marks: markRows.length, vehicle_damage_signatures: sigR.length, vehicle_damage_inspection_completions: compRows.length, vehicle_damage_repairs: repRows.length, vehicle_damage_repair_items: itemRows.length },
      statuses: { "damage marks · открыто (+4 из базового осмотра B-DT 2003)": open, "damage marks · закрыто ремонтом": closed, "damage inspections · ремонт закрыл часть отметок": partial, "damage inspections · «лёгкие», ждут дозаполнения": needsCompletion },
    };
  }

  async function buildSnapshots(): Promise<number> {
    // Все локации фирмы: базовый засев кладёт акт ещё и в Potsdam.
    const orgs = (await must(admin.from("organizations").select("id, name, timezone, parent_id").or(`id.eq.${companyId},parent_id.eq.${companyId}`), "orgs")) as { id: string; name: string; timezone: string | null }[];
    const orgIds = orgs.map((o) => o.id);
    const acts = (await readAll<{ id: string; organization_id: string; vehicle_id: string; from_employee_id: string | null; to_employee_id: string | null; odometer_km: number; note: string | null; reason: string; reason_note: string | null; submitted_at: string; created_by: string | null }>((from, to) =>
      admin.from("vehicle_handovers").select("id, organization_id, vehicle_id, from_employee_id, to_employee_id, odometer_km, note, reason, reason_note, submitted_at, created_by").in("organization_id", orgIds).eq("status", "submitted").order("submitted_at").order("id").range(from, to),
    )).data;
    const hashed = new Set((await readAll<{ handover_id: string }>((from, to) =>
      admin.from("vehicle_handover_report_hashes").select("handover_id").in("organization_id", orgIds).order("id").range(from, to),
    )).data.map((h) => h.handover_id));
    const pending = acts.filter((a) => !hashed.has(a.id));
    if (!pending.length) return 0;

    const vehicles = (await must(admin.from("vehicles").select("id, plate_number, make, model").in("organization_id", orgIds).limit(500), "vehicles")) as { id: string; plate_number: string; make: string | null; model: string | null }[];
    const people = (await must(admin.from("employees").select("id, full_name").in("organization_id", orgIds).limit(1000), "people")) as { id: string; full_name: string }[];
    const profiles = (await must(admin.from("profiles").select("id, full_name").in("id", [...new Set(pending.map((a) => a.created_by).filter(Boolean))] as string[]), "profiles")) as { id: string; full_name: string }[];
    const sigs = await readAll<{ handover_id: string; role: string; signer_name: string; signature_path: string; signed_at: string }>((from, to) =>
      admin.from("vehicle_handover_signatures").select("handover_id, role, signer_name, signature_path, signed_at").in("organization_id", orgIds).order("handover_id").order("role").range(from, to),
    );
    const photos = await readAll<{ handover_id: string; photo_path: string }>((from, to) =>
      admin.from("vehicle_handover_photos").select("handover_id, photo_path").in("organization_id", orgIds).order("created_at").order("id").range(from, to),
    );
    const insp = await readAll<{ vehicle_id: string; submitted_at: string; marks: { id: string; view: string; zone_id: string; label: string; damage_type: string | null; mark_kind: string; points: unknown }[] }>((from, to) =>
      admin.from("vehicle_damage_inspections").select("vehicle_id, submitted_at, marks:vehicle_damage_marks(id, view, zone_id, label, damage_type, mark_kind, points)").in("organization_id", orgIds).eq("status", "submitted").order("submitted_at").order("id").range(from, to),
    );
    const repairs = await readAll<{ created_at: string; items: { mark_id: string }[] }>((from, to) =>
      admin.from("vehicle_damage_repairs").select("created_at, items:vehicle_damage_repair_items(mark_id)").in("organization_id", orgIds).order("created_at").order("id").range(from, to),
    );
    const closedAt = new Map<string, number>();
    for (const r of repairs.data) for (const it of r.items ?? []) closedAt.set(it.mark_id, Date.parse(r.created_at));
    const traces = (await readAll<{ record_id: string; source: string; telematics_km: number | null; telematics_at: string | null }>((from, to) =>
      admin.from("odometer_reading_traces").select("record_id, source, telematics_km, telematics_at").eq("process", "handover").in("organization_id", orgIds).order("created_at").order("id").range(from, to),
    )).data;
    const traceOf = new Map(traces.map((r) => [r.record_id, r]));
    const replacementOf = new Map(specs.map((s) => [idOf(s), s.replacement]));
    const photoUrlCache = new Map<string, string>();
    const dataUrlOf = async (path: string) => {
      let url = photoUrlCache.get(path);
      if (url) return url;
      const buf = sceneBuf.get(path) ?? Buffer.from(await ((await admin.storage.from("damage-photos").download(path)).data as Blob).arrayBuffer());
      photoUrlCache.set(path, (url = `data:image/jpeg;base64,${buf.toString("base64")}`));
      return url;
    };

    let count = 0;
    await pool(pending, 6, async (act) => {
      const org = orgs.find((o) => o.id === act.organization_id) as { id: string; name: string; timezone: string | null };
      const van = vehicles.find((v) => v.id === act.vehicle_id);
      if (!van) return;
      const when = new Date(act.submitted_at);
      const dateStr = orgDateStr(REPORT_LOCALE, org.timezone, when);
      const own = sigs.data.filter((x) => x.handover_id === act.id);
      const signatures: { name: string; dataUrl: string; signedAtStr: string; roleKey: string }[] = [];
      for (const sg of [...own.filter((x) => x.role !== "company"), ...own.filter((x) => x.role === "company")]) {
        const { data: blob } = await admin.storage.from("signatures").download(sg.signature_path);
        if (!blob) continue;
        signatures.push({
          name: sg.signer_name,
          dataUrl: `data:image/png;base64,${Buffer.from(await blob.arrayBuffer()).toString("base64")}`,
          signedAtStr: orgDateStr(REPORT_LOCALE, org.timezone, new Date(sg.signed_at)),
          roleKey: sg.role === "company" ? "handoverRoleCompany" : "handoverRoleDriver",
        });
      }
      const driverId = act.to_employee_id ?? act.from_employee_id;
      const openMarks: DamageMark[] = insp.data
        .filter((i) => i.vehicle_id === act.vehicle_id && Date.parse(i.submitted_at) <= when.getTime())
        .flatMap((i) => i.marks ?? [])
        .filter((m) => (closedAt.get(m.id) ?? Infinity) > when.getTime())
        .map((m) => ({ view: m.view as VehicleView, zoneId: m.zone_id, label: m.label, damageType: (m.damage_type as DamageType | null) ?? null, markKind: m.mark_kind as MarkKind, points: (m.points as { x: number; y: number }[] | null) ?? null }));
      const reportPhotos = [];
      let num = 1;
      for (const p of photos.data.filter((x) => x.handover_id === act.id)) reportPhotos.push({ num: num++, dataUrl: await dataUrlOf(p.photo_path) });
      const tr = traceOf.get(act.id);
      const file = buildHandoverReportFile(REPORT_LOCALE, {
        orgName: org.name,
        dateStr,
        kind: act.to_employee_id ? "issue" : "return",
        plate: van.plate_number,
        vehicleName: [van.make, van.model].filter(Boolean).join(" ").trim() || null,
        driverName: people.find((e) => e.id === driverId)?.full_name ?? "—",
        performedByName: profiles.find((p) => p.id === act.created_by)?.full_name ?? "—",
        reason: act.reason as "breakdown",
        reasonNote: act.reason_note,
        odometerKm: act.odometer_km,
        ...(tr ? { odometerTrace: { source: tr.source as "telematics" | "manual", telematicsKm: tr.telematics_km, telematicsAt: tr.telematics_at } } : {}),
        note: act.note || null,
        openMarks,
        photos: reportPhotos,
        replacement: replacementOf.get(act.id) ?? null,
        signatures,
        sessionId: act.id,
      });
      const body = Buffer.from(file.html, "utf8");
      await uploadFile("reports", `${act.organization_id}/${act.id}.html`, body, "text/html; charset=utf-8");
      await must(admin.from("vehicle_handover_report_hashes").insert({ organization_id: act.organization_id, handover_id: act.id, report_html_sha256: createHash("sha256").update(body).digest("hex") }), "report hash");
      count++;
    });
    return count;
  }

  async function seedTasks(): Promise<{ total: number; statuses: Record<string, number> }> {
    const members = (await must(admin.from("organization_members").select("id, user_id").eq("organization_id", companyId), "members")) as { id: string; user_id: string }[];
    const memberOf = (userId: string) => members.find((m) => m.user_id === userId)?.id ?? null;
    const stefanMember = memberOf(userOf.stefan);
    const thomasMember = memberOf(userOf.thomas);
    // Открытых задач немного (6 + одна основы): каждая открытая — строка в ленте напоминаний,
    // и с двенадцатью «скоро» лента читалась как «программа ругается» (qa:demo, 10.11).
    // [plate, key, title, type, due (дни от сегодня), done?, описание]
    type T = [string, string, string, "tires" | "cleaning" | "inspection_prep" | "document" | "other", number, boolean, string];
    const LIST: T[] = [
      ["B-DT 2001", "t1a", "Winterreifen aufziehen", "tires", -17, true, "Satz im Lager Regal 3, Wechsel in der Vertragswerkstatt."],
      ["B-DT 2001", "t1b", "Warndreieck und Verbandkasten prüfen", "other", 9, false, "Ablaufdatum Verbandkasten kontrollieren, ggf. neuen bestellen."],
      ["B-DT 2002", "t2a", "Kratzer Schiebetür lackieren lassen", "other", 24, false, "Angebot der Karosseriewerkstatt liegt vor, Termin vereinbaren."],
      ["B-DT 2002", "t2b", "Innenreinigung und Laderaum auswischen", "cleaning", -52, true, ""],
      ["B-DT 2002", "t2c", "Scheibenreparatur Steinschlag", "other", 4, false, "Glasservice hat Termin angeboten, Fahrer vorher informieren."],
      ["B-DT 2003", "t3a", "Fahrzeugschein-Kopie ins Handschuhfach legen", "document", -118, true, ""],
      ["B-DT 2003", "t3b", "Schaden Schiebetür dokumentieren und Kostenvoranschlag einholen", "other", -9, false, "Offen seit dem Schadensprotokoll, Voranschlag fehlt noch."],
      ["B-DT 2004", "t4a", "Kupplung: Termin in der Werkstatt bestätigen", "other", 3, false, "Werkstatt hat Teile bestellt, Rückruf zur Fertigstellung abwarten."],
      ["B-DT 2004", "t4b", "Reifen vorn prüfen (Profiltiefe)", "tires", -73, true, "Profil vorn 4,5 mm, kein Wechsel nötig."],
      ["B-DT 2005", "t5a", "Fahrzeugpapiere für die HU zusammenstellen", "inspection_prep", -20, true, "Zulassung, letzter Prüfbericht, Wartungsnachweise liegen in der Mappe."],
      ["B-DT 2005", "t5b", "Sommerreifen einlagern", "tires", -204, true, ""],
      ["B-DT 2006", "t6a", "Ladekabel auf Beschädigungen prüfen", "other", -34, true, "Kabel ohne Befund."],
      ["B-DT 2006", "t6b", "Ladekarte im Fahrzeug hinterlegen", "document", -12, true, ""],
      ["B-DT 2007", "t7a", "Dachträger prüfen und festziehen", "other", -23, true, "Fahrer meldete Klappern ab 80 km/h — zwei Schrauben nachgezogen."],
      ["B-DT 2007", "t7b", "Feuerlöscher: Prüfplakette erneuern", "inspection_prep", -150, true, ""],
      ["B-DT 2008", "t8a", "Innenraum-Grundreinigung nach Karosseriearbeiten", "cleaning", -208, true, ""],
      ["B-DT 2008", "t8b", "Reifendruck und Profil kontrollieren", "tires", -3, true, "Vor dem Wintereinsatz: alles im Soll."],
      ["B-DT 2009", "t9a", "Neue Felge vorn: Reifen auswuchten lassen", "tires", -79, true, ""],
      ["B-DT 2009", "t9b", "Kopie Zulassung für Zweitschlüssel-Mappe", "document", -10, true, ""],
      ["B-DT 2010", "t10a", "Lichtmaschine: Garantiefall bei der Werkstatt anmelden", "other", -55, true, "Rechnung eingereicht, Gutschrift erhalten."],
      ["B-DT 2010", "t10b", "Winterreifen aufziehen", "tires", 8, false, "Termin in der KW 46 vereinbart."],
      ["B-DT 2011", "t11a", "Schaden Heck: Unfallbericht an Versicherung senden", "document", -41, true, ""],
      ["B-DT 2011", "t11b", "Wischerblätter erneuern", "other", -5, true, ""],
      ["B-DT 2012", "t12a", "Ladestand und Ladekabel im Ersatzfahrzeug prüfen", "other", 2, false, "Monatliche Kontrolle des Ersatzfahrzeugs."],
      ["B-DT 2012", "t12b", "Innenreinigung nach Einsatz als Ersatzfahrzeug", "cleaning", -88, true, ""],
    ];
    const ids = LIST.map((x) => ctx.id(`task:${x[1]}`));
    await must(admin.from("vehicle_tasks").delete().in("id", ids).select("id"), "tasks clear");
    const rows: Row[] = LIST.map((x, i) => {
      const [plate, , title, type, due, done, description] = x;
      const dueDay = ctx.D(due);
      const dueWork = isWork(dueDay) ? dueDay : nextWork(dueDay, 1);
      const createdBack = done ? Math.abs(due) + 8 + (i % 6) : Math.max(2, Math.abs(due) > 40 ? 40 : Math.abs(due) + 5);
      return {
        id: ids[i],
        organization_id: orgId,
        vehicle_id: ctx.vehicle(plate).id,
        title,
        description,
        task_type: type,
        status: done ? "done" : "open",
        assigned_to: i % 5 === 0 ? thomasMember : stefanMember,
        due_date: dueWork,
        created_by: i % 5 === 0 ? userOf.thomas : userOf.stefan,
        done_at: done ? iso(Math.min(at(addDaysIso(dueWork, -1 - (i % 3)), "14:10"), ctx.now.getTime() - 30 * MIN)) : null,
        done_by: done ? userOf.stefan : null,
        created_at: iso(at(nextWork(ctx.D(-createdBack), 1, true), "09:15")),
        co_assigned_to: null,
      };
    });
    await insertRows(admin, "vehicle_tasks", rows, "vehicle tasks");
    const today = ctx.today;
    const statuses: Record<string, number> = { "tasks · сделано": 0, "tasks · открыто, срок не скоро": 0, "tasks · скоро срок (≤ 14 дн.)": 0, "tasks · просрочено": 0 };
    for (const r of rows) {
      if (r.status === "done") statuses["tasks · сделано"]++;
      else if ((r.due_date as string) < today) statuses["tasks · просрочено"]++;
      else if ((r.due_date as string) <= ctx.D(14)) statuses["tasks · скоро срок (≤ 14 дн.)"]++;
      else statuses["tasks · открыто, срок не скоро"]++;
    }
    return { total: rows.length, statuses };
  }
}
