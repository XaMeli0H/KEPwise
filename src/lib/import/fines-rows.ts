// src/lib/import/fines-rows.ts — план строк листа «Bußgelder»: что будет с каждой строкой.
//
// Чистая логика без I/O. Контекст (машины, люди, периоды работы, существующие дела)
// собирает fines-server.ts, а предпросмотр и запись читают ОДИН И ТОТ ЖЕ план —
// иначе то, что человек подтвердил, и то, что записано, разойдутся. Правила — спек
// docs/superpowers/specs/2026-10-26-fines-import-design.md § 6.0–6.4, решения 10–12.
// Результат выровнен со входом: строка i плана — строка i файла.
import { todayIn } from "@/lib/i18n/datetime";
import { fineNeedsAmount } from "@/lib/incidents/fine-status";
import { momentToUtcIso } from "@/lib/incidents/form-input";
import type { FineKind, FineStatusDateField } from "@/types/database";
import { normRef } from "./duplicates";
import {
  driverNameKeys,
  employeeNameKeys,
  fold,
  parseFineAmount,
  parseFineDate,
  parseFineStatus,
  parseOccurredTime,
  parseViolation,
  plateKey,
  stripLegalForm,
  type FineStatusOutcome,
} from "./fines-parse";
import type { FineCandidate } from "./schema";

export interface FineRowContext {
  /** Организация, в которую пишем (для `organization_id` вставки). */
  organizationId: string;
  /** Названия своей фирмы и головной: такое имя в колонке водителя — «платит фирма». */
  orgNames: string[];
  vehicles: { id: string; plate_number: string }[];
  people: { id: string; first_name: string; last_name: string; full_name: string; archived_at: string | null }[];
  periods: Map<string, { starts_on: string; ends_on: string | null }[]>;
  existingCaseKeys: Set<string>;
  existingFallbackKeys: Set<string>;
  importDay: string;
  tz: string;
}

export type FinePlanNote = {
  action: "create" | "skip";
  code?: "no_date" | "plate_required" | "duplicate" | "merged_away";
  warnings: string[];
  vehicle: "linked" | "text" | "ambiguous";
  driver: "linked" | "text" | "ambiguous" | "later_hire" | "company" | "none";
  mergedFrom?: number;
  amountMissing: boolean;
  /** Чем кончится дело после импорта (по статусу из таблицы) — чтобы предпросмотр показал исход, а не только сумму. */
  outcome: FineOutcome;
};

export type FineOutcome = "received" | "forwarded" | "paid" | "paid_by_driver" | "appealed" | "company";

/** Исход дела по тому, что будет записано: оплата сильнее отправки, «платит фирма» — когда статуса нет. */
export function fineOutcomeOf(
  f: Pick<FineInsert, "paid_on" | "charged_to_driver" | "appealed_on" | "forwarded_on" | "driver_unresolved"> | null,
): FineOutcome {
  if (!f) return "received";
  if (f.paid_on) return f.charged_to_driver ? "paid_by_driver" : "paid";
  if (f.appealed_on) return "appealed";
  if (f.forwarded_on) return "forwarded";
  if (f.driver_unresolved) return "company";
  return "received";
}

export interface FineInsert {
  organization_id: string;
  vehicle_id: string | null;
  plate_text: string;
  occurred_at: string;
  kind: FineKind;
  secondary_kind: FineKind | null;
  speed_excess_kmh: number | null;
  amount: number | null;
  location: string;
  case_number: string;
  driver_id: string | null;
  driver_source: "manual" | null;
  driver_unresolved: boolean;
  driver_name: string;
  forwarded_on: string | null;
  paid_on: string | null;
  appealed_on: string | null;
  charged_to_driver: boolean;
  charged_amount: number | null;
  estimated_dates: FineStatusDateField[];
  note: string;
  import_run_id: string | null;
  created_by: string | null;
}

export type FineRowResult = { note: FinePlanNote; insert: FineInsert | null; sourceRows: number[] };

export function planNote(r: FineRowResult): FinePlanNote {
  return r.note;
}

