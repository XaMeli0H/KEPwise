// src/lib/demo/courier-rows-check.ts — правила миграции 245 для строк засева. Только для тестов.
//
// Сид вставляет дни курьеров служебным ключом, а сам блок в тестах не исполняется
// против базы: ошибку (вид без подписи, тур чужой локации, две живые строки на день)
// увидел бы только ночной сброс демо на проде — его `insert` бросает на любом отказе.
// Здесь то, что держат check-ограничения, уникальный индекс и триггер вставки
// `courier_day_entries_before_insert`, плюс правило пакетной вставки PostgREST.
import type { SeedRow } from "./fake-admin";

const KINDS = ["tour_help", "own_depot", "other_place", "frei", "note"];
const chars = (v: unknown) => Array.from(typeof v === "string" ? v : "").length;
const blank = (v: unknown) => typeof v !== "string" || v.trim() === "";

export interface CourierRowsContext {
  /** Что тем же засевом вставлено в `tours` и `employees` (нужны id и organization_id). */
  tours: SeedRow[];
  employees: SeedRow[];
  /** Компания локации: голова — она сама, депо — её parent; null — локация неизвестна. */
  companyOf: (orgId: string) => string | null;
}

/** Нарушения правил 245 в пачках вставки `courier_day_entries`; пусто — строки база примет. */
export function courierRowViolations(batches: SeedRow[][], ctx: CourierRowsContext): string[] {
  const out: string[] = [];
  const tourOrg = new Map(ctx.tours.map((t) => [t.id as string, t.organization_id as string]));
  const employeeOrg = new Map(ctx.employees.map((e) => [e.id as string, e.organization_id as string]));
  const live = new Set<string>();

  batches.forEach((batch, bi) => {
    // Пакетный INSERT строится по объединению ключей: строка без ключа получит NULL, а не умолчание.
    const shape = (r: SeedRow) => Object.keys(r).sort().join(",");
    const shapes = new Set(batch.map(shape));
    if (shapes.size > 1) out.push(`пачка ${bi}: разные наборы ключей — ${[...shapes].join(" | ")}`);

    for (const r of batch) {
      const at = `${String(r.kind)} ${String(r.plan_date)} ${String(r.employee_id)}`;
      const org = r.organization_id as string;
      if (!KINDS.includes(r.kind as string)) out.push(`${at}: вид вне списка`);
      if (typeof r.plan_date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(r.plan_date)) out.push(`${at}: plan_date не дата`);
      if (chars(r.label) > 60) out.push(`${at}: подпись длиннее 60`);
      if (chars(r.note) > 500) out.push(`${at}: заметка длиннее 500`);
      if (employeeOrg.get(r.employee_id as string) !== org) out.push(`${at}: сотрудник не из этой локации`);

      if (r.kind === "tour_help") {
        if (!r.tour_id || tourOrg.get(r.tour_id as string) !== org) out.push(`${at}: тур не из этой локации`);
        if (blank(r.label)) out.push(`${at}: нет подписи тура`);
      } else if (r.kind === "own_depot") {
        if (blank(r.label)) out.push(`${at}: нет подписи своего депо`);
      } else if (r.kind === "other_place") {
        if (blank(r.label)) out.push(`${at}: нет подписи места`);
        const place = (r.place_org_id as string | null | undefined) ?? null;
        if (place !== null) {
          if (place === org) out.push(`${at}: «другое место» — своя же локация`);
          const company = ctx.companyOf(org);
          if (company === null || ctx.companyOf(place) !== company) out.push(`${at}: место — локация другой компании`);
        }
      } else if (r.kind === "note") {
        if (blank(r.note)) out.push(`${at}: «только заметка» без текста`);
      }

      // Одна живая строка на курьера в день (уникальный индекс).
      if (r.removed_at === undefined || r.removed_at === null) {
        const key = `${org}|${String(r.plan_date)}|${String(r.employee_id)}`;
        if (live.has(key)) out.push(`${at}: вторая живая строка на тот же день`);
        live.add(key);
      }
    }
  });
  return out;
}
