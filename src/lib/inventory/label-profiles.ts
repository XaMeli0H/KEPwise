// Профиль принтера фирмы для наклеек на ленту P-touch (спек 2026-10-07-ptouch-labels, § 5, § 9).
// Чистая проверка ввода — одна и для действий, и для формы. Чтение из базы — в label-profiles-server.ts.
import { tapeProblem } from "./ptouch-models";

export interface LabelProfileInput {
  name: string;
  model: string;
  tapeMm: number;
  showName: boolean;
}

/** Название принтера: от 1 до 60 знаков после обрезки пробелов (как CHECK в 235). */
export const LABEL_PROFILE_NAME_MAX = 60;

/** Название, каким оно уйдёт в базу. */
export function cleanLabelProfileName(name: unknown): string {
  return typeof name === "string" ? name.trim() : "";
}

/** null — годится; иначе ключ: invLblErrName | invLblErrModel | invLblErrTape | invLblErrTapeNoQr. */
export function labelProfileInputError(input: LabelProfileInput): string | null {
  const name = cleanLabelProfileName(input?.name);
  if (name.length < 1 || name.length > LABEL_PROFILE_NAME_MAX) return "invLblErrName";
  return tapeProblem(String(input?.model ?? ""), Number(input?.tapeMm));
}
