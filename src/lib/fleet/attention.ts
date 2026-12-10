// src/lib/fleet/attention.ts
// Машина, на которую стоит обратить внимание (решения владельца №731–735, 10.12):
// нехватка обязательных вещей по последнему обходу, срок огнетушителя и срок TÜV.
// Чистая логика без I/O: её держат тесты, а используют карточка машины, список
// «Автопарк», колокольчик и push. Спек — docs/superpowers/specs/2026-12-10-vehicle-missing-equipment-tuv.md.
import type { InspectionEquipmentKey } from "@/types/database";
import { fxDaysLeft, fxTone, type FxTone } from "@/lib/inspection/extinguisher";
import { isInspectionRound } from "@/lib/inspection/calc";

/**
 * Вещи, без которых машина краснеет (№733). Порядок — порядок в тексте
 * «Нет в машине: …». Флаги оснащения в карточке машины (`has_*`) НЕ учитываются:
 * владелец решил «для всех абсолютно машин» (10.12, отмена №735).
 */
export const REQUIRED_EQUIPMENT = ["fire_extinguisher", "cargo_net", "driver_folder"] as const satisfies readonly InspectionEquipmentKey[];
export type RequiredEquipment = (typeof REQUIRED_EQUIPMENT)[number];

/** Названия вещей — как в форме обхода (ключи словаря). */
export const EQUIPMENT_LABEL_KEY: Record<RequiredEquipment, string> = {
  fire_extinguisher: "inspFireExtinguisher",
  cargo_net: "inspCargoNet",
  driver_folder: "inspDriverFolder",
};

/** Push о нехватке — только про свежий обход: внесённый задним числом людей не будит. */
export const MISSING_PUSH_MAX_AGE_DAYS = 7;

export type RoundRow = {
  id: string;
  vehicle_id: string;
  equipment: Record<string, unknown> | null;
  origin?: string | null;
};

/** Чего из обязательного нет в обходе. Нет ключа — не отмечено (как у огнетушителя). */
export function missingInRound(equipment: Record<string, unknown> | null): RequiredEquipment[] {
  return REQUIRED_EQUIPMENT.filter((k) => equipment?.[k] !== true);
}

export type MissingState = {
  items: RequiredEquipment[];
  /** Обход, с которого тянется ТОТ ЖЕ набор нехватки: ключ push и строки ленты. */
  seriesStartId: string;
  latestId: string;
};

/**
 * Нехватка по ПОСЛЕДНЕМУ обходу каждой машины (№732: без обходов — ничего).
 * Строки — живые обходы фирмы, НОВЫЕ СВЕРХУ; перенос из связанной фирмы
 * (`origin = 'transfer'`) обходом не считается. В карте только машины с нехваткой.
 *
 * Серия: подряд идущие (от новых к старым) обходы с тем же набором. Тот же набор
 * в следующем обходе — та же серия: push не повторяется, скрытая строка ленты не
 * воскресает. Полный обход между ними обрывает серию — новая нехватка снова слышна.
 */
export function missingByVehicle(roundsNewestFirst: readonly RoundRow[]): Map<string, MissingState> {
  const byVehicle = new Map<string, RoundRow[]>();
  for (const r of roundsNewestFirst) {
    if (!isInspectionRound(r)) continue;
    const list = byVehicle.get(r.vehicle_id) ?? [];
    list.push(r);
    byVehicle.set(r.vehicle_id, list);
  }
  const out = new Map<string, MissingState>();
  for (const [vehicleId, rounds] of byVehicle) {
    const items = missingInRound(rounds[0].equipment);
    if (items.length === 0) continue;
    const sig = items.join(",");
    let start = rounds[0].id;
    for (const r of rounds.slice(1)) {
      if (missingInRound(r.equipment).join(",") !== sig) break;
      start = r.id;
    }
    out.set(vehicleId, { items, seriesStartId: start, latestId: rounds[0].id });
  }
  return out;
}

/** Ключ журнала push и строки ленты: машина + набор + начало серии. */
export function missingKey(vehicleId: string, m: MissingState): string {
  return `miss:${vehicleId}:${m.items.join(",")}:${m.seriesStartId}`;
}

export type VehicleIssue =
  | { kind: "missing"; tone: "red"; items: RequiredEquipment[] }
  | { kind: "fx"; tone: Exclude<FxTone, "ok">; due: string; daysLeft: number }
  | { kind: "hu"; tone: Exclude<FxTone, "ok">; due: string; daysLeft: number };

/**
 * Всё, что тревожит по машине, — худшее первым. TÜV — те же пороги, что огнетушитель
 * (№734): жёлтое за 30 дней, красное за 7 и после.
 */
export function vehicleIssues(input: {
  missing: readonly RequiredEquipment[] | null | undefined;
  fxDue: string | null | undefined;
  huDue: string | null | undefined;
  today: string;
}): VehicleIssue[] {
  const out: VehicleIssue[] = [];
  if (input.huDue) {
    const tone = fxTone(input.huDue, input.today);
    if (tone !== "ok") out.push({ kind: "hu", tone, due: input.huDue, daysLeft: fxDaysLeft(input.huDue, input.today) });
  }
  if (input.missing && input.missing.length > 0) out.push({ kind: "missing", tone: "red", items: [...input.missing] });
  if (input.fxDue) {
    const tone = fxTone(input.fxDue, input.today);
    if (tone !== "ok") out.push({ kind: "fx", tone, due: input.fxDue, daysLeft: fxDaysLeft(input.fxDue, input.today) });
  }
  // Устойчиво: красное раньше жёлтого, внутри цвета — порядок выше (TÜV, вещи, огнетушитель).
  return out.map((v, i) => [v, i] as const).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([v]) => v);
}

function rank(i: VehicleIssue): number {
  return i.tone === "red" ? 0 : 1;
}

/** Худший цвет набора; пусто — null. */
export function worstTone(issues: readonly VehicleIssue[]): "red" | "yellow" | null {
  if (issues.length === 0) return null;
  return issues.some((i) => i.tone === "red") ? "red" : "yellow";
}

/**
 * Наверх списка «Автопарк»: нехватка вещей и ИСТЁКШИЕ сроки. «Скоро» не поднимаем —
 * как с сервисом и огнетушителем (решение 24.11).
 */
export function liftsToTop(issues: readonly VehicleIssue[]): boolean {
  return issues.some((i) => i.kind === "missing" || i.daysLeft < 0);
}
