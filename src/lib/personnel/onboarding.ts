export const ONBOARDING_ITEMS = [
  "contract", "id", "clothing", "scanner",
  "training", "vehicle", "card", "tour",
] as const;

export type OnboardingItem = (typeof ONBOARDING_ITEMS)[number];

export interface OnboardingProgress {
  done: number;
  total: number;
  percent: number;
  missing: OnboardingItem[];
}

export function onboardingProgress(
  state: Record<string, unknown>,
): OnboardingProgress {
  const missing = ONBOARDING_ITEMS.filter((item) => !state[item]);
  const total = ONBOARDING_ITEMS.length;
  const done = total - missing.length;
  return { done, total, percent: Math.round((done / total) * 100), missing };
}
