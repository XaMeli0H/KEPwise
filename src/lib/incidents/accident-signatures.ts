// src/lib/incidents/accident-signatures.ts — комплект подписей ДТП.
//
// Уникальности по роли в базе НЕТ намеренно (164): подпись на обочине выходит
// смазанной, а править улику нельзя по устройству. Переподпись — новая строка,
// и «настоящая» подпись — последняя по signed_at.
//
// Бланк собирается БЕЗ подписи второй стороны (решение владельца 20.09, спек
// § 2.4): уехавшая или отказавшаяся вторая сторона не должна оставлять фирму
// без документа для страховой. В самом PDF это печатается словами.

import type { AccidentSignatureRole } from "@/types/database";

export type { AccidentSignatureRole };

export interface SignatureLite {
  role: AccidentSignatureRole;
  signature_path: string;
  signer_name: string;
  signed_at: string;
}

export interface LatestSignatures {
  driver: SignatureLite | null;
  other_party: SignatureLite | null;
}

export function latestSignatures(rows: SignatureLite[]): LatestSignatures {
  const pick = (role: AccidentSignatureRole) =>
    rows.filter((r) => r.role === role).reduce<SignatureLite | null>(
      (best, r) => (best && best.signed_at >= r.signed_at ? best : r), null);
  return { driver: pick("driver"), other_party: pick("other_party") };
}

export interface ReportReadiness {
  ready: boolean;
  /** Почему нельзя — ключ словаря, а не готовая строка. */
  reasonKey: string | null;
  /** Печатать ли «Unterschrift der Gegenseite liegt nicht vor». */
  otherPartyMissing: boolean;
}

/**
 * Шаг «Повреждения» — обязательный (решение владельца 20.09): при ДТП повреждения
 * отмечаются сразу, а не «потом из карточки машины». Закрыт либо привязанным
 * актом, либо явным «своих повреждений нет» — задели чужую машину, наша цела.
 */
export interface DamageStep {
  linkedActs: number;
  noOwnDamage: boolean;
}

export function damageStepDone(d: DamageStep): boolean {
  return d.linkedActs > 0 || d.noOwnDamage;
}

/**
 * Шаг «Фото» — обязательный для БЛАНКА (решение владельца 26.09, миграция 185):
 * хотя бы один снимок ДТП ИЛИ отметка «Фото нет» с причиной (виновник скрылся,
 * телефон разбит, галерея стёрта). Фото меток акта повреждений сюда НЕ
 * считаются — они показывают только нашу машину, а страховой нужны место,
 * чужая машина и её номер. Поэтому на входе число строк `accident_photos` и
 * отметка, и ничего больше. Добавленный позже снимок отметку не снимает:
 * шаг закрыт любым из двух.
 */
export interface PhotoStep {
  photos: number;
  noPhotos: boolean;
}

export function photoStepDone(p: PhotoStep): boolean {
  return p.photos > 0 || p.noPhotos;
}

/**
 * Что закрывает ПОДПИСЬ — только шаг «Повреждения» (решение владельца 26.09):
 * фото подписи не держат. Подпись весит килобайты и берётся за минуту, пока
 * вторая сторона ещё здесь, а снимки на плохой сети грузятся долго — ждать их
 * значило бы отпустить вторую сторону неподписанной. Одна функция для экрана и
 * сервера: кнопка подписи и гард signAccident говорят одно и то же.
 */
export function signStepReason(damage?: DamageStep): string | null {
  if (damage && !damageStepDone(damage)) return "accNeedDamageStep";
  return null;
}

/**
 * Какой обязательный шаг ещё держит БЛАНК — ключ отказа или `null`. Порядок —
 * порядок потока на карточке: фото раньше повреждений (фото снимают на обочине
 * первыми, пока машины не разъехались). Одна функция для экрана и сервера:
 * кнопка «Собрать Unfallbericht» и гард buildUnfallbericht говорят одно и то же.
 */
export function openStepReason(damage?: DamageStep, photo?: PhotoStep): string | null {
  if (photo !== undefined && !photoStepDone(photo)) return "accNeedPhotoStep";
  return signStepReason(damage);
}

/**
 * Причина отказа — ПЕРВЫЙ незакрытый шаг по порядку потока: фото и повреждения
 * идут раньше подписей, поэтому человек чинит их в том порядке, в каком
 * оформлял. Без аргумента шаг не проверяется (старые вызовы и тесты подписей).
 */
export function reportReadiness(
  rows: SignatureLite[],
  damage?: DamageStep,
  photo?: PhotoStep,
): ReportReadiness {
  const latest = latestSignatures(rows);
  const reasonKey = openStepReason(damage, photo) ?? (latest.driver ? null : "accNeedDriverSignature");
  return {
    ready: reasonKey === null,
    reasonKey,
    otherPartyMissing: !latest.other_party,
  };
}
