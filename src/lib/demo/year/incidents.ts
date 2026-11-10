// src/lib/demo/year/incidents.ts — часть «год работы»: «Bußgelder» и «Unfälle».
//
// Заказ владельца 10.11: «должны быть все статусы, чтобы человек видел, что он сможет здесь
// отслеживать». База давала 3 штрафа (все оплачены) и 2 ДТП (оба закрыты) — раздел читался как
// «вести нечего». Здесь за год: ~36 штрафов во всех корзинах списка (нужен водитель / ждёт ответа
// органа / к оплате / закрыт), с просрочкой, сроком Anhörungsbogen ≤ 3 дней, «без суммы»,
// взысканием с водителя, Einspruch, ошибочными (voided) и перенесённой историей (is_history),
// плюс 8 ДТП в состояниях draft / ready / reported / settled / voided с фото, подписями, актами
// повреждений и собранным Unfallbericht.
//
// Базу НЕ трогаем: три штрафа и два ДТП из seed.ts остаются (на них держится «Фото нет» и витринное
// полное дело). Шесть новых ДТП и ~33 новых штрафа — со своими детерминированными id.
//
// Водитель каждого штрафа и ДТП определяется ТЕМ ЖЕ правилом, что в приложении («laut
// Fahrzeugzuordnung», lookup-server.suggestDriverAt): журнал закреплений + доска Tourenplanung
// → pickDriver. День нарушения подбирается рядом с задуманным так, чтобы машина в этот день
// действительно ездила и кандидат был однозначным; иначе штраф остаётся без водителя.
//
// ПОВТОР: штрафы и ДТП нельзя удалить (сторожа fines_guard_delete / accidents_guard_delete,
// пока есть исход) — поэтому строки записываются по id (insert или update, у штрафа без
// created_at/created_by: fines_origin_guard запрещает их менять). Файлы, события журнала, подписи,
// акты и ремонты пересоздаются. Снимок ДТП, вшитый в собранный бланк (in_report_at), удалить
// нельзя — такие остаются как есть, поэтому на ДРУГОЙ день повтор оставит их старые даты;
// ночной пересев демо строит фирму заново, и там это не проявляется.
//
// Исключение из «без fs» в context.ts: PDF бланка собирает react-pdf, а он читает шрифты с диска
// (tracing на Vercel настроен для отчётов). Сбой сборки не роняет засев — ДТП остаётся без бланка.
import type { SupabaseClient } from "@supabase/supabase-js";
import { driverOfVehicleOnDay, type AssignmentSpan } from "@/lib/fleet/driver-at";
import { formatDate } from "@/lib/i18n/datetime";
import { todayIn } from "@/lib/i18n/datetime";
import { accidentBucket, accidentStatus } from "@/lib/incidents/accident-status";
import { accidentPhotoPrefix } from "@/lib/incidents/accident-photos";
import { fineBucket, fineStatus } from "@/lib/incidents/fine-status";
import { pickDriver } from "@/lib/incidents/suggest";
import { readAll } from "@/lib/supabase/paged";
import { buildBoard, type Board } from "@/lib/tourenplanung/board";
import { loadPeriod } from "@/lib/tourenplanung/load";
import type { UnfallberichtData } from "@/lib/reports/unfallbericht/document";
import { unfallberichtFileName } from "@/lib/reports/unfallbericht/file-name";
import { downscalePhoto, signaturePng as preparedSignature } from "@/lib/reports/image-prep";
import { uploadSignatures, signaturePng as demoSignature } from "../signatures";
import { deleteByIds, insertRows, must, type YearCtx, type YearPartSummary, type YearVehicle } from "./context";
import {
  accidentPhotoJpeg,
  fineLetterJpeg,
  fineReceiptJpeg,
  type AccidentPhotoSpec,
  type LetterKind,
} from "./incidents-art";

type FineKind = "speed" | "parking" | "phone" | "distance" | "red_light" | "other";
type Row = Record<string, unknown>;

// ── Водитель «по закреплению и плану» — зеркало lookup-server.suggestDriverAt ─────────────────

interface Resolver {
  /** День нарушения → кто за рулём + ездила ли машина. Без пояснений: нужен только исход. */
  at(vehicle: YearVehicle, isoMoment: string, day: string): Promise<{ employeeId: string | null; source: "plan" | "assignment" | "current" | null; worked: boolean }>;
}

async function makeResolver(ctx: YearCtx): Promise<Resolver> {
  const spansByVehicle = new Map<string, AssignmentSpan[]>();
  const rows = await readAll<{ vehicle_id: string; employee_id: string; assigned_at: string; released_at: string | null; start_known: boolean }>((a, b) =>
    ctx.admin
      .from("vehicle_assignments")
      .select("vehicle_id, employee_id, assigned_at, released_at, start_known")
      .eq("organization_id", ctx.companyId)
      .order("assigned_at")
      .order("id")
      .range(a, b),
  );
  if (rows.error) throw new Error(`demo year — assignments: ${rows.error.message}`);
  for (const r of rows.data) {
    const list = spansByVehicle.get(r.vehicle_id) ?? [];
    list.push({ employeeId: r.employee_id, assignedAt: r.assigned_at, releasedAt: r.released_at, startKnown: r.start_known });
    spansByVehicle.set(r.vehicle_id, list);
  }
  const boards = new Map<string, Board>();
  const boardOf = async (day: string): Promise<Board> => {
    let b = boards.get(day);
    if (!b) {
      const week = await loadPeriod(ctx.admin as unknown as Parameters<typeof loadPeriod>[0], ctx.companyId, [day], ctx.today, {
        includeArchived: true,
        tz: ctx.timezone,
      });
      b = buildBoard(week.input);
      boards.set(day, b);
    }
    return b;
  };
  return {
    async at(vehicle, isoMoment, day) {
      const spans = spansByVehicle.get(vehicle.id) ?? [];
      const assignmentDriver = spans.length ? driverOfVehicleOnDay(spans, isoMoment, isoMoment, null) : null;
      const board = await boardOf(day);
      const planCandidates: { employeeId: string; tourNumber: string }[] = [];
      let worked = false;
      for (const row of board.tours) {
        const cell = row.cells.find((c) => c.date === day);
        if (!cell || cell.vehicle_id !== vehicle.id) continue;
        for (const p of cell.people) {
          if (p.absent || p.gone || p.displaced) continue;
          worked = true;
          if (assignmentDriver && p.employee_id === assignmentDriver) continue;
          planCandidates.push({ employeeId: p.employee_id, tourNumber: row.tour.tour_number });
        }
      }
      const pick = pickDriver({
        planCandidates,
        assignmentDriver,
        hasHistory: spans.length > 0,
        currentDriver: vehicle.assigned_employee_id,
        historySince: null,
        day,
        stammDisplaced: false,
      });
      return { employeeId: pick.employeeId, source: pick.source, worked };
    },
  };
}

const isSunday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay() === 0;

// ── Штрафы ───────────────────────────────────────────────────────────────────

const PB = "Polizei Berlin — Bußgeldstelle";
const BA_SP = "Bezirksamt Spandau — Ordnungsamt";
const BA_CW = "Bezirksamt Charlottenburg-Wilmersdorf — Ordnungsamt";
const BA_MI = "Bezirksamt Mitte — Ordnungsamt";
const BA_TS = "Bezirksamt Tempelhof-Schöneberg — Ordnungsamt";
const ZBB = "Zentrale Bußgeldstelle Brandenburg";
const LHP = "Landeshauptstadt Potsdam — Bußgeldstelle";
const LOS = "Landkreis Oder-Spree — Bußgeldstelle";
const LHV = "Landkreis Havelland — Bußgeldstelle";

const OFFENCE: Record<FineKind, string> = {
  speed: "Überschreitung der zulässigen Höchstgeschwindigkeit",
  parking: "Verstoß gegen Park- und Halteverbote",
  phone: "Benutzung eines Mobiltelefons beim Führen des Fahrzeugs",
  distance: "Unterschreitung des erforderlichen Abstands",
  red_light: "Nichtbeachten des Rotlichts der Lichtzeichenanlage",
  other: "Sonstiger Verstoß im Straßenverkehr",
};

interface FineSpec {
  key: string;
  /** Сколько дней назад было нарушение (подбор дня может сдвинуть на пару дней). */
  back: number;
  at: string;
  plate: string;
  kind: FineKind;
  secondary?: FineKind;
  kmh?: number;
  amount: number | null;
  authority: string;
  location: string;
  offence?: string;
  /** Сколько дней назад пришло письмо. */
  rcv: number;
  /** Срок Anhörungsbogen / оплаты — смещение от сегодня; по умолчанию от даты письма; null — срока нет. */
  hear?: number | null;
  pay?: number | null;
  /** Исходы: сколько дней назад. */
  forwarded?: number;
  paid?: number;
  appealed?: number;
  driver: "resolve" | "none" | "unresolved";
  /** Водителя подтвердили руками (источник «вручную»). */
  confirmed?: boolean;
  /** Сумма, взысканная с водителя. */
  charged?: number;
  note?: string;
  void?: { ago: number; reason: string };
  history?: boolean;
  /** Прежняя сумма — в журнал «сумма изменилась». */
  amountBefore?: number;
}

