// src/lib/inspection/odometer.ts — пробег на обходе машины (Fahrzeugkontrolle).
//
// Решение владельца 21.09: отдельного экрана «Обход одометра» (/fuel/odometer) больше
// нет, показание снимают на обходе — тогда, когда человек раз в месяц и так стоит рядом
// с машиной. РАБОТА не изменилась: одно показание на машину в месяц, из расстояния между
// показаниями считается расход. Изменился дом, поэтому здесь живёт то, что раньше
// считал экран обхода: «за этот месяц показания ещё нет» и подсказка из карточки машины.
//
// Выборки ограничены `.limit()`/`readAll`: `vehicle_odometer_entries` растёт без потолка
// (телематика пишет по строке в сутки), а PostgREST молча отдаёт первую тысячу строк со
// статусом 200 — «показаний за месяц нет» на обрезанной выборке было бы врать.
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { authorNames } from "@/lib/auth/authors";
import { isUsableReading } from "@/lib/fuel/calc";
import { canVoidSource } from "@/lib/fuel-audit/odometer-journal";
import { localToUtcIso } from "@/lib/fuel-audit/normalize";
import { DEFAULT_TIMEZONE, todayIn } from "@/lib/i18n/datetime";
import { loadVehicleOdometerTraces } from "@/lib/fleet/odometer-trace-server";
import { findPointTrace } from "@/lib/fleet/odometer-trace-match";
import type { TraceSource } from "@/lib/telematics/odometer-prefill";

/** Сколько последних показаний показываем в карточке обхода: дальше телефон не читают. */
const RECENT_ENTRIES = 5;

export type OdometerJournalEntry = {
  id: string;
  odometer: number;
  recordedAt: string;
  source: string;
  voidedAt: string | null;
  voidReason: string;
  /** Кто внёс: через месяц «чьё это показание» — первый вопрос к спорной точке. */
  authorName: string | null;
  /** Id автора (auth.users) — по нему точке Check-up/ремонта подбирается след (`findPointTrace`). */
  recordedBy: string | null;
  canVoid: boolean;
  /** Акт передачи, с которым связана точка (221); след акта лежит под его id. */
  handoverId?: string | null;
  /** Откуда число: «с трекера» / «вручную (трекер: N км)»; нет следа (старая запись) — нет поля. */
  trace?: TraceSource;
};

/**
 * Дописывает записям журнала след источника (спек 2026-10-17). След ручных и обходных точек
 * лежит под id самой точки, актовых — под id акта, а у точек Check-up и ремонта — под id
 * осмотра/ремонта и находится по числу, автору и минуте записи (`findPointTrace`, та же
 * логика, что в общей истории машины; решение 18.10 в qa/decisions.md). Старая запись без
 * следа остаётся как есть. Следы читаются по машине целиком — журнал здесь всегда одной машины.
 */
export async function withOdometerTraces(
  org: { id: string; parent_id?: string | null },
  vehicleId: string,
  entries: OdometerJournalEntry[],
): Promise<OdometerJournalEntry[]> {
  if (entries.length === 0) return entries;
  const traces = await loadVehicleOdometerTraces(org, vehicleId);
  if (traces.length === 0) return entries;
  return entries.map((e) => {
    const trace = findPointTrace(
      { id: e.id, source: e.source, odometer: e.odometer, recordedAt: e.recordedAt, recordedBy: e.recordedBy, handoverId: e.handoverId },
      traces,
    );
    return trace ? { ...e, trace } : e;
  });
}

export type VehicleOdometerState = {
  /** Последнее живое пригодное показание журнала — «прошлое показание» у поля ввода. */
  last: { odometer: number; recordedAt: string } | null;
  /** Есть ли живое пригодное показание за ТЕКУЩИЙ месяц в поясе фирмы. */
  thisMonth: boolean;
  /** Последние показания журнала — здесь же неверное и аннулируют. */
  recent: OdometerJournalEntry[];
};

/** Первое мгновение текущего месяца в поясе фирмы, в UTC. */
export function monthStartIso(tz: string | null | undefined, today?: string): string {
  const day = today ?? todayIn(tz);
  // Пояс фирмы, а не UTC: 1 сентября в 00:30 по Берлину в UTC — ещё 31 августа, и
  // показание, снятое ночью, ушло бы в прошлый месяц.
  return localToUtcIso(`${day.slice(0, 7)}-01T00:00`, tz?.trim() ? tz : DEFAULT_TIMEZONE);
}

/**
 * Машины, у которых за текущий месяц ЕСТЬ живое пригодное показание.
 *
 * Источник не важен: показание от телематики или из акта передачи закрывает месяц так
 * же, как снятое на обходе — работа была «одно показание в месяц», а не «одно нажатие
 * на этом экране». Требовать второе значило бы гонять человека к машине зря.
 *
 * `isUsableReading` отсекает нули: точка «0 км» — пустое поле, доехавшее до журнала
 * передачей авто (до 169), а не измерение. Считать её показанием месяца значит закрыть
 * машине пробел числом, из которого расход всё равно не посчитается.
 */