const clean = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim();
const ddmmyyyy = (iso: string) => iso.split("-").reverse().join(".");
// Дату из таблицы в заметке показываем как немецкую (dd.mm.yyyy), если она прочиталась;
// не прочиталась — оставляем текст человека как есть, ничего не выдумывая.
const shownDate = (raw: unknown) => {
  const d = parseFineDate(raw);
  return d ? ddmmyyyy(d) : clean(raw);
};
const NO_DRIVER = /^[?\-–]*$/;
const DRIVER_LABEL = /^(?:(?:fahrer(?:\/in)?|name)\s*:\s*|fahrer\s+)/i; // «Fahrer: Sigma» — подпись поля, не часть имени

/** Ключ запасного сравнения дубля, когда у дела нет номера. Общий для плана и загрузчика. */
export function fineFallbackKey(day: string, plate: string, amount: number | null): string {
  return `${day}|${plateKey(plate)}|${amount ?? ""}`;
}

function parseTime(raw: unknown) {
  const text = String(raw ?? "").trim();
  return parseOccurredTime(/^\d+(?:[.,]\d+)?$/.test(text) ? Number(text.replace(",", ".")) : text);
}

function firstWord(s: string): string {
  return s.split(" ")[0] ?? "";
}

function isCompany(value: string, orgNames: string[]): boolean {
  const v = fold(stripLegalForm(value));
  if (!v) return false;
  return orgNames.some((n) => {
    const c = fold(stripLegalForm(n));
    if (!c) return false;
    if (v === c) return true;
    // Одно слово, равное первому слову фирмы: «Sigma». «Sigma R.» — уже человек.
    return !v.includes(" ") && v.length >= 4 && v === firstWord(c);
  });
}

function employedOn(
  p: FineRowContext["people"][number],
  day: string,
  periods: FineRowContext["periods"],
  tz: string,
): boolean {
  const list = periods.get(p.id);
  // День архивации — по часовому поясу фирмы: ночью по Берлину UTC-срез даёт вчера.
  if (!list || list.length === 0) return !(p.archived_at && todayIn(tz, new Date(p.archived_at)) < day);
  return list.some((x) => x.starts_on <= day && (x.ends_on === null || day <= x.ends_on));
}

type DriverPlan = {
  kind: FinePlanNote["driver"];
  driverId: string | null;
  unresolved: boolean;
  name: string;
};

function matchDriver(
  value: string,
  day: string,
  ctx: FineRowContext,
  nameIndex: Map<string, Set<string>>,
): DriverPlan {
  value = value.replace(DRIVER_LABEL, "").trim();
  if (NO_DRIVER.test(value.replace(/\s+/g, ""))) return { kind: "none", driverId: null, unresolved: false, name: "" };
  if (isCompany(value, ctx.orgNames)) return { kind: "company", driverId: null, unresolved: true, name: value };
  const ids = new Set<string>();
  for (const k of driverNameKeys(value)) for (const id of nameIndex.get(k) ?? []) ids.add(id);
  if (ids.size === 0) return { kind: "text", driverId: null, unresolved: false, name: value };
  if (ids.size > 1) return { kind: "ambiguous", driverId: null, unresolved: false, name: value };
  const person = ctx.people.find((p) => p.id === [...ids][0])!;
  return employedOn(person, day, ctx.periods, ctx.tz)
    ? { kind: "linked", driverId: person.id, unresolved: false, name: value }
    : { kind: "later_hire", driverId: null, unresolved: false, name: value };
}

const PAID: FineStatusOutcome[] = ["paid", "paid_by_driver"];