const FINES: FineSpec[] = [
  // ── Нужен водитель (ещё не разобрано) ──
  { key: "f01", back: 11, at: "09:20", plate: "B-DT 2010", kind: "phone", amount: 100, authority: PB, location: "A100, AS Charlottenburg", rcv: 2, hear: 5, pay: 26, driver: "none", note: "Fahrer noch nicht benannt, Rückfrage bei der Disposition läuft." },
  { key: "f02", back: 14, at: "13:05", plate: "B-DT 2012", kind: "parking", amount: 35, authority: BA_MI, location: "Seestraße 64", offence: "Halten im eingeschränkten Halteverbot", rcv: 4, hear: null, pay: 3, driver: "none" },
  { key: "f03", back: 19, at: "06:48", plate: "B-DT 2012", kind: "speed", kmh: 18, amount: 60, authority: ZBB, location: "B 96 bei Zossen", rcv: 6, hear: 1, pay: 22, driver: "none", amountBefore: 35, note: "Verwarnung wurde nach Anhörung zum Bußgeldbescheid hochgestuft." },
  // ── К оплате ──
  { key: "f04", back: 17, at: "15:30", plate: "B-DT 2007", kind: "distance", amount: 80, authority: ZBB, location: "A10, Schönefelder Kreuz", rcv: 4, hear: 3, pay: 24, driver: "resolve" },
  { key: "f05", back: 22, at: "11:12", plate: "B-DT 2009", kind: "speed", kmh: 13, amount: 50, authority: BA_SP, location: "Heerstraße / Pichelsdorfer", rcv: 5, hear: null, pay: 2, driver: "resolve" },
  { key: "f06", back: 40, at: "08:55", plate: "B-DT 2008", kind: "red_light", amount: 90, authority: PB, location: "Kantstraße / Joachimsthaler", rcv: 31, hear: -24, pay: -3, driver: "resolve", note: "Anhörungsbogen lag im Posteingang, Frist verpasst. Einspruch wird geprüft." },
  { key: "f07", back: 26, at: "10:40", plate: "B-DT 2006", kind: "parking", amount: 55, authority: BA_CW, location: "Kantstraße 112", offence: "Parken auf dem Radweg", rcv: 12, hear: null, pay: -5, driver: "resolve" },
  { key: "f08", back: 15, at: "17:25", plate: "B-DT 2011", kind: "speed", amount: null, authority: PB, location: "Tempelhofer Damm", rcv: 4, hear: 4, pay: null, driver: "resolve", note: "Betrag steht noch nicht fest, kommt mit dem Bescheid." },
  { key: "f09", back: 12, at: "07:35", plate: "B-DT 2004", kind: "other", amount: null, authority: PB, location: "Torstraße (Umweltzone)", offence: "Einfahren in die Umweltzone ohne Plakette", rcv: 2, hear: 5, pay: null, driver: "resolve" },
  { key: "f10", back: 12, at: "12:10", plate: "B-DT 2001", kind: "speed", kmh: 18, amount: 70, authority: PB, location: "Landsberger Allee", rcv: 3, hear: 4, pay: 25, driver: "resolve" },
  { key: "f15", back: 20, at: "09:50", plate: "B-DT 2012", kind: "parking", amount: 55, authority: BA_SP, location: "Pichelsdorfer Straße 50", offence: "Parken auf dem Gehweg", rcv: 7, hear: null, pay: 0, driver: "unresolved", note: "Fahrer nicht feststellbar (kein Fahrtenbuch für den Tag), Firma zahlt." },
  // ── Ждут ответа органа (передан / Einspruch) ──
  { key: "f11", back: 34, at: "05:58", plate: "B-DT 2010", kind: "speed", kmh: 23, amount: 100, authority: LOS, location: "B 168 bei Müllrose", rcv: 22, forwarded: 20, driver: "resolve", note: "Fahrer der Behörde benannt." },
  { key: "f12", back: 38, at: "14:44", plate: "B-DT 2003", kind: "parking", amount: 30, authority: BA_TS, location: "Hauptstraße 82", offence: "Parken in der Feuerwehrzufahrt", rcv: 27, hear: null, forwarded: 24, driver: "resolve", confirmed: true, note: "Verwarnung an den Fahrer weitergeleitet." },
  { key: "f13", back: 52, at: "09:03", plate: "B-DT 2008", kind: "speed", secondary: "other", kmh: 23, amount: 115, authority: PB, location: "Spandauer Damm", rcv: 40, forwarded: 36, driver: "resolve", amountBefore: 70, note: "Zweiter Verstoß: Gurt nicht angelegt." },
  { key: "f14", back: 47, at: "16:20", plate: "B-DT 2012", kind: "parking", amount: 35, authority: LHP, location: "Brandenburger Str. 45, Potsdam", offence: "Halten im Haltverbot", rcv: 36, hear: null, forwarded: 30, driver: "unresolved", note: "Antwort „Fahrer nicht feststellbar“ an die Bußgeldstelle gesendet." },
  { key: "f16", back: 58, at: "07:12", plate: "B-DT 2006", kind: "speed", kmh: 28, amount: 180, authority: PB, location: "Alt-Moabit", rcv: 50, appealed: 38, driver: "resolve", note: "Einspruch eingelegt, Akteneinsicht beantragt. Rechtsschutz hat Deckung zugesagt." },
  // ── Закрыты: оплачены ──
  { key: "f17", back: 96, at: "18:02", plate: "B-DT 2005", kind: "phone", amount: 100, authority: PB, location: "Hohenzollerndamm", rcv: 84, appealed: 78, paid: 48, driver: "resolve", charged: 100, note: "Einspruch nach Prüfung des Fotos zurückgenommen, Betrag bezahlt." },
  { key: "f18", back: 62, at: "08:30", plate: "B-DT 2008", kind: "speed", kmh: 18, amount: 70, authority: PB, location: "Heerstraße", rcv: 50, paid: 38, driver: "resolve", charged: 70 },
  { key: "f19", back: 75, at: "12:48", plate: "B-DT 2007", kind: "parking", amount: 25, authority: BA_SP, location: "Klosterstraße 12", offence: "Parken im Halteverbot (Lieferzone abgelaufen)", rcv: 64, hear: null, paid: 60, driver: "resolve" },
  { key: "f20", back: 83, at: "15:15", plate: "B-DT 2010", kind: "speed", kmh: 13, amount: 50, authority: BA_CW, location: "Bismarckstraße", rcv: 70, hear: null, paid: 58, driver: "resolve", charged: 50 },
  { key: "f21", back: 108, at: "06:40", plate: "B-DT 2006", kind: "phone", amount: 100, authority: LHV, location: "B 5 bei Dallgow", rcv: 95, paid: 82, driver: "resolve", charged: 50, note: "Hälfte trägt die Firma (Kulanz)." },
  { key: "f22", back: 142, at: "10:05", plate: "B-DT 2006", kind: "speed", kmh: 14, amount: 40, authority: LHV, location: "B 2, Falkensee", rcv: 130, hear: null, paid: 120, driver: "resolve", charged: 40 },
  { key: "f23", back: 178, at: "13:30", plate: "B-DT 2001", kind: "parking", amount: 25, authority: BA_SP, location: "Falkenseer Chaussee 160", offence: "Parken im Halteverbot", rcv: 168, hear: null, paid: 158, driver: "resolve" },
  { key: "f24", back: 190, at: "08:05", plate: "B-DT 2005", kind: "red_light", amount: 90, authority: LHP, location: "Zeppelinstraße, Potsdam", rcv: 178, paid: 165, driver: "resolve", charged: 90 },
  { key: "f25", back: 205, at: "17:44", plate: "B-DT 2008", kind: "speed", kmh: 8, amount: 30, authority: PB, location: "Brunsbütteler Damm", rcv: 194, hear: null, paid: 186, driver: "resolve", charged: 30 },
  { key: "f26", back: 221, at: "11:25", plate: "B-DT 2010", kind: "parking", amount: 35, authority: BA_MI, location: "Turmstraße 21", offence: "Halten im eingeschränkten Halteverbot", rcv: 210, hear: null, paid: 200, driver: "resolve" },
  { key: "f27", back: 236, at: "07:50", plate: "B-DT 2007", kind: "speed", kmh: 18, amount: 70, authority: PB, location: "Charlottenburger Chaussee", rcv: 225, paid: 215, driver: "resolve", charged: 70 },
  // ── Ошибочные (voided) ──
  { key: "f28", back: 49, at: "10:15", plate: "B-DT 2007", kind: "speed", kmh: 17, amount: 70, authority: PB, location: "Nonnendammallee", rcv: 38, driver: "resolve", void: { ago: 30, reason: "Bescheid von der Behörde zurückgenommen, Verfahren eingestellt (Messfehler)." } },
  { key: "f29", back: 87, at: "13:40", plate: "B-DT 2010", kind: "parking", amount: 35, authority: BA_MI, location: "Turmstraße 21", offence: "Halten im eingeschränkten Halteverbot", rcv: 77, hear: null, driver: "resolve", void: { ago: 72, reason: "Doppelt erfasst: derselbe Bescheid ist bereits angelegt." } },
  // ── Перенесённая история (Altsystem): вне рабочего списка ──
  { key: "f30", back: 301, at: "09:10", plate: "B-DT 2009", kind: "speed", kmh: 10, amount: 30, authority: BA_SP, location: "Pichelsdorfer Straße", rcv: 290, hear: null, paid: 275, driver: "resolve", charged: 30, history: true },
  { key: "f31", back: 322, at: "14:20", plate: "B-DT 2002", kind: "parking", amount: 25, authority: BA_CW, location: "Wilmersdorfer Straße 98", offence: "Parken im Halteverbot", rcv: 310, hear: null, paid: 300, driver: "resolve", history: true },
  { key: "f32", back: 340, at: "08:45", plate: "B-DT 2005", kind: "parking", amount: 30, authority: BA_MI, location: "Müllerstraße 142", offence: "Parken im Halteverbot", rcv: 330, hear: null, forwarded: 318, driver: "resolve", history: true, note: "Aus dem Altsystem übernommen." },
];

