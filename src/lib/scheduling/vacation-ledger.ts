// src/lib/scheduling/vacation-ledger.ts
// Отпуск по годам с переносом (спек 2026-10-01, «Часть 1. Resturlaub»).
// Чистая логика, без I/O.
//
//   carry(Y)     = override(Y)            если задан вручную (и год Y тогда «известен»)
//                = remaining(Y−1)⁺        если Y−1 «известен»
//                = 0, carryUnknown        иначе (только для Y > startYear)
//   remaining(Y) = balance_days − used(Y, ≥ as_of)   — год с якорем
//                = prorated(Y) + adjustment − used(Y)  — legacy (поправка уже включала перенос)
//                = carry(Y) + prorated(Y) − used(Y)    — обычный год
//
// В годах с якорем и legacy перенос не участвует: вписанная цифра покрывает всё,
// поэтому и ручной перенос такой строки не применяется.
import type { EmployeeVacationYear } from "@/types/database";
import { vacationBase, type InternshipDates } from "@/lib/personnel/internship";
import {
  proratedEntitlement,
  usedSince,
  vacationDaysUsed,
  type VacationLeaveLite,
  type VacationOpts,
  type VacationWeek,
} from "./vacation";

export type VacationYearRow = Pick<
  EmployeeVacationYear,
  "year" | "entitlement_days" | "adjustment" | "balance_days" | "balance_as_of" | "carryover_override"
>;

export interface VacationLedgerInput {
  /** Текущее право с карточки (vacation_days_per_year). */
  entitlement: number | null;
  /** Все отпуска сотрудника с startYear. */
  leaves: VacationLeaveLite[];
  rows: VacationYearRow[];
  /** Год заведения сотрудника (created_at в tz организации) — см. startYearOf. */
  startYear: number;
  /**
   * Год vacationBase (правило 2 «год известен»):
   *   число      — год начала отпускной базы;
   *   "pending"  — стажёр без контракта (vacationBase вернул null): база в будущем,
   *                значит любой год ≥ startYear известен, а права пока 0;
   *   null       — дат нет вовсе (vacationBase вернул undefined): правило 2 не действует.
   */
  baseYear: number | "pending" | null;
  opts: Omit<VacationOpts, "adjustment" | "adjustmentYear">;
}

