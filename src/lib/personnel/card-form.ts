// Разбор формы карточки сотрудника — то, что раньше жило в server action
// страницы (employees/[id]/page.tsx). Без I/O: проверяется тестом.
import { parseNumber } from "@/lib/import/values";
import { adjustmentForBalance, type VacationLeaveLite, type VacationOpts } from "@/lib/scheduling/vacation";

/**
 * Число из поля `type="number"`: браузер присылает его каноном с точкой
 * («8.33»), а parseNumber читает «8.333» как восемь тысяч (точка перед тремя
 * цифрами — разделитель тысяч в выгрузках). Канон — через Number, всё прочее
 * (запрос мимо формы, «8,5») — через parseNumber.
 */
export function parseFormNumber(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  if (/^[-+]?\d+(\.\d+)?$/.test(s)) return Number(s);
  return parseNumber(s);
}

/** Остаток отпуска к показу и в поле формы: не больше двух знаков после запятой. */
export function roundDays(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Поправка остатка отпуска из формы карточки.
 *
 * Поле «Остаток» предзаполнено расчётом; поправку пересчитываем ТОЛЬКО когда
 * человек его изменил. Пустое поле или то же число, что показывали, — `{}`:
 * колонки поправки не трогаем вовсе. До 27.09 пустое поле записывало поправку
 * 0 и год null, и любое сохранение карточки (телефон, адрес) молча обнуляло
 * перенесённый остаток (ночной аудит 27.09, S1-H1; регрессия f389f76e).
 */
export function vacationAdjustmentPatch(args: {
  balanceRaw: string;
  shownRaw: string;
  entitlement: number | null;
  leaves: VacationLeaveLite[];
  year: number;
  opts: Omit<VacationOpts, "adjustment" | "adjustmentYear">;
}): { vacation_days_adjustment?: number; vacation_adjustment_year?: number | null } {
  const balance = parseFormNumber(args.balanceRaw);
  if (balance == null) return {};
  const shown = parseFormNumber(args.shownRaw);
  if (shown != null && Math.abs(balance - shown) < 0.005) return {};
  // Колонка поправки — целая: половинных дней система не знает. Округляем на
  // границе, чтобы не ронять запись.
  const adjustment = Math.round(adjustmentForBalance(balance, args.entitlement, args.leaves, args.year, args.opts));
  return {
    vacation_days_adjustment: adjustment,
    vacation_adjustment_year: adjustment === 0 ? null : args.year,
  };
}