function caseNumber(authority: string, i: number, year: number): string {
  const n = 40_000 + i * 3_719;
  if (authority === PB) return `ZBS ${String(year).slice(2)}/${String(n * 7).padStart(7, "0")}`;
  if (authority.startsWith("Bezirksamt")) return `OA-${year}-${String(n).padStart(5, "0")}`;
  if (authority === ZBB) return `BB ${year} ${String(n).padStart(6, "0")} 2`;
  if (authority === LHP) return `61-${year}-${n}`;
  return `${String(year).slice(2)}-${String(n).padStart(6, "0")}/OWi`;
}

/** Статус письма-основания: по сумме, виду и тому, как далеко ушло дело. */
function letterKindOf(f: FineSpec): LetterKind {
  if (f.amount == null) return "anhoerung";
  if (f.kind === "parking" || (f.amount <= 55 && f.kind === "speed")) return "verwarnung";
  return f.rcv >= 14 || f.paid != null || f.appealed != null || f.forwarded != null ? "bescheid" : "anhoerung";
}

const LETTER_TITLE: Record<LetterKind, string> = {
  verwarnung: "Verwarnung",
  anhoerung: "Anhörungsbogen",
  bescheid: "Bußgeldbescheid",
  einspruch: "Einspruch",
  antwort: "Antwort an die Behörde",
};

// ── ДТП ──────────────────────────────────────────────────────────────────────

interface MarkSpec {
  view: "front" | "rear" | "left" | "right";
  zone: string;
  label: string;
  type: "scratch" | "dent" | "chip" | "other";
  severity: "light" | "medium";
  comment: string;
  points: { x: number; y: number }[];
  kind?: "point" | "stroke";
}

interface AccidentSpec {
  key: string;
  back: number;
  at: string;
  plate: string;
  fault: "ours" | "third_party" | "unknown";
  place: string;
  lat?: number;
  lng?: number;
  description: string;
  police?: string;
  other?: { name: string; address: string; insurer: string; policy: string; make: string; plate: string };
  otherPlateOnly?: { make: string; plate: string };
  witness?: { name: string; contact: string };
  /** Название страхового полиса машины (вид) — подставляет франшизу-снимок. */
  policyKind?: "kfz_vollkasko" | "kfz_teilkasko" | "kfz_haftpflicht";
  insurerAmount?: number;
  companyAmount?: number;
  /** Дней назад / после ДТП: страховому сообщено, бланк собран. */
  reportedDays?: number;
  reportBuiltDays?: number;
  photos: (AccidentPhotoSpec & { exif?: boolean })[];
  signatures: ("driver" | "other_party")[];
  act?: { marks: MarkSpec[]; estimate: number; estimateNote: string; repairedDays?: number; actualCost?: number; repairNote?: string };
  note?: string;
  void?: { daysAfter: number; reason: string };
  by: "owner" | "dispatcher";
}

const ACCIDENTS: AccidentSpec[] = [
  {
    key: "n1",
    back: 3,
    at: "07:42",
    plate: "B-DT 2006",
    fault: "ours",
    place: "Rathenower Straße 31, 10559 Berlin (Hinterhof Moabit)",
    description: "Beim Rückwärtsausparken auf engem Hof gegen einen geparkten Pkw gestoßen. Am Fremdfahrzeug Kratzer am Stoßfänger, an unserem Bus nur Lackabrieb hinten.",
    otherPlateOnly: { make: "Opel Corsa", plate: "B-MK 2218" },
    policyKind: "kfz_vollkasko",
    note: "Halter nicht erreichbar, Zettel mit Kontaktdaten hinter den Scheibenwischer gelegt.",
    photos: [
      { art: "scene", label: "Unfallstelle", sub: "Rathenower Straße 31" },
      { art: "own", label: "Unser Fahrzeug", sub: "B-DT 2006 · Heck" },
    ],
    signatures: [],
    by: "dispatcher",
  },
  {
    key: "n2",
    back: 6,
    at: "14:15",
    plate: "B-DT 2003",
    fault: "third_party",
    place: "Kreuzung Heerstraße / Reichsstraße, 14052 Berlin",
    lat: 52.5081,
    lng: 13.2433,
    description: "Pkw hat an der Kreuzung die Vorfahrt missachtet und ist in die linke Fahrzeugseite unseres Busses gefahren. Fahrer unverletzt, beide Fahrzeuge fahrbereit.",
    police: "PD City 26-108417",
    other: { name: "Murat Aksoy", address: "Eichenallee 8, 14050 Berlin", insurer: "Allianz", policy: "AL-8832-19/4", make: "Mercedes E 220", plate: "B-TX 7740" },
    witness: { name: "Dr. Anja Weber", contact: "0176 5550 0142" },
    policyKind: "kfz_vollkasko",
    reportBuiltDays: 1,
    photos: [
      { art: "scene", label: "Unfallstelle", sub: "Heerstraße / Reichsstraße", exif: true },
      { art: "own", label: "Unser Fahrzeug", sub: "B-DT 2003 · Seite links", exif: true },
      { art: "other", label: "Fahrzeug Gegenseite", sub: "B-TX 7740 · Mercedes E 220", exif: true },
    ],
    signatures: ["driver", "other_party"],
    act: {
      marks: [
        { view: "left", zone: "door-front", label: "Fahrertür links", type: "dent", severity: "medium", comment: "Tür eingedrückt, Lack gerissen", points: [{ x: 220, y: 170 }] },
        { view: "left", zone: "fender-front", label: "Kotflügel vorn links", type: "scratch", severity: "light", comment: "Streifschaden", points: [{ x: 100, y: 180 }] },
      ],
      estimate: 2380,
      estimateNote: "Kostenvoranschlag Werkstatt: Fahrertür richten und lackieren, Kotflügel polieren.",
    },
    by: "dispatcher",
  },
  {
    key: "n3",
    back: 15,
    at: "05:50",
    plate: "B-DT 2010",
    fault: "unknown",
    place: "Parkplatz Depot Berlin-Spandau, Stellplatz 14",
    description: "Fahrzeug stand abgestellt auf dem Depotparkplatz. Beim Beladen am Morgen Außenspiegel links abgefahren vorgefunden, Unfallverursacher unbekannt (Fahrerflucht).",
    police: "PD 4 — 26-209133",
    reportedDays: undefined,
    photos: [{ art: "scene", label: "Unfallstelle", sub: "Depot Berlin-Spandau" }],
    signatures: ["driver"],
    act: {
      marks: [{ view: "front", zone: "mirror-left", label: "Außenspiegel links", type: "other", severity: "medium", comment: "Spiegelgehäuse abgerissen", points: [{ x: 195, y: 112 }] }],
      estimate: 340,
      estimateNote: "Austausch Spiegelglas und Gehäuse laut Teilepreisliste.",
    },
    note: "Anzeige gegen Unbekannt erstattet, Meldung an die Versicherung steht noch aus.",
    by: "owner",
  },
  {
    key: "n4",
    back: 41,
    at: "16:05",
    plate: "B-DT 2006",
    fault: "ours",
    place: "Gewerbehof Ruhlebener Straße 12, 13597 Berlin",
    description: "Beim Wenden in der engen Zufahrt gegen einen Laternenmast gefahren. Stoßfänger vorn eingedrückt, Scheinwerfer links gerissen. Keine Personen verletzt.",
    other: { name: "Stromnetz Berlin GmbH", address: "Eichborndamm 190, 13403 Berlin", insurer: "", policy: "", make: "Straßenbeleuchtung (Mast Nr. 4471)", plate: "" },
    policyKind: "kfz_vollkasko",
    insurerAmount: 3150,
    companyAmount: 300,
    reportedDays: 2,
    reportBuiltDays: 1,
    photos: [
      { art: "scene", label: "Unfallstelle", sub: "Ruhlebener Straße 12" },
      { art: "own", label: "Unser Fahrzeug", sub: "B-DT 2006 · Front" },
      { art: "signs", label: "Laternenmast", sub: "Mast Nr. 4471" },
    ],
    signatures: ["driver"],
    act: {
      marks: [
        { view: "front", zone: "bumper-front", label: "Stoßfänger vorn", type: "dent", severity: "medium", comment: "Eingedrückt, Halterung gebrochen", points: [{ x: 320, y: 261 }] },
        { view: "front", zone: "headlight-left", label: "Scheinwerfer links", type: "other", severity: "medium", comment: "Streuscheibe gerissen", points: [{ x: 253, y: 221 }] },
      ],
      estimate: 3150,
      estimateNote: "Kostenvoranschlag: Stoßfänger und Scheinwerfer ersetzen, lackieren.",
    },
    note: "Versicherung hat Schadengutachten angefordert, Reparaturfreigabe steht aus.",
    by: "owner",
  },
  {
    key: "n5",
    back: 74,
    at: "11:30",
    plate: "B-DT 2001",
    fault: "third_party",
    place: "Reichsstraße / Ahornallee, 14052 Berlin",
    description: "An der roten Ampel stehend, von hinten angefahren. Pkw-Fahrerin hat zu spät gebremst. Heckstoßfänger und Hecktür links beschädigt, Fahrer leicht benommen, kein Arztbesuch nötig.",
    police: "PD 2 — 26-1771204",
    other: { name: "Sabine Lorenz", address: "Ahornallee 21, 14050 Berlin", insurer: "Generali", policy: "GE-55120938", make: "Peugeot 208", plate: "B-SL 2090" },
    witness: { name: "Karl-Heinz Brandt", contact: "karlheinz.brandt@example.com" },
    policyKind: "kfz_haftpflicht",
    insurerAmount: 2140,
    companyAmount: 0,
    reportedDays: 3,
    reportBuiltDays: 2,
    photos: [
      { art: "scene", label: "Unfallstelle", sub: "Reichsstraße / Ahornallee", exif: true },
      { art: "own", label: "Unser Fahrzeug", sub: "B-DT 2001 · Heck", exif: true },
      { art: "other", label: "Fahrzeug Gegenseite", sub: "B-SL 2090 · Peugeot 208", exif: true },
      { art: "plate", label: "Kennzeichen B", sub: "B-SL 2090", exif: true },
    ],
    signatures: ["driver", "other_party"],
    act: {
      marks: [
        { view: "rear", zone: "bumper-rear", label: "Stoßfänger hinten", type: "dent", severity: "medium", comment: "Eingedrückt, Riss im Lack", points: [{ x: 360, y: 300 }] },
        { view: "rear", zone: "door-rear-left", label: "Hecktür links", type: "scratch", severity: "light", comment: "Kratzer und Lackabplatzer", points: [{ x: 260, y: 200 }] },
      ],
      estimate: 2140,
      estimateNote: "Gutachten der Gegenseite: Stoßfänger ersetzen, Hecktür lackieren.",
      repairedDays: 58,
      actualCost: 2140,
      repairNote: "Stoßfänger ersetzt, Hecktür lackiert. Kosten trägt die Versicherung der Gegenseite.",
    },
    by: "owner",
  },
  {
    key: "n7",
    back: 95,
    at: "09:20",
    plate: "B-DT 2007",
    fault: "unknown",
    place: "Depot Berlin-Spandau",
    description: "Kratzer an der Beifahrertür gemeldet.",
    note: "Meldung ohne Fremdbeteiligung.",
    photos: [],
    signatures: [],
    void: { daysAfter: 1, reason: "Kein Unfall: Kratzer war bereits im Übergabeprotokoll vom Vortag vermerkt." },
    by: "dispatcher",
  },
];