export interface VacationYearBalance {
  year: number;
  mode: "anchor" | "legacy" | "computed";
  carry: number;
  carryIsManual: boolean;
  carryUnknown: boolean;
  /** Пропорциональное право года. */
  entitlement: number | null;
  used: number;
  usedFromCarry: number;
  carryLeft: number;
  remaining: number;
  anchor: { date: string; days: number } | null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function hasAnchor(r: VacationYearRow | undefined): r is VacationYearRow & { balance_days: number; balance_as_of: string } {
  return r != null && r.balance_days != null && r.balance_as_of != null;
}

function hasLegacy(r: VacationYearRow | undefined): boolean {
  return r != null && !hasAnchor(r) && Number(r.adjustment ?? 0) !== 0;
}

/** Режим года по его строке: якорь, legacy-поправка или расчёт. */
export function yearMode(rows: VacationYearRow[], year: number): VacationYearBalance["mode"] {
  const r = rows.find((x) => x.year === year);
  if (hasAnchor(r)) return "anchor";
  if (hasLegacy(r)) return "legacy";
  return "computed";
}

/**
 * Год отпускной базы для VacationLedgerInput.baseYear. vacationBase отвечает
 * тремя значениями, и сводить их через `?? null` нельзя:
 *   дата      → её год;
 *   null      → "pending" (практика без контракта: база в будущем);
 *   undefined → null (дат нет вовсе — правило 2 «год известен» не действует).
 */
export function baseYearOf(e: InternshipDates): number | "pending" | null {
  const base = vacationBase(e);
  if (base === undefined) return null;
  if (base === null) return "pending";
  return Number(base.slice(0, 4));
}

/**
 * Можно ли вписать остаток или перенос за год `year`: договор с будущего года
 * или практика без договора — вписывать нечего (спек 01.10, «Карточка, форма»).
 * Одно правило на форму карточки, форму добавления и сохранение.
 */
export function balanceEditable(baseYear: VacationLedgerInput["baseYear"], year: number): boolean {
  return baseYear !== "pending" && !(typeof baseYear === "number" && baseYear > year);
}

/** Поля сотрудника, из которых строится вход гроссбуха. */
export interface LedgerEmployee extends InternshipDates {
  created_at: string;
  vacation_days_per_year: number | null;
  vacation_prorated: boolean;
  employed_until: string | null;
}

/**
 * Вход гроссбуха для одного сотрудника — одно место на всех читателей
 * (карточка, /scheduling, сохранение формы). Опции расчёта — те же, что
 * карточка передавала remainingVacation: contractSince = vacationBase (три
 * состояния), год ухода — по § 5 BUrlG.
 */
export function ledgerInputFor(
  e: LedgerEmployee,
  leaves: VacationLeaveLite[],
  rows: VacationYearRow[],
  ctx: {
    timezone: string;
    week: VacationWeek;
    holidays?: ReadonlySet<string> | ReadonlyMap<string, unknown>;
  },
): VacationLedgerInput {
  return {
    entitlement: e.vacation_days_per_year,
    leaves,
    rows,
    startYear: startYearOf(e.created_at, ctx.timezone),
    baseYear: baseYearOf(e),
    opts: {
      week: ctx.week,
      holidays: ctx.holidays,
      employedSince: e.employed_since,
      employedUntil: e.employed_until,
      contractSince: vacationBase(e),
      prorated: e.vacation_prorated,
    },
  };
}

/**
 * Баланс отпуска за год `year`. null — в году нет ни права, ни якоря.
 * Цепочка считается итеративно от min(startYear, year).
 */
export function vacationYearBalance(input: VacationLedgerInput, year: number): VacationYearBalance | null {
  const rowsByYear = new Map<number, VacationYearRow>();
  for (const r of input.rows) rowsByYear.set(r.year, r);

  let prev: VacationYearBalance | null = null;
  let prevKnown = false;
  let result: VacationYearBalance | null = null;

  for (let y = Math.min(input.startYear, year); y <= year; y++) {
    const row = rowsByYear.get(y);
    const anchored = hasAnchor(row);
    const legacy = hasLegacy(row);

    // Год «известен»: якорь/поправка, ручной перенос, база отпуска с этого года
    // или позже, или цепочка. Ручной перенос — такое же «вписано кадровиком»,
    // как якорь: без него человек, у которого перенос вписали один раз,
    // через год снова стал бы «unbekannt» и попал в декабрьское напоминание.
    const known: boolean =
      y >= input.startYear &&
      (anchored ||
        legacy ||
        row?.carryover_override != null ||
        input.baseYear === "pending" ||
        (typeof input.baseYear === "number" && input.baseYear >= y) ||
        (prevKnown && y - 1 >= input.startYear));

    const ent = proratedEntitlement(row?.entitlement_days ?? input.entitlement, input.opts.employedSince, y, input.opts);
    const used = vacationDaysUsed(input.leaves, y, input.opts);

    let balance: VacationYearBalance | null;
    if (anchored) {
      const days = Number(row.balance_days);
      balance = {
        year: y,
        mode: "anchor",
        carry: 0,
        carryIsManual: false,
        carryUnknown: false,
        entitlement: ent,
        used,
        usedFromCarry: 0,
        carryLeft: 0,
        remaining: round2(days - usedSince(input.leaves, y, row.balance_as_of, input.opts)),
        anchor: { date: row.balance_as_of, days },
      };
    } else if (legacy) {
      balance =
        ent == null
          ? null
          : {
              year: y,
              mode: "legacy",
              carry: 0,
              carryIsManual: false,
              carryUnknown: false,
              entitlement: ent,
              used,
              usedFromCarry: 0,
              carryLeft: 0,
              remaining: round2(ent + Number(row!.adjustment) - used),
              anchor: null,
            };
    } else {
      let carry = 0;
      let carryIsManual = false;
      let carryUnknown = false;
      if (row?.carryover_override != null) {
        carry = Math.max(0, Number(row.carryover_override));
        carryIsManual = true;
      } else if (y > input.startYear) {
        if (prevKnown) carry = Math.max(0, prev?.remaining ?? 0);
        else carryUnknown = true;
      }
      carry = round2(carry);
      const usedFromCarry = Math.min(carry, used);
      balance =
        ent == null
          ? null
          : {
              year: y,
              mode: "computed",
              carry,
              carryIsManual,
              carryUnknown,
              entitlement: ent,
              used,
              usedFromCarry,
              carryLeft: round2(carry - usedFromCarry),
              remaining: round2(carry + ent - used),
              anchor: null,
            };
    }

    prev = balance;
    prevKnown = known;
    if (y === year) result = balance;
  }
  return result;
}

/**
 * Кадровик вписал «осталось сегодня» = shown. Сохраняем остаток ДО уже
 * заведённых отпусков с этой даты, чтобы показ сразу после сохранения был
 * ровно shown, а удалённый/добавленный позже отпуск двигал остаток.
 */
export function anchorForShown(
  shown: number,
  leaves: VacationLeaveLite[],
  asOf: string,
  opts: VacationLedgerInput["opts"],
): { balance_days: number; balance_as_of: string } {
  const year = Number(asOf.slice(0, 4));
  return { balance_days: round2(shown + usedSince(leaves, year, asOf, opts)), balance_as_of: asOf };
}

/** Год заведения сотрудника в часовом поясе организации (не UTC: 31.12 23:30 UTC — уже январь в Берлине). */
export function startYearOf(createdAtIso: string, timezone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: timezone, year: "numeric" }).formatToParts(
    new Date(createdAtIso),
  );
  return Number(parts.find((p) => p.type === "year")?.value);
}
