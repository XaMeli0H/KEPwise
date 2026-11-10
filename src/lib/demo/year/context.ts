// src/lib/demo/year/context.ts — общий контекст частей «год работы» демо-фирмы.
//
// Заказ владельца 10.11: демо обязано показывать РЕАЛЬНЫЙ объём — как после года работы
// в программе, со всеми статусами каждого раздела и заполненными до конца карточками
// (фото, чек, история, передачи, подписи). «Три штрафа, все оплачены» человек читает как
// «тут нечего вести». Правило «ничего красного» от 29.09 этим заказом снято: просроченное и
// неоплаченное тоже видно — в жизни оно есть, и программа как раз про то, чтобы его разобрать.
//
// Часть (./<раздел>.ts) наполняет ОДИН раздел и держит правила:
//   * идемпотентность — id своих строк детерминированы (`ctx.id`), перед вставкой часть
//     убирает их же; где таблица только пополняется — часть рассчитана на свежую фирму
//     и говорит об этом в шапке файла;
//   * даты — только от `ctx.today` / `ctx.now` (D, T): через месяц демо выглядит так же;
//   * случайность — только `ctx.rand("метка")`: пересев даёт тот же экран, не лотерею;
//   * люди и машины — из `ctx.staff` / `ctx.fleet`, не новые: штраф, акт и чат говорят об
//     одних и тех же людях;
//   * файлы (фото, чеки) — через `ctx.asset`: в функции Vercel диска нет, загрузчик приходит
//     снаружи; нет файла — карточка остаётся без него, засев не падает.
//
// Работает и в функции Vercel (ночной сброс), и под tsx: без fs, dotenv и process.exit.
import type { SupabaseClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { todayIn } from "@/lib/i18n/datetime";
import { addDaysIso } from "@/lib/marktzugang/dates";
import { zonedInstant } from "./time";

export interface YearEmployee {
  id: string;
  organization_id: string;
  full_name: string;
  employee_code: string | null;
  job_role: string | null;
  is_flex: boolean;
  user_id: string | null;
  photo_path: string | null;
}

export interface YearVehicle {
  id: string;
  organization_id: string;
  plate_number: string;
  make: string | null;
  model: string | null;
  year: number | null;
  status: string;
  fuel_type: string | null;
  current_odometer: number | null;
  assigned_employee_id: string | null;
  tour_id: string | null;
}

export interface YearPartSummary {
  /** Сколько строк легло, по таблицам. */
  rows: Record<string, number>;
  /** Сколько записей в каждом статусе раздела — названия как в коде приложения. */
  statuses?: Record<string, number>;
  notes?: string[];
}

/** Загрузчик файла демо по ключу (`stock/inv-monitor.jpg`, `faces/m1.webp`); null — файла нет. */
export type DemoAssetLoader = (key: string) => Promise<Buffer | null>;

export interface YearCtx {
  admin: SupabaseClient;
  /** Головная организация демо-фирмы: все части пишут в неё. */
  companyId: string;
  ownerUserId: string;
  /** Полное имя → id пользователя, у кого есть вход (владелец и аккаунты состава). */
  userByName: Map<string, string>;
  now: Date;
  /** «Сегодня» по поясу фирмы, YYYY-MM-DD. */
  today: string;
  timezone: string;
  /** Дата «сегодня + n дней». */
  D(n: number): string;
  /** Момент «сегодня + n дней, ЧЧ:ММ по поясу фирмы» в ISO. Сегодняшнее — проверяй, что не в будущем (`ctx.past`). */
  T(n: number, hhmm: string): string;
  /** Тот же момент, но не позже «минуту назад»: запись сегодняшнего дня не должна оказаться в будущем. */
  past(iso: string): string;
  /** Сотрудники головной площадки (включая владельца), не архивные, по табельному номеру. */
  staff: YearEmployee[];
  /** Водители головной площадки: Stammfahrer, FLEX и стажёр. */
  drivers: YearEmployee[];
  /** Машины головной площадки, не архивные, по госномеру. */
  fleet: YearVehicle[];
  employee(nameOrCode: string): YearEmployee;
  vehicle(plate: string): YearVehicle;
  /** Водитель, закреплённый за машиной сейчас (или null). */
  driverOf(vehicle: YearVehicle): YearEmployee | null;
  asset: DemoAssetLoader;
  /** Детерминированный генератор 0…1 по метке. */
  rand(seed: string): () => number;
  /** Детерминированный UUID строки части: один и тот же для (фирма, метка) — по нему часть убирает своё при повторе. */
  id(label: string): string;
}

export async function must<T>(p: PromiseLike<{ data: T; error: { message: string } | null }>, what: string): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(`demo year — ${what}: ${error.message}`);
  return data;
}