// ── Главная функция ──────────────────────────────────────────────────────────

export async function seedYearIncidents(ctx: YearCtx): Promise<YearPartSummary> {
  const { admin, companyId: orgId, ownerUserId } = ctx;
  const year = Number(ctx.today.slice(0, 4));
  const dispatcherId = ctx.userByName.get("Katharina Beck") ?? ownerUserId;
  const author = (who: "owner" | "dispatcher") => (who === "owner" ? ownerUserId : dispatcherId);
  const notes: string[] = [];
  const resolver = await makeResolver(ctx);
  const day = (iso: string) => todayIn(ctx.timezone, new Date(iso));
  const de = (d: string) => formatDate(d, ctx.timezone, "de");

  // ── 1. Штрафы: водитель и день ─────────────────────────────────────────────
  interface Resolved {
    spec: FineSpec;
    vehicle: YearVehicle;
    occurredBack: number;
    driverId: string | null;
    source: "plan" | "assignment" | "current" | "manual" | null;
  }
  const resolved: Resolved[] = [];
  for (const spec of FINES) {
    const vehicle = ctx.vehicle(spec.plate);
    let back = spec.back;
    let driverId: string | null = null;
    let source: Resolved["source"] = null;
    if (spec.driver === "resolve") {
      // Письмо пришло rcv дней назад: нарушение не позже чем за два дня до него.
      const minBack = spec.rcv + 2;
      const offsets = [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6];
      let found = false;
      for (const o of offsets) {
        const b = spec.back + o;
        if (b < minBack) continue;
        const d = ctx.D(-b);
        if (isSunday(d)) continue;
        const r = await resolver.at(vehicle, ctx.T(-b, spec.at), d);
        if (r.worked && r.employeeId) {
          back = b;
          driverId = r.employeeId;
          source = spec.confirmed ? "manual" : r.source === "current" ? "assignment" : r.source;
          found = true;
          break;
        }
      }
      if (!found) notes.push(`${spec.key}: водителя на ${spec.plate} подобрать не удалось — штраф без водителя`);
    }
    resolved.push({ spec, vehicle, occurredBack: back, driverId, source });
  }

  const fineId = (key: string) => ctx.id(`fine:${key}`);
  const existing = new Set(
    ((await must(admin.from("fines").select("id").eq("organization_id", orgId).in("id", FINES.map((f) => fineId(f.key))).limit(FINES.length), "fines existing")) ?? []).map(
      (r: { id: string }) => r.id,
    ),
  );

  const fineRows = resolved.map(({ spec: f, vehicle, occurredBack, driverId, source }, i) => {
    const rcvDay = ctx.D(-f.rcv);
    const hearOff = f.hear === undefined ? (f.kind === "parking" || f.amount != null && f.amount <= 55 && f.kind === "speed" ? null : -f.rcv + 7) : f.hear;
    const payOff = f.pay === undefined ? (f.amount == null ? null : -f.rcv + (f.amount <= 55 ? 7 : 28)) : f.pay;
    const createdBy = author(ctx.rand(`fine-by:${f.key}`)() < 0.7 ? "dispatcher" : "owner");
    const voidAt = f.void ? ctx.past(ctx.T(-f.void.ago, "11:30")) : null;
    return {
      id: fineId(f.key),
      organization_id: orgId,
      vehicle_id: vehicle.id,
      occurred_at: ctx.T(-occurredBack, f.at),
      kind: f.kind,
      secondary_kind: f.secondary ?? null,
      speed_excess_kmh: f.kmh ?? null,
      amount: f.amount,
      authority: f.authority,
      case_number: caseNumber(f.authority, i, year),
      location: f.location,
      received_on: rcvDay,
      hearing_due_on: hearOff == null ? null : ctx.D(hearOff),
      payment_due_on: payOff == null ? null : ctx.D(payOff),
      driver_id: driverId,
      driver_source: driverId ? source : null,
      driver_unresolved: f.driver === "unresolved",
      forwarded_on: f.forwarded != null ? ctx.D(-f.forwarded) : null,
      paid_on: f.paid != null ? ctx.D(-f.paid) : null,
      appealed_on: f.appealed != null ? ctx.D(-f.appealed) : null,
      charged_to_driver: f.charged != null,
      charged_amount: f.charged ?? null,
      voided_at: voidAt,
      voided_by: f.void ? ownerUserId : null,
      void_reason: f.void ? f.void.reason : null,
      is_history: f.history === true,
      note: f.note ?? "",
      created_at: ctx.past(ctx.T(-f.rcv, "10:20")),
      created_by: createdBy,
    };
  });

  // Новые — вставкой (с created_at/created_by), существующие — правкой без них.
  const toInsert = fineRows.filter((r) => !existing.has(r.id));
  await insertRows(admin, "fines", toInsert, "fines");
  for (const r of fineRows.filter((x) => existing.has(x.id))) {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { id, created_at, created_by, ...rest } = r;
    const { data, error } = await admin.from("fines").update(rest).eq("id", id).eq("organization_id", orgId).select("id");
    if (error || !data?.length) throw new Error(`demo year — fine update ${id}: ${error?.message ?? "0 rows"}`);
  }

  // ── 2. Файлы штрафов: письмо, ответ/Einspruch, квитанция ───────────────────
  const fineIds = FINES.map((f) => fineId(f.key));
  const fileRows: Row[] = [];
  let fineFileCount = 0;

  // Три штрафа базы (seed.ts) тоже получают письмо и квитанцию, место и превышение — иначе их
  // карточки остаются голыми рядом с нашими. Строки базы только дополняем (created_* не трогаем).
  const baseFines = (await must(
    readAll<Row>((a, b) =>
      admin
        .from("fines")
        .select("id, vehicle_id, occurred_at, kind, amount, authority, case_number, received_on, hearing_due_on, payment_due_on, driver_id, forwarded_on, paid_on, appealed_on, location, created_by")
        .eq("organization_id", orgId)
        .not("id", "in", `(${fineIds.join(",")})`)
        .is("import_run_id", null)
        .order("id")
        .range(a, b),
    ),
    "base fines",
  )) as Row[];
  const daysAgo = (d: unknown) => (d ? Math.round((Date.parse(`${ctx.today}T00:00:00Z`) - Date.parse(`${d as string}T00:00:00Z`)) / 86_400_000) : undefined);
  const BASE_PLACE: Record<string, string> = { speed: "Heerstraße, Berlin-Spandau", parking: "Klosterstraße, Berlin-Spandau", red_light: "Kantstraße / Joachimsthaler", phone: "A100, AS Charlottenburg", distance: "A10, Schönefelder Kreuz", other: "Berlin-Mitte" };
  const BASE_KMH: Record<number, number> = { 30: 8, 50: 13, 70: 18 };
  const targets: { f: FineSpec; row: Row }[] = fineRows.map((row, i) => ({ f: resolved[i].spec, row }));
  for (const b of baseFines) {
    const plate = ctx.fleet.find((v) => v.id === b.vehicle_id)?.plate_number ?? "";
    const kind = b.kind as FineKind;
    const amount = b.amount == null ? null : Number(b.amount);
    const place = (b.location as string) || BASE_PLACE[kind] || "Berlin";
    const kmh = kind === "speed" && amount != null ? BASE_KMH[amount] : undefined;
    if (!b.location) {
      const { data, error } = await admin.from("fines").update({ location: place, speed_excess_kmh: kmh ?? null }).eq("id", b.id as string).eq("organization_id", orgId).select("id");
      if (error || !data?.length) throw new Error(`demo year — base fine place ${b.id}: ${error?.message ?? "0 rows"}`);
    }
    targets.push({
      f: {
        key: `base-${b.id}`, back: 0, at: new Intl.DateTimeFormat("de-DE", { timeZone: ctx.timezone, hour: "2-digit", minute: "2-digit" }).format(new Date(b.occurred_at as string)),
        plate, kind, amount, authority: b.authority as string, location: place, kmh,
        rcv: daysAgo(b.received_on) ?? 0, forwarded: daysAgo(b.forwarded_on), paid: daysAgo(b.paid_on), appealed: daysAgo(b.appealed_on), driver: "resolve",
      },
      row: b,
    });
  }
  const oldFiles = (await must(admin.from("fine_files").select("id").in("fine_id", targets.map((t) => t.row.id as string)), "fine_files existing")) ?? [];
  await deleteByIds(admin, "fine_files", oldFiles.map((r: { id: string }) => r.id), "fine_files");
  for (const { f, row } of targets) {
    const driverName = row.driver_id ? ctx.staff.find((e) => e.id === row.driver_id)?.full_name ?? null : null;
    const common = {
      authority: f.authority,
      caseNumber: row.case_number as string,
      company: "KEPwise Kurier",
      plate: f.plate,
      offence: f.offence ?? OFFENCE[f.kind],
      occurred: `${de(day(row.occurred_at as string))}, ${f.at} Uhr`,
      location: f.location,
      amount: f.amount,
      speedLine: f.kmh ? `Gemessene Überschreitung nach Toleranzabzug: ${f.kmh} km/h` : null,
      driverName,
    };
    const docs: { name: string; title: string; at: string; buf: () => Promise<Buffer> }[] = [];
    const lk = letterKindOf(f);
    const letterDate = ctx.D(-f.rcv - 2);
    docs.push({
      name: `${lk}.jpg`,
      title: LETTER_TITLE[lk],
      at: ctx.T(-f.rcv, "10:30"),
      buf: () =>
        fineLetterJpeg({
          ...common,
          kind: lk,
          letterDate: de(letterDate),
          deadline: lk === "anhoerung" && row.hearing_due_on ? de(row.hearing_due_on as string) : row.payment_due_on ? de(row.payment_due_on as string) : null,
        }),
    });
    if (f.forwarded != null) {
      docs.push({
        name: "antwort.jpg",
        title: LETTER_TITLE.antwort,
        at: ctx.T(-f.forwarded, "09:40"),
        buf: () => fineLetterJpeg({ ...common, kind: "antwort", letterDate: de(ctx.D(-f.forwarded!)), deadline: null, driverName: f.driver === "unresolved" ? null : driverName }),
      });
    }
    if (f.appealed != null) {
      docs.push({
        name: "einspruch.jpg",
        title: LETTER_TITLE.einspruch,
        at: ctx.T(-f.appealed, "09:40"),
        buf: () => fineLetterJpeg({ ...common, kind: "einspruch", letterDate: de(ctx.D(-f.appealed!)), deadline: null }),
      });
    }
    if (f.paid != null && f.amount != null) {
      docs.push({
        name: "zahlungsbeleg.jpg",
        title: "Zahlungsbeleg",
        at: ctx.T(-f.paid, "12:00"),
        buf: () => fineReceiptJpeg({ authority: f.authority, caseNumber: row.case_number as string, amount: f.amount!, paidOn: de(ctx.D(-f.paid!)), company: "KEPwise Kurier" }),
      });
    }
    for (const d of docs) {
      const path = `${orgId}/incidents/fines/${row.id}/${d.name}`;
      const { error } = await admin.storage.from("documents").upload(path, await d.buf(), { contentType: "image/jpeg", upsert: true });
      if (error) throw new Error(`demo year — fine file ${path}: ${error.message}`);
      fileRows.push({
        id: ctx.id(`fine-file:${f.key}:${d.name}`),
        organization_id: orgId,
        fine_id: row.id,
        file_path: path,
        title: d.title,
        created_by: row.created_by,
        created_at: ctx.past(d.at),
      });
      fineFileCount++;
    }
  }
  await insertRows(admin, "fine_files", fileRows, "fine_files");

  // ── 3. Журнал штрафов (то, что видно в «История» карточки) ─────────────────
  const events: Row[] = [];
  const evt = (entityType: "fine" | "accident", entityId: string, action: string, at: string, payload: Row = {}, actor = ownerUserId) =>
    events.push({ id: ctx.id(`evt:${entityId}:${action}:${at}`), organization_id: orgId, entity_type: entityType, entity_id: entityId, action, actor_id: actor, payload, created_at: ctx.past(at) });
  for (const [i, row] of fineRows.entries()) {
    const f = resolved[i].spec;
    if (f.amountBefore != null) evt("fine", row.id, "fine_amount_changed", ctx.T(-f.rcv + 1, "14:10"), { amount_before: f.amountBefore }, row.created_by);
    if (f.void) evt("fine", row.id, "fine_voided", row.voided_at as string);
    if (f.history) evt("fine", row.id, "fine_history_on", ctx.T(-Math.max(1, f.rcv - 280), "09:00"));
  }

  // ── 4. ДТП ─────────────────────────────────────────────────────────────────
  const accId = (key: string) => ctx.id(`accident:${key}`);
  const accIds = ACCIDENTS.map((a) => accId(a.key));
  const policies = await must(
    admin.from("insurance_policies").select("id, vehicle_id, kind, deductible").eq("organization_id", orgId).eq("scope", "vehicle"),
    "policies",
  );

  // Чистим то, что можно: ремонты, акты (каскадом метки/подписи/связи), подписи и свободные снимки.
  const repairIds = ACCIDENTS.filter((a) => a.act?.repairedDays != null).map((a) => ctx.id(`accident:${a.key}:repair`));
  if (repairIds.length) await deleteByIds(admin, "vehicle_damage_repairs", repairIds, "repairs");
  await deleteByIds(admin, "vehicle_damage_inspections", ACCIDENTS.filter((a) => a.act).map((a) => ctx.id(`accident:${a.key}:act`)), "damage acts");
  const oldSigs = (await must(admin.from("accident_signatures").select("id").in("accident_id", accIds), "acc sigs existing")) ?? [];
  await deleteByIds(admin, "accident_signatures", oldSigs.map((r: { id: string }) => r.id), "accident_signatures");
  const oldPhotos = (await must(admin.from("accident_photos").select("id, in_report_at").in("accident_id", accIds), "acc photos existing")) ?? [];
  await deleteByIds(admin, "accident_photos", oldPhotos.filter((p: { in_report_at: string | null }) => !p.in_report_at).map((p: { id: string }) => p.id), "accident_photos");
  const lockedPhotoIds = new Set(oldPhotos.filter((p: { in_report_at: string | null }) => p.in_report_at).map((p: { id: string }) => p.id));

  const accRows: Row[] = [];
  const accMeta: { spec: AccidentSpec; vehicle: YearVehicle; driverId: string | null; occurredAt: string; policyId: string | null; deductible: number | null }[] = [];
  for (const spec of ACCIDENTS) {
    const vehicle = ctx.vehicle(spec.plate);
    const occurredAt = ctx.T(-spec.back, spec.at);
    const r = await resolver.at(vehicle, occurredAt, ctx.D(-spec.back));
    const driverId = r.employeeId ?? vehicle.assigned_employee_id;
    if (!r.employeeId) notes.push(`${spec.key}: по правилу приложения водитель не определился — взят закреплённый`);
    const pol = spec.policyKind
      ? (policies as { id: string; vehicle_id: string; kind: string; deductible: number | null }[]).find((p) => p.vehicle_id === vehicle.id && p.kind === spec.policyKind) ?? null
      : null;
    const deductible = pol?.deductible != null ? Number(pol.deductible) : null;
    const o = spec.other;
    const op = spec.otherPlateOnly;
    const reportedOn = spec.reportedDays != null ? ctx.D(-spec.back + spec.reportedDays) : null;
    const builtAt = spec.reportBuiltDays != null ? ctx.past(ctx.T(-spec.back + spec.reportBuiltDays, "10:20")) : null;
    accRows.push({
      id: accId(spec.key),
      organization_id: orgId,
      vehicle_id: vehicle.id,
      occurred_at: occurredAt,
      driver_id: driverId,
      driver_source: driverId ? (r.source === "plan" ? "plan" : "assignment") : null,
      location_text: spec.place,
      lat: spec.lat ?? null,
      lng: spec.lng ?? null,
      description: spec.description,
      police_called: Boolean(spec.police),
      police_case_number: spec.police ?? "",
      other_name: o?.name ?? "",
      other_address: o?.address ?? "",
      other_insurer: o?.insurer ?? "",
      other_policy_number: o?.policy ?? "",
      other_make: o?.make ?? op?.make ?? "",
      other_plate: o?.plate ?? op?.plate ?? "",
      witnesses: spec.witness ? [spec.witness] : [],
      fault: spec.fault,
      policy_id: pol?.id ?? null,
      // Франшиза — только когда платит своя страховка; при чужой вине её платит страховая Gegenseite.
      deductible: spec.policyKind && spec.fault !== "third_party" ? deductible : null,
      insurer_amount: spec.insurerAmount ?? null,
      company_amount: spec.companyAmount ?? null,
      insurer_reported_on: reportedOn,
      settled_on: null,
      note: spec.note ?? "",
      voided_at: spec.void ? ctx.past(ctx.T(-spec.back + spec.void.daysAfter, "09:30")) : null,
      voided_by: spec.void ? ownerUserId : null,
      void_reason: spec.void ? spec.void.reason : null,
      no_own_damage_at: null,
      no_own_damage_by: null,
      no_photos_at: null,
      no_photos_by: null,
      no_photos_reason: null,
      report_built_at: builtAt,
      created_by: author(spec.by),
      created_at: ctx.past(ctx.T(-spec.back, "09:15")),
    });
    accMeta.push({ spec, vehicle, driverId, occurredAt, policyId: pol?.id ?? null, deductible });
  }
  // report_path проставим после сборки бланка (путь пишется последним, как в приложении).
  const accRowsFull = accRows.map((r) => ({ ...r, report_path: null as string | null }));
  await must(admin.from("accidents").upsert(accRowsFull, { onConflict: "id" }).select("id"), "accidents upsert");

  // Дополнения: акты повреждений, подписи, снимки, бланки.
  let photoCount = 0;
  let sigCount = 0;
  let actCount = 0;
  let reportCount = 0;
  const sigFiles: { path: string; wave: number }[] = [];
  const photoRows: Row[] = [];
  const accSigRows: Row[] = [];
  const dmgSigRows: Row[] = [];
  const inspections: Row[] = [];
  const marks: Row[] = [];
  const completions: Row[] = [];
  const links: Row[] = [];
  const repairs: Row[] = [];
  const repairItems: Row[] = [];
  const staffName = (id: string | null) => ctx.staff.find((e) => e.id === id)?.full_name ?? "";
  const ownerName = ctx.staff.find((e) => e.user_id === ownerUserId)?.full_name ?? "Geschäftsführung";
  const reportsToBuild: { spec: AccidentSpec; meta: (typeof accMeta)[number]; photos: { spec: AccidentPhotoSpec; jpeg: Buffer; id: string }[]; sigPaths: Record<string, string> }[] = [];

  for (const meta of accMeta) {
    const { spec, vehicle, driverId } = meta;
    const id = accId(spec.key);
    const base = ctx.T(-spec.back, spec.at);
    const baseMs = Date.parse(base);
    const prefix = accidentPhotoPrefix(orgId, id);

    // Снимки: настоящие (когда владелец даст) или заглушки.
    const kindOf = (a: AccidentPhotoSpec["art"]) => (a === "scene" ? "scene" : a === "own" ? "own_vehicle" : a === "other" ? "other_vehicle" : a === "plate" ? "other_plate_docs" : "signs");
    const assetOf = (a: AccidentPhotoSpec["art"]) => (a === "scene" ? "scenes/accident-scene.jpg" : a === "own" ? "scenes/accident-own.jpg" : a === "other" ? "scenes/accident-other.jpg" : null);
    const builtPhotos: { spec: AccidentPhotoSpec; jpeg: Buffer; id: string }[] = [];
    for (const [i, p] of spec.photos.entries()) {
      const key = assetOf(p.art);
      const real = key ? await ctx.asset(key) : null;
      const jpeg = real ?? (await accidentPhotoJpeg(p));
      const photoId = ctx.id(`accident:${spec.key}:photo:${i}`);
      builtPhotos.push({ spec: p, jpeg, id: photoId });
      const path = `${prefix}demo-${i + 1}-${kindOf(p.art)}.jpg`;
      const { error } = await admin.storage.from("documents").upload(path, jpeg, { contentType: "image/jpeg", upsert: true });
      if (error) throw new Error(`demo year — accident photo ${path}: ${error.message}`);
      photoCount++;
      if (lockedPhotoIds.has(photoId)) {
        // Снимок уже вшит в бланк и неудаляем: строку не трогаем, но след в журнале нужен и при повторе.
        evt("accident", id, "accident_photo_added", new Date(baseMs + (60 + i * 3) * 60_000).toISOString(), {}, author(spec.by));
        continue;
      }
      const uploadedAt = new Date(baseMs + (60 + i * 3) * 60_000);
      photoRows.push({
        id: photoId,
        organization_id: orgId,
        accident_id: id,
        file_path: path,
        kind: kindOf(p.art),
        note: "",
        taken_at: p.exif ? new Date(baseMs + (8 + i * 2) * 60_000).toISOString() : null,
        in_report_at: null,
        created_by: author(spec.by),
        created_at: ctx.past(uploadedAt.toISOString()),
      });
      evt("accident", id, "accident_photo_added", uploadedAt.toISOString(), {}, author(spec.by));
    }

    // Подписи ДТП.
    const sigPaths: Record<string, string> = {};
    for (const [i, role] of spec.signatures.entries()) {
      const signedAt = new Date(baseMs + (20 + i) * 60_000);
      const path = `${orgId}/accidents/${id}/${role}-${signedAt.getTime()}.png`;
      sigPaths[role] = path;
      sigFiles.push({ path, wave: role === "driver" ? driverId?.charCodeAt(2) ?? 1 : 2 });
      accSigRows.push({
        id: ctx.id(`accident:${spec.key}:sig:${role}`),
        organization_id: orgId,
        accident_id: id,
        role,
        signer_name: role === "driver" ? staffName(driverId) : spec.other?.name ?? "",
        signature_path: path,
        signed_at: ctx.past(signedAt.toISOString()),
        created_by: author(spec.by),
      });
      sigCount++;
    }

    // Другая сторона была внесена позже — след в журнале (без персональных данных).
    if (spec.other || spec.otherPlateOnly) evt("accident", id, "accident_party_changed", ctx.T(-spec.back, "10:40"), {}, author(spec.by));
    if (spec.void) evt("accident", id, "accident_voided", accRows.find((r) => r.id === id)!.voided_at as string);

    // Акт повреждений (+ метки, подписи, дозаполнение, связь, ремонт).
    if (spec.act) {
      const inspId = ctx.id(`accident:${spec.key}:act`);
      const actAt = ctx.past(ctx.T(-spec.back, "12:40"));
      inspections.push({
        id: inspId,
        organization_id: orgId,
        vehicle_id: vehicle.id,
        created_by: author(spec.by),
        status: "submitted",
        created_at: actAt,
        submitted_at: actAt,
        culprit_employee_id: null,
        culprit_note: null,
        repair_cost_estimate: null,
        estimate_note: null,
      });
      const markIds: string[] = [];
      for (const [i, m] of spec.act.marks.entries()) {
        const mid = ctx.id(`accident:${spec.key}:mark:${i}`);
        markIds.push(mid);
        marks.push({
          id: mid,
          organization_id: orgId,
          inspection_id: inspId,
          view: m.view,
          zone_id: m.zone,
          label: m.label,
          damage_type: m.type,
          severity: m.severity,
          comment: m.comment,
          points: m.points,
          mark_kind: m.kind ?? "point",
          source: "manual",
          created_at: actAt,
        });
      }
      completions.push({
        organization_id: orgId,
        inspection_id: inspId,
        fault: spec.fault,
        other_party_name: spec.other?.name ?? "",
        other_party_plate: spec.other?.plate ?? spec.otherPlateOnly?.plate ?? "",
        other_party_insurer: spec.other?.insurer ?? "",
        culprit_employee_id: spec.fault === "ours" ? driverId : null,
        culprit_note: spec.fault === "third_party" ? "Fremdverschulden, siehe Unfallbericht" : spec.fault === "ours" ? "Eigenverschulden des Fahrers" : "Verursacher unbekannt",
        repair_cost_estimate: spec.act.estimate,
        estimate_note: spec.act.estimateNote,
        created_by: author(spec.by),
        created_at: ctx.past(ctx.T(-spec.back + 1, "09:00")),
      });
      const dPath = `${orgId}/${inspId}/driver.png`;
      const iPath = `${orgId}/${inspId}/inspector.png`;
      sigFiles.push({ path: dPath, wave: 3 }, { path: iPath, wave: 0 });
      dmgSigRows.push(
        { organization_id: orgId, inspection_id: inspId, role: "driver", signer_employee_id: driverId, signer_user_id: null, signer_name: staffName(driverId), signature_path: dPath, signed_at: actAt },
        { organization_id: orgId, inspection_id: inspId, role: "inspector", signer_employee_id: null, signer_user_id: author(spec.by), signer_name: spec.by === "owner" ? ownerName : "Katharina Beck", signature_path: iPath, signed_at: actAt },
      );
      links.push({ organization_id: orgId, accident_id: id, inspection_id: inspId, linked_by: author(spec.by), linked_at: actAt });
      actCount++;
      if (spec.act.repairedDays != null) {
        const repId = ctx.id(`accident:${spec.key}:repair`);
        const repairedOn = ctx.D(-spec.back + spec.act.repairedDays);
        repairs.push({
          id: repId,
          organization_id: orgId,
          vehicle_id: vehicle.id,
          created_by: author(spec.by),
          note: spec.act.repairNote ?? "",
          repaired_at: repairedOn,
          actual_cost: spec.act.actualCost ?? null,
          created_at: ctx.past(ctx.T(-spec.back + spec.act.repairedDays, "14:00")),
        });
        for (const [i, mid] of markIds.entries()) {
          repairItems.push({ organization_id: orgId, repair_id: repId, mark_id: mid, resolution: i === 0 ? "replaced" : "repaired", created_at: ctx.past(ctx.T(-spec.back + spec.act.repairedDays, "14:00")) });
        }
      }
    }
    if (spec.reportBuiltDays != null) reportsToBuild.push({ spec, meta, photos: builtPhotos, sigPaths });
  }

  await uploadSignatures(admin, sigFiles);
  if (inspections.length) {
    await insertRows(admin, "vehicle_damage_inspections", inspections, "damage inspections");
    await insertRows(admin, "vehicle_damage_marks", marks, "damage marks");
    await insertRows(admin, "vehicle_damage_inspection_completions", completions, "damage completions");
    await insertRows(admin, "vehicle_damage_signatures", dmgSigRows, "damage signatures");
    await insertRows(admin, "accident_damage_inspections", links, "accident links");
  }
  if (repairs.length) {
    await insertRows(admin, "vehicle_damage_repairs", repairs, "repairs");
    await insertRows(admin, "vehicle_damage_repair_items", repairItems, "repair items");
  }
  await insertRows(admin, "accident_photos", photoRows, "accident_photos");
  await insertRows(admin, "accident_signatures", accSigRows, "accident_signatures");

  // Бланки Unfallbericht: путь пишем последним, снимки бланка становятся уликой.
  for (const rb of reportsToBuild) {
    try {
      const built = await buildReport(ctx, rb, staffName(rb.meta.driverId), ownerName);
      const id = accId(rb.spec.key);
      await must(admin.from("accidents").update({ report_path: built.path }).eq("id", id).eq("organization_id", orgId).select("id"), "report_path");
      const ids = rb.photos.map((p) => p.id).filter((pid) => !lockedPhotoIds.has(pid));
      if (ids.length) {
        await must(
          admin.from("accident_photos").update({ in_report_at: accRows.find((r) => r.id === id)!.report_built_at as string }).in("id", ids).select("id"),
          "photo in_report",
        );
      }
      reportCount++;
    } catch (e) {
      notes.push(`${rb.spec.key}: бланк не собран (${e instanceof Error ? e.message : String(e)})`);
      await must(admin.from("accidents").update({ report_built_at: null }).eq("id", accId(rb.spec.key)).select("id"), "report reset");
    }
  }

  // Витринное дело базы (seed-accident-case.ts) — со снимками и подписями, но без собранного бланка:
  // «урегулировано» без Unfallbericht читается неполным. Собираем его тем же документом.
  const baseAcc = (await must(
    readAll<Row>((a, b) =>
    admin
      .from("accidents")
      .select("id, vehicle_id, occurred_at, driver_id, policy_id, deductible, location_text, description, police_called, police_case_number, other_name, other_address, other_insurer, other_policy_number, other_make, other_plate, witnesses, fault, note, settled_on, report_path")
      .eq("organization_id", orgId)
      .not("id", "in", `(${accIds.join(",")})`)
      .is("report_path", null)
      .is("voided_at", null)
      .order("id")
      .range(a, b),
    ),
    "base accidents",
  )) as Row[];
  for (const b of baseAcc) {
    const bid = b.id as string;
    const sigs = (await must(admin.from("accident_signatures").select("role, signature_path").eq("accident_id", bid), "base acc sigs")) ?? [];
    const photos = (await must(admin.from("accident_photos").select("id, file_path, kind, in_report_at").eq("accident_id", bid).order("created_at"), "base acc photos")) ?? [];
    if (!sigs.some((x: { role: string }) => x.role === "driver") || photos.length === 0) continue;
    const vehicle = ctx.fleet.find((v) => v.id === b.vehicle_id);
    if (!vehicle) continue;
    const occurredDay = day(b.occurred_at as string);
    const back = Math.round((Date.parse(`${ctx.today}T00:00:00Z`) - Date.parse(`${occurredDay}T00:00:00Z`)) / 86_400_000);
    const at = new Intl.DateTimeFormat("de-DE", { timeZone: ctx.timezone, hour: "2-digit", minute: "2-digit" }).format(new Date(b.occurred_at as string));
    const links = (await must(admin.from("accident_damage_inspections").select("inspection_id").eq("accident_id", bid), "base acc links")) ?? [];
    const markRows = links.length
      ? (await must(admin.from("vehicle_damage_marks").select("label, comment").in("inspection_id", links.map((l: { inspection_id: string }) => l.inspection_id)), "base acc marks")) ?? []
      : [];
    const bPhotos: { spec: AccidentPhotoSpec; jpeg: Buffer; id: string }[] = [];
    for (const p of photos as { id: string; file_path: string; kind: string }[]) {
      const { data: blob, error } = await admin.storage.from("documents").download(p.file_path);
      if (error || !blob) continue;
      bPhotos.push({ id: p.id, jpeg: Buffer.from(await blob.arrayBuffer()), spec: { art: "scene", label: p.kind === "own_vehicle" ? "Unser Fahrzeug" : p.kind === "other_vehicle" ? "Fahrzeug Gegenseite" : "Unfallstelle", sub: "" } });
    }
    const spec: AccidentSpec = {
      key: `base-${bid}`,
      back,
      at,
      plate: vehicle.plate_number,
      fault: b.fault as AccidentSpec["fault"],
      place: b.location_text as string,
      description: b.description as string,
      police: b.police_called ? (b.police_case_number as string) : undefined,
      other: b.other_name
        ? { name: b.other_name as string, address: b.other_address as string, insurer: b.other_insurer as string, policy: b.other_policy_number as string, make: b.other_make as string, plate: b.other_plate as string }
        : undefined,
      witness: ((b.witnesses as { name: string; contact: string }[]) ?? [])[0],
      reportBuiltDays: 1,
      note: (b.note as string) ?? "",
      photos: [],
      signatures: [],
      act: { marks: (markRows as { label: string; comment: string }[]).map((m) => ({ view: "front" as const, zone: "", label: m.label, type: "other" as const, severity: "medium" as const, comment: m.comment ?? "", points: [] })), estimate: 0, estimateNote: "" },
      by: "owner",
    };
    const sigPaths = Object.fromEntries((sigs as { role: string; signature_path: string }[]).map((x) => [x.role, x.signature_path]));
    try {
      const built = await buildReport(
        ctx,
        { spec, meta: { vehicle, driverId: b.driver_id as string | null, policyId: (b.policy_id as string) ?? null, deductible: b.deductible == null ? null : Number(b.deductible) }, photos: bPhotos, sigPaths },
        staffName(b.driver_id as string | null),
        ownerName,
        bid,
      );
      await must(admin.from("accidents").update({ report_path: built.path, report_built_at: ctx.past(ctx.T(-back + 1, "10:20")) }).eq("id", bid).select("id"), "base report path");
      await must(admin.from("accident_photos").update({ in_report_at: ctx.past(ctx.T(-back + 1, "10:20")) }).in("id", bPhotos.map((p) => p.id)).select("id"), "base photo in_report");
      reportCount++;
    } catch (e) {
      notes.push(`base ${bid}: бланк не собран (${e instanceof Error ? e.message : String(e)})`);
    }
  }

  // Журнал: сначала убираем свой, потом пишем.
  const mine = [...fineIds, ...accIds];
  const oldEvents = (await must(
    readAll<{ id: string }>((a, b) =>
      admin.from("audit_log").select("id").eq("organization_id", orgId).in("entity_id", mine).in("entity_type", ["fine", "accident"]).order("id").range(a, b),
    ),
    "audit existing",
  )) as { id: string }[];
  await deleteByIds(admin, "audit_log", oldEvents.map((r: { id: string }) => r.id), "audit_log");
  await insertRows(admin, "audit_log", events, "audit_log");

  // ── 5. Итог: статусы приложения по ВСЕМ строкам фирмы (с базовыми) ──────────
  const allFines = await must(
    admin.from("fines").select("voided_at, paid_on, appealed_on, forwarded_on, driver_id, driver_name, driver_unresolved, is_history").eq("organization_id", orgId).limit(2000),
    "fines readback",
  );
  const allAcc = await must(
    admin.from("accidents").select("voided_at, settled_on, insurer_reported_on, report_path").eq("organization_id", orgId).limit(500),
    "accidents readback",
  );
  const statuses: Record<string, number> = {};
  const bump = (k: string) => (statuses[k] = (statuses[k] ?? 0) + 1);
  for (const f of allFines as Parameters<typeof fineStatus>[0][] & { is_history: boolean }[]) {
    const row = f as Parameters<typeof fineStatus>[0] & { is_history: boolean };
    bump(`fine:${fineStatus(row)}`);
    bump(`fine bucket:${fineBucket(row)}${row.is_history ? " (history)" : ""}`);
  }
  for (const a of allAcc as Parameters<typeof accidentStatus>[0][]) {
    bump(`accident:${accidentStatus(a)}`);
    bump(`accident bucket:${accidentBucket(a)}`);
  }

  return {
    rows: {
      fines: fineRows.length,
      fine_files: fineFileCount,
      accidents: accRows.length,
      accident_photos: photoCount,
      accident_signatures: sigCount,
      damage_acts: actCount,
      unfallbericht: reportCount,
      audit_log: events.length,
    },
    statuses,
    notes,
  };
}

