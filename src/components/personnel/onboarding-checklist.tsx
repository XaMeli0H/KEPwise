// src/components/personnel/onboarding-checklist.tsx
import { setOnboardingItem } from "@/lib/actions/personnel";
import {
  ONBOARDING_ITEMS,
  onboardingProgress,
  type OnboardingItem,
} from "@/lib/personnel/onboarding";
import { t, type Locale } from "@/lib/i18n/messages";

// Exhaustive: a new ONBOARDING_ITEMS entry must add its label key here.
const ITEM_LABEL_KEY: Record<OnboardingItem, string> = {
  contract: "obContract",
  id: "obId",
  clothing: "obClothing",
  scanner: "obScanner",
  training: "obTraining",
  vehicle: "obVehicle",
  card: "obCard",
  tour: "obTour",
};

export function OnboardingChecklist({
  employeeId,
  onboarding,
  locale,
  canEdit = true,
}: {
  employeeId: string;
  onboarding: Record<string, unknown>;
  locale: Locale;
  canEdit?: boolean;
}) {
  const progress = onboardingProgress(onboarding);
  const complete = progress.percent >= 100;

  const body = (
    <>
      <div className="mb-3 h-2 rounded-full bg-muted">
        <div
          className="h-2 rounded-full bg-emerald-500 transition-all"
          style={{ width: `${progress.percent}%` }}
        />
      </div>
      <ul className="space-y-1">
        {ONBOARDING_ITEMS.map((item) => {
          const done = Boolean(onboarding[item]);
          return (
            <li key={item}>
              <form
                action={async () => {
                  "use server";
                  await setOnboardingItem({
                    employee_id: employeeId,
                    item,
                    done: !done,
                  });
                }}
              >
                <button
                  type="submit"
                  disabled={!canEdit}
                  className={`flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left text-sm ${canEdit ? "hover:bg-background" : "cursor-default"}`}
                >
                  <span
                    className={`flex size-5 items-center justify-center rounded-full border text-xs ${
                      done
                        ? "border-emerald-500 bg-emerald-500 text-white"
                        : "border-border text-transparent"
                    }`}
                  >
                    ✓
                  </span>
                  <span className={done ? "text-foreground" : "text-muted-foreground"}>
                    {t(locale, ITEM_LABEL_KEY[item])}
                  </span>
                </button>
              </form>
            </li>
          );
        })}
      </ul>
    </>
  );

  const header = (
    <div className="flex flex-1 items-center justify-between gap-2">
      <p className="text-sm font-semibold">
        {t(locale, "onboarding")}
        {complete ? <span className="text-emerald-500"> ✓</span> : null}
      </p>
      <span className="text-xs text-muted-foreground">
        {progress.done}/{progress.total} · {progress.percent}%
      </span>
    </div>
  );

  // Завершённый онбординг сворачиваем (не занимает место), но можно раскрыть.
  if (complete) {
    return (
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <details className="group">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2">
            {header}
            <span className="text-xs text-muted-foreground transition group-open:rotate-90">›</span>
          </summary>
          <div className="mt-3">{body}</div>
        </details>
      </section>
    );
  }

  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      <div className="mb-3">{header}</div>
      {body}
    </section>
  );
}