/**
 * Вставка пачками по 400. Строки пачки должны иметь ОДИН набор ключей: PostgREST строит один
 * INSERT по объединению ключей и подставляет NULL (не умолчание схемы) там, где ключа нет.
 */
export async function insertRows(admin: SupabaseClient, table: string, rows: Record<string, unknown>[], what = table): Promise<void> {
  for (let i = 0; i < rows.length; i += 400) {
    await must(admin.from(table).insert(rows.slice(i, i + 400)), `${what} insert`);
  }
}

/** Удалить свои строки по списку id (пачками): повторный запуск части не плодит дубли. */
export async function deleteByIds(admin: SupabaseClient, table: string, ids: string[], what = table): Promise<void> {
  for (let i = 0; i < ids.length; i += 200) {
    await must(admin.from(table).delete().in("id", ids.slice(i, i + 200)).select("id"), `${what} clear`);
  }
}

/** mulberry32 от строки-метки. */
function prng(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** UUID из sha256(метки): формат v4-подобный, детерминированный. */
function stableUuid(key: string): string {
  const h = createHash("sha256").update(key).digest("hex");
  const variant = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export async function loadYearContext(
  admin: SupabaseClient,
  opts: { companyId: string; ownerUserId: string; timezone: string; now?: Date; asset?: DemoAssetLoader },
): Promise<YearCtx> {
  const { companyId, ownerUserId, timezone } = opts;
  const now = opts.now ?? new Date();
  const today = todayIn(timezone, now);
  const staff = (await must(
    admin
      .from("employees")
      .select("id, organization_id, full_name, employee_code, job_role, is_flex, user_id, photo_path")
      .eq("organization_id", companyId)
      .is("archived_at", null)
      .order("employee_code")
      .limit(500),
    "staff",
  )) as YearEmployee[];
  const fleet = (await must(
    admin
      .from("vehicles")
      .select("id, organization_id, plate_number, make, model, year, status, fuel_type, current_odometer, assigned_employee_id, tour_id")
      .eq("organization_id", companyId)
      .eq("is_archived", false)
      .order("plate_number")
      .limit(500),
    "fleet",
  )) as YearVehicle[];

  const userByName = new Map<string, string>();
  for (const e of staff) if (e.user_id) userByName.set(e.full_name, e.user_id);

  const byKey = new Map<string, YearEmployee>();
  for (const e of staff) {
    byKey.set(e.full_name, e);
    if (e.employee_code) byKey.set(e.employee_code, e);
  }
  const byPlate = new Map(fleet.map((v) => [v.plate_number, v]));
  const byId = new Map(staff.map((e) => [e.id, e]));
  const latest = now.getTime() - 60_000;

  return {
    admin,
    companyId,
    ownerUserId,
    userByName,
    now,
    today,
    timezone,
    D: (n) => addDaysIso(today, n),
    T: (n, hhmm) => zonedInstant(addDaysIso(today, n), hhmm, timezone),
    past: (iso) => (Date.parse(iso) > latest ? new Date(latest).toISOString() : iso),
    staff,
    drivers: staff.filter((e) => e.job_role === "driver"),
    fleet,
    employee(key) {
      const e = byKey.get(key);
      if (!e) throw new Error(`demo year: сотрудника «${key}» нет в составе`);
      return e;
    },
    vehicle(plate) {
      const v = byPlate.get(plate);
      if (!v) throw new Error(`demo year: машины «${plate}» нет в парке`);
      return v;
    },
    driverOf: (v) => (v.assigned_employee_id ? (byId.get(v.assigned_employee_id) ?? null) : null),
    asset: opts.asset ?? (async () => null),
    rand: prng,
    id: (label) => stableUuid(`${companyId}:${label}`),
  };
}