// ── Unfallbericht ─────────────────────────────────────────────────────────────

/**
 * react-pdf под tsx (локальный засев): `@react-pdf/hyphenate` отдаёт подпути только по условию
 * `import`, а .tsx файлы tsx грузит как CJS — «Package subpath './en-us' is not defined». В сборке
 * Next (ночной сброс на Vercel) этой беды нет и первая попытка проходит. Поэтому до импорта
 * подсказываем резолверу CJS (Module._resolveFilename), где лежит файл подпути.
 */
async function loadPdfStack() {
  // Заранее, а не после падения: ESM-кэш запоминает неудачный импорт, и повтор получил бы ту же ошибку.
  if (!process.env.VERCEL) {
    const [{ default: Module, createRequire }, path] = await Promise.all([import("node:module"), import("node:path")]);
    const resolvable = (() => {
      try {
        createRequire(path.join(process.cwd(), "x.js")).resolve("@react-pdf/hyphenate/en-us");
        return true;
      } catch {
        return false;
      }
    })();
    if (!resolvable) {
      const patched = Module as unknown as { _resolveFilename: (request: string, ...rest: unknown[]) => string };
      const original = patched._resolveFilename;
      patched._resolveFilename = function (request: string, ...rest: unknown[]) {
        const m = /^@react-pdf\/hyphenate\/([\w-]+)$/.exec(request);
        if (m) return path.join(process.cwd(), "node_modules/@react-pdf/hyphenate/lib", `${m[1]}.js`);
        return original.call(this, request, ...rest);
      };
    }
  }
  return import("./incidents-pdf");
}

