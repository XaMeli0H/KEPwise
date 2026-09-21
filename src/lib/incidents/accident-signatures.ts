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
 * Причина отказа — ПЕРВЫЙ незакрытый шаг по порядку потока: повреждения идут
 * раньше подписей, поэтому человек чинит их в том порядке, в каком оформлял.
 * Без второго аргумента шаг повреждений не проверяется (старые вызовы).
 */
export function reportReadiness(rows: SignatureLite[], damage?: DamageStep): ReportReadiness {
  const latest = latestSignatures(rows);
  const damageOpen = damage ? !damageStepDone(damage) : false;
  const reasonKey = damageOpen ? "accNeedDamageStep" : latest.driver ? null : "accNeedDriverSignature";
  return {
    ready: reasonKey === null,
    reasonKey,
    otherPartyMissing: !latest.other_party,
  };
}
