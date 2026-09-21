// src/lib/incidents/insurer.ts — какой полис отвечает за это ДТП.
//
// ПОЧЕМУ НЕ coverageForVehicle НАПРЯМУЮ. Общая функция (src/lib/insurance/
// coverage.ts:48) отвечает на вопрос карточки машины — «чем машина вообще
// застрахована» — и вида полиса НЕ различает: у неё в выборе участвует любой
// полис области vehicle/fleet. Для ДТП вид решает всё: своя вина — Vollkasko
// (свой ущерб платит наша каско, с франшизой), чужая — Haftpflicht (ущерб
// взыскивается, и номер нашего полиса нужен второй стороне). Спек § 5.4.
//
// Общую функцию не трогаем: она отвечает на свой вопрос правильно, и менять её
// ради второго вопроса значит однажды сломать карточку машины.
import { coverageForVehicle, type PolicyLite } from "@/lib/insurance/coverage";
import type { AccidentFault } from "@/types/database";

export type { AccidentFault };

/** Полис глазами ДТП: к PolicyLite добавлено то, что уходит в бланк и в снимок. */
export interface AccidentPolicyLite extends PolicyLite {
  insurer: string;
  policy_number: string;
  /** Selbstbeteiligung — снимается в accidents.deductible на момент ДТП. */
  deductible: number | null;
}

/** Приоритет вида по вине. Первый найденный побеждает. */
const PRIORITY: Record<AccidentFault, string[]> = {
  // Свой ущерб платит наша каско; Teilkasko — стекло, стихия, но тоже наша.
  ours: ["kfz_vollkasko", "kfz_teilkasko", "kfz_haftpflicht"],
  // Чужая вина: платит их страховая, а наш Haftpflicht — тот полис, номер
  // которого второй стороне и нужен.
  third_party: ["kfz_haftpflicht", "kfz_vollkasko", "kfz_teilkasko"],
  // Вина не установлена — самый частый случай на обочине. Порядок как у чужой:
  // пока не разобрались, обязательный полис уместнее добровольного.
  unknown: ["kfz_haftpflicht", "kfz_vollkasko", "kfz_teilkasko"],
};

/**
 * Полис для ДТП. Правило «свой важнее флотского, истёкший не покрывает ничего»
 * берётся у coverageForVehicle — оно одно на продукт и переписывать его здесь
 * значило бы завести второй ответ на один вопрос.
 *
 * Человек может выбрать другой полис руками (спек § 5.4): здесь только
 * подсказка, и экран обязан говорить, что она подсказка.
 */
export function suggestAccidentPolicy<T extends AccidentPolicyLite>(
  policies: T[],
  vehicleId: string,
  fault: AccidentFault,
  today: string,
): T | null {
  for (const kind of PRIORITY[fault]) {
    const found = coverageForVehicle(policies.filter((p) => p.kind === kind), vehicleId, today);
    if (found) return found as T;
  }
  return null;
}