async function buildReport(
  ctx: YearCtx,
  rb: { spec: AccidentSpec; meta: { vehicle: YearVehicle; driverId: string | null; policyId: string | null; deductible: number | null }; photos: { spec: AccidentPhotoSpec; jpeg: Buffer }[]; sigPaths: Record<string, string> },
  driverName: string,
  ownerName: string,
  accidentId?: string,
): Promise<{ path: string }> {
  void ownerName;
  const { spec, meta } = rb;
  const { admin, companyId: orgId } = ctx;
  const { renderUnfallbericht } = await loadPdfStack();
  const id = accidentId ?? ctx.id(`accident:${spec.key}`);
  const builtMoment = ctx.past(ctx.T(-spec.back + (spec.reportBuiltDays ?? 1), "10:20"));
  const deDateTime = (iso: string) => `${formatDate(iso, ctx.timezone, "de")} ${new Intl.DateTimeFormat("de-DE", { timeZone: ctx.timezone, hour: "2-digit", minute: "2-digit" }).format(new Date(iso))}`;
  const sigOf = async (role: "driver" | "other_party", name: string) => {
    if (!rb.sigPaths[role]) return null;
    const png = await preparedSignature(await demoSignature(role === "driver" ? driverName.length : 2));
    return { png, signerName: name, signedAt: deDateTime(ctx.T(-spec.back, spec.at)) };
  };
  const policy = meta.policyId
    ? (await admin.from("insurance_policies").select("insurer, policy_number").eq("id", meta.policyId).maybeSingle()).data
    : null;
  const o = spec.other;
  const photos = await Promise.all(
    rb.photos.map(async (p) => ({
      jpeg: await downscalePhoto(p.jpeg),
      caption: `${p.spec.label} · hochgeladen ${deDateTime(ctx.T(-spec.back, spec.at))}`,
    })),
  );
  const damagePoints = (spec.act?.marks ?? []).map((m) => `${m.label} · ${m.comment}`);
  const data: UnfallberichtData = {
    plate: spec.plate,
    occurredDate: formatDate(ctx.T(-spec.back, spec.at), ctx.timezone, "de"),
    occurredTime: spec.at,
    locationText: spec.place,
    coords: spec.lat != null && spec.lng != null ? `${spec.lat.toFixed(5)}, ${spec.lng.toFixed(5)}` : null,
    witnesses: spec.witness ? [spec.witness] : [],
    description: spec.description,
    fault: spec.fault,
    sketches: [],
    zoneMarks: [],
    photos,
    photosOmitted: 0,
    noPhotosReason: null,
    policeCalled: Boolean(spec.police),
    policeCaseNumber: spec.police ?? "",
    note: spec.note ?? "",
    a: {
      title: "Fahrzeug A",
      holderName: "KEPwise Kurier",
      holderAddress: "",
      vehicleMakeModel: [meta.vehicle.make, meta.vehicle.model].filter(Boolean).join(" "),
      vehiclePlate: spec.plate,
      insurer: (policy as { insurer?: string } | null)?.insurer ?? "",
      policyNumber: (policy as { policy_number?: string } | null)?.policy_number ?? "",
      deductible: meta.deductible != null && spec.fault !== "third_party" ? `${meta.deductible.toFixed(2).replace(".", ",")} €` : null,
      driverName,
      damagePoints,
      signature: await sigOf("driver", driverName),
    },
    b: {
      title: "Fahrzeug B",
      holderName: o?.name ?? "",
      holderAddress: o?.address ?? "",
      vehicleMakeModel: o?.make ?? spec.otherPlateOnly?.make ?? "",
      vehiclePlate: o?.plate ?? spec.otherPlateOnly?.plate ?? "",
      insurer: o?.insurer ?? "",
      policyNumber: o?.policy ?? "",
      deductible: null,
      driverName: o?.name ?? "",
      damagePoints: [],
      signature: await sigOf("other_party", o?.name ?? ""),
    },
    company: "KEPwise Kurier",
    builtAt: deDateTime(builtMoment),
  };
  const file = await renderUnfallbericht(data);
  const local = new Intl.DateTimeFormat("sv-SE", { timeZone: ctx.timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(new Date(builtMoment));
  const path = `${orgId}/incidents/accidents/${id}/${unfallberichtFileName(local)}`;
  const { error } = await (admin as SupabaseClient).storage.from("documents").upload(path, file, { contentType: "application/pdf", upsert: true });
  if (error) throw new Error(error.message);
  return { path };
}