export async function vehiclesWithReadingThisMonth(
  orgId: string,
  tz: string | null | undefined,
): Promise<Set<string> | null> {
  const supabase = await createClient();
  const { data, error } = await readAll<{ vehicle_id: string; odometer: number; voided_at: string | null }>(
    (from, to) =>
      supabase
        .from("vehicle_odometer_entries")
        .select("vehicle_id, odometer, voided_at")
        .eq("organization_id", orgId)
        .gte("recorded_at", monthStartIso(tz))
        .is("voided_at", null)
        .order("vehicle_id")
        .order("id")
        .range(from, to),
  );
  // Отказ выборки — не «показаний нет»: пустое множество покрасило бы весь парк в
  // «нет пробега». Молчим о месяце, а не врём: `null` = «не знаем», и список обходов
  // не помечает машины (L9, 27.09 — раньше здесь возвращалось пустое множество).
  if (error) {
    console.error("[inspection-odometer] month readings:", error.message);
    return null;
  }
  const out = new Set<string>();
  for (const row of data) if (isUsableReading(row.odometer)) out.add(row.vehicle_id);
  return out;
}

/**
 * Состояние пробега одной машины для карточки обхода.
 *
 * Три отдельных запроса с `.limit()`, а не одна выборка всей истории: у машины с
 * телематикой в журнале тысячи строк, и читать их ради «прошлого показания» значит
 * платить секундой за каждое открытие обхода.
 *
 * Счётчик карточки (`vehicles.current_odometer`) сюда не приходит нарочно: строка
 * машины у страницы уже есть, и второй её запрос был бы лишней ступенькой. Решение
 * «предложить число из карточки» принимает страница — по `last === null`.
 */
export async function getVehicleOdometerState(
  orgId: string,
  vehicleId: string,
  tz: string | null | undefined,
  /** Организация сессии: нужна, чтобы подписать записи следом источника. */
  org: { id: string; parent_id?: string | null },
): Promise<VehicleOdometerState> {
  const supabase = await createClient();
  const select = "id, odometer, recorded_at, recorded_by, source, voided_at, void_reason, handover_id";

  const [lastRes, monthRes, recentRes] = await Promise.all([
    // Прошлое показание: последняя ЖИВАЯ точка. `odometer` > 0 — в запросе, а не в коде:
    // иначе `limit(1)` вернул бы ту самую нулевую точку и «прошлого показания» не стало бы.
    supabase
      .from("vehicle_odometer_entries")
      .select("odometer, recorded_at")
      .eq("organization_id", orgId)
      .eq("vehicle_id", vehicleId)
      .is("voided_at", null)
      .gt("odometer", 0)
      .order("recorded_at", { ascending: false })
      .limit(1),
    supabase
      .from("vehicle_odometer_entries")
      .select("id")
      .eq("organization_id", orgId)
      .eq("vehicle_id", vehicleId)
      .is("voided_at", null)
      .gt("odometer", 0)
      .gte("recorded_at", monthStartIso(tz))
      .limit(1),
    // Аннулированные тоже читаем: человек, аннулировавший опечатку, должен увидеть её
    // зачёркнутой с причиной — иначе «я же отменил, куда делось» превращается в повтор.
    supabase
      .from("vehicle_odometer_entries")
      .select(select)
      .eq("organization_id", orgId)
      .eq("vehicle_id", vehicleId)
      .order("recorded_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(RECENT_ENTRIES),
  ]);

  for (const [what, res] of [["last", lastRes], ["month", monthRes], ["recent", recentRes]] as const) {
    if (res.error) throw new Error(`inspection-odometer ${what}: ${res.error.message}`);
  }

  const lastRow = (lastRes.data ?? [])[0] as { odometer: number; recorded_at: string } | undefined;
  const rows = (recentRes.data ?? []) as {
    id: string;
    odometer: number;
    recorded_at: string;
    recorded_by: string | null;
    source: string;
    voided_at: string | null;
    void_reason: string;
    handover_id: string | null;
  }[];
  const authors = await authorNames(supabase, rows.map((r) => r.recorded_by));

  const entries: OdometerJournalEntry[] = rows.map((r) => ({
    id: r.id,
    handoverId: r.handover_id,
    odometer: r.odometer,
    recordedAt: r.recorded_at,
    source: r.source,
    voidedAt: r.voided_at,
    voidReason: r.void_reason,
    authorName: r.recorded_by ? (authors.get(r.recorded_by) ?? null) : null,
    recordedBy: r.recorded_by,
    canVoid: canVoidSource(r.source) && !r.voided_at,
  }));

  return {
    last: lastRow ? { odometer: lastRow.odometer, recordedAt: lastRow.recorded_at } : null,
    thisMonth: (monthRes.data ?? []).length > 0,
    recent: await withOdometerTraces(org, vehicleId, entries),
  };
}
