import type { WarenschadenFault } from "@/types/database";

export type SplitPreset = "company" | "half" | "driver" | "custom";

export type SplitInput = {
  preset: SplitPreset;
  companyEur?: number;
  faultLevel?: WarenschadenFault | null;
  comment?: string;
  filePaths?: string[];
};

const toCents = (eur: number) => Math.round(eur * 100);

/** Деньги считаем в центах: 74.99 − 20 в float даёт 54.99000000000001. */
export function splitAmounts(
  amountEur: number,
  preset: SplitPreset,
  companyEur?: number,
): { companyEur: number; driverEur: number } {
  const total = toCents(amountEur);
  let company: number;
  if (preset === "company") company = total;
  else if (preset === "driver") company = 0;
  else if (preset === "half") company = Math.ceil(total / 2);
  else company = toCents(companyEur ?? 0);
  return { companyEur: company / 100, driverEur: (total - company) / 100 };
}

/** Код ошибки или null. Коды ловит клиент через `errorCode`. */
export function validateSplit(
  amountEur: number | null,
  split: SplitInput,
  opts: { faultRequired: boolean; hasDriver: boolean },
): string | null {
  if (amountEur == null || amountEur <= 0) return "warenschaden_amount_required";
  if (split.preset === "custom") {
    const c = split.companyEur;
    if (c == null || !Number.isFinite(c) || toCents(c) < 0 || toCents(c) > toCents(amountEur)) {
      return "warenschaden_split_mismatch";
    }
  }
  const { driverEur } = splitAmounts(amountEur, split.preset, split.companyEur);
  if (driverEur > 0) {
    if (!opts.hasDriver) return "warenschaden_no_driver_share";
    if (opts.faultRequired && !split.faultLevel) return "warenschaden_fault_required";
  }
  return null;
}