export function planFineRows(rows: FineCandidate[], ctx: FineRowContext): FineRowResult[] {
  const plateIndex = new Map<string, string[]>();
  for (const v of ctx.vehicles) {
    const k = plateKey(v.plate_number);
    if (k) plateIndex.set(k, [...(plateIndex.get(k) ?? []), v.id]);
  }
  const nameIndex = new Map<string, Set<string>>();
  for (const p of ctx.people) {
    for (const k of employeeNameKeys(p.first_name, p.last_name, p.full_name)) {
      const set = nameIndex.get(k) ?? new Set<string>();
      set.add(p.id);
      nameIndex.set(k, set);
    }
  }

  // Слияние повторов: то же дело и та же машина; получатель — последняя строка файла.
  const groups = new Map<string, number[]>();
  rows.forEach((r, i) => {
    const c = normRef(clean(r.case_number));
    const p = plateKey(clean(r.plate));
    // В группу идут только строки, которые будут созданы: без даты или номера строка
    // получает свой пропуск и не стирает дело.
    if (c && p && parseFineDate(r.occurred_on)) groups.set(`${c}|${p}`, [...(groups.get(`${c}|${p}`) ?? []), i]);
  });
  const mergedAway = new Set<number>();
  const receiverOf = new Map<number, number[]>();
  for (const idxs of groups.values()) {
    if (idxs.length < 2) continue;
    idxs.slice(0, -1).forEach((i) => mergedAway.add(i));
    receiverOf.set(idxs[idxs.length - 1], idxs);
  }
  const rowNo = (i: number) => rows[i].row ?? i + 1;

  return rows.map((r, i): FineRowResult => {
    const plate = clean(r.plate);
    const vehicleIds = plateIndex.get(plateKey(plate)) ?? [];
    const vehicle: FinePlanNote["vehicle"] =
      vehicleIds.length === 1 ? "linked" : vehicleIds.length > 1 ? "ambiguous" : "text";
    const skip = (code: NonNullable<FinePlanNote["code"]>, extra: Partial<FinePlanNote> = {}): FineRowResult => ({
      note: { action: "skip", code, warnings: [], vehicle, driver: "none", amountMissing: false, outcome: "received", ...extra },
      insert: null,
      sourceRows: [rowNo(i)],
    });

    if (mergedAway.has(i)) return skip("merged_away");
    const day = parseFineDate(r.occurred_on);
    if (!day) return skip("no_date");
    if (!plateKey(plate)) return skip("plate_required");

    const warnings: string[] = [];
    const violLines: string[] = [];
    const statusLines: string[] = [];
    const amountLines: string[] = [];
    const timeLines: string[] = [];
    const dateLines: string[] = [];
    const earlierLines: string[] = [];
    const warn = (w: string) => {
      if (!warnings.includes(w)) warnings.push(w);
    };
    // Нарушение «из будущего» — вероятно, опечатка в году; строку создаём, но показываем.
    if (day > ctx.importDay) warn("occurred_in_future");

    const viol = parseViolation(clean(r.violation));
    if (clean(r.violation) && (!viol.fullyRecognized || viol.kind === "other")) {
      violLines.push(`Verstoßart in Tabelle: ${clean(r.violation)}`);
      if (!viol.fullyRecognized) warn("violation_unknown");
    }

    const { amount, note: amountNote } = parseFineAmount(r.amount);
    if (amountNote) {
      warn("amount_text");
      amountLines.push(`Betrag in Tabelle: ${amountNote}`);
    }
    const time = parseTime(r.occurred_time);
    if (time.note) {
      warn("time_text");
      timeLines.push(`Uhrzeit in Tabelle: ${time.note}`);
    }

    const driver = matchDriver(clean(r.driver), day, ctx, nameIndex);

    // Статус → даты (§ 6.3).
    const st = parseFineStatus(clean(r.status));
    const statusText = clean(r.status);
    const outcome = st.outcome;
    if (!st.recognized) {
      warn("status_unknown");
      if (statusText) statusLines.push(`Status in Tabelle: ${statusText}`);
    }
    let tableDateHandled = false;
    const dates: Partial<Record<FineStatusDateField, string>> = {};
    const estimated: FineStatusDateField[] = [];
    let charged = false;
    let chargedAmount: number | null = null;
    const field: FineStatusDateField | null =
      outcome === "forwarded" ? "forwarded_on" : outcome === "appealed" ? "appealed_on" : PAID.includes(outcome) ? "paid_on" : null;

    if (field && PAID.includes(outcome) && amount === null) {
      warn("paid_without_amount");
      tableDateHandled = true;
      if (clean(r.status_on)) dateLines.push(`Datum in Tabelle: ${shownDate(r.status_on)}`);
      if (st.recognized && statusText) statusLines.push(`Status in Tabelle: ${statusText}`);
    } else if (field) {
      // Дата: из текста статуса — точная; из колонки — точная для «отправлено/обжаловано»
      // и приблизительная для оплаты (там это дата письма, не оплаты).
      const tableDate = parseFineDate(r.status_on);
      const candidates: { date: string | null; shown: string; exact: boolean }[] = [
        { date: st.dateFromText, shown: st.dateFromText ? ddmmyyyy(st.dateFromText) : "", exact: true },
        { date: tableDate, shown: shownDate(r.status_on), exact: !PAID.includes(outcome) },
      ];
      let date: string | null = null;
      let exact = false;
      // Прочитанная дата может не подойти (раньше нарушения / в будущем) — тогда пробуем
      // следующую, колонку «дата статуса», и только потом сдаёмся оценкой. Отвергнутая
      // дата не пропадает: предупреждение на строке и её значение в заметке.
      for (const c of candidates) {
        if (!c.date) continue;
        if (c.date < day || c.date > ctx.importDay) {
          warn(c.date < day ? "date_before_offence" : "date_in_future");
          if (!dateLines.includes(`Datum in Tabelle: ${c.shown}`)) dateLines.push(`Datum in Tabelle: ${c.shown}`);
          continue;
        }
        date = c.date;
        exact = c.exact;
        tableDateHandled = c.date === tableDate;
        break;
      }
      dates[field] = date ?? ctx.importDay;
      if (!date || !exact) {
        if (!estimated.includes(field)) estimated.push(field);
        warn("estimated_date");
      }
      if (outcome === "paid_by_driver") {
        charged = true;
        chargedAmount = amount;
      }
    }

    // Ничего из таблицы не теряем: дата, которой статус не воспользовался, уходит в заметку.
    if (clean(r.status_on) && !tableDateHandled && !dateLines.length) {
      dateLines.push(`Datum in Tabelle: ${shownDate(r.status_on)}`);
    }

    // Слияние: даты прежних строк уходят в заметку получателя.
    const group = receiverOf.get(i);
    if (group) {
      const earlier = group
        .slice(0, -1)
        .map((j) => shownDate(rows[j].status_on))
        .filter(Boolean);
      if (earlier.length) earlierLines.push(`Frühere Zustellungen: ${earlier.join(", ")}`);
    }

    const userNote = clean(r.note);
    const note = [userNote, ...violLines, ...statusLines, ...amountLines, ...timeLines, ...dateLines, ...earlierLines].filter(Boolean).join("\n");

    const insert: FineInsert = {
      organization_id: ctx.organizationId,
      vehicle_id: vehicle === "linked" ? vehicleIds[0] : null,
      plate_text: plate,
      occurred_at: momentToUtcIso(`${day}T${time.time}`, ctx.tz),
      kind: viol.kind,
      secondary_kind: viol.secondaryKind,
      speed_excess_kmh: viol.speedExcessKmh,
      amount,
      location: clean(r.location),
      case_number: clean(r.case_number),
      driver_id: driver.driverId,
      driver_source: driver.driverId ? "manual" : null,
      driver_unresolved: driver.unresolved,
      driver_name: driver.name,
      forwarded_on: dates.forwarded_on ?? null,
      paid_on: dates.paid_on ?? null,
      appealed_on: dates.appealed_on ?? null,
      charged_to_driver: charged,
      charged_amount: chargedAmount,
      estimated_dates: estimated,
      note,
      import_run_id: null,
      created_by: null,
    };

    const caseKey = normRef(insert.case_number);
    const duplicate = caseKey
      ? ctx.existingCaseKeys.has(caseKey)
      : ctx.existingFallbackKeys.has(fineFallbackKey(day, plate, amount));

    return {
      note: {
        action: duplicate ? "skip" : "create",
        ...(duplicate ? { code: "duplicate" as const } : {}),
        warnings,
        vehicle,
        driver: driver.kind,
        ...(group ? { mergedFrom: group.length } : {}),
        amountMissing: fineNeedsAmount({ ...insert, voided_at: null }),
        outcome: fineOutcomeOf(insert),
      },
      insert,
      sourceRows: group ? group.map(rowNo) : [rowNo(i)],
    };
  });
}
