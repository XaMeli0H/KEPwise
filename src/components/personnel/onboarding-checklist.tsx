// src/components/personnel/onboarding-checklist.tsx
//
// Чек-лист приёма в карточке сотрудника. Список пунктов задаёт компания
// (`onboarding_items`), а не наш код: бухгалтеру не нужны сканер, машина и тур,
// и прогресс «2 из 8» у полностью оформленного человека — не мелочь, по нему
// решают, кого ещё дооформить.
import { setOnboardingItem } from "@/lib/actions/personnel";
import { applicableItems, progressFor } from "@/lib/personnel/onboarding-config";
import { onboardingItemLabel, type OnboardingItemRow } from "@/lib/personnel/onboarding-items";
import { t, type Locale } from "@/lib/i18n/messages";

export function OnboardingChecklist({
  employeeId,
  onboarding,
  items,
  jobRole,
  locale,
  canEdit = true,
  memberId = null,
  isAdmin = false,
}: {
  employeeId: string;
  onboarding: Record<string, unknown>;
  /** Пункты компании целиком; отбор по должности делает сам компонент. */
  items: OnboardingItemRow[];
  jobRole: string;
  locale: Locale;
  canEdit?: boolean;
  /** `organization_members.id` смотрящего — по нему видно, чьи пункты его. */
  memberId?: string | null;
  isAdmin?: boolean;
}) {
  const mine = applicableItems(items, jobRole);
  const progress = progressFor(onboarding, mine);
  // Ноль пунктов — не «оформлен», а «оформлять нечего». Расчёт это предвидел
  // (`total === 0`), интерфейс — нет: рисовал «0/0 · 100% ✓».
  const complete = progress.total > 0 && progress.percent >= 100;

  /**
   * Отмечать может админ, ответственный за пункт и любой кадровик — если
   * ответственного не назначили. Чужой пункт остаётся видимым: без него не
   * понять, чего ждёт оформление, — но не нажимается.
   */
  const canMark = (item: OnboardingItemRow) =>
    canEdit && (isAdmin || !item.responsible || item.responsible === memberId);

  const body = (
    <>
      <div className="mb-3 h-2 rounded-full bg-muted">
        <div
          className="h-2 rounded-full bg-emerald-500 transition-all"
          style={{ width: `${progress.percent}%` }}
        />
      </div>
      <ul className="space-y-1">
        {mine.map((item) => {
          const done = Boolean(onboarding[item.key]);
          const editable = canMark(item);
          return (
            <li key={item.key}>
              <form
                action={async () => {
                  "use server";
                  await setOnboardingItem({
                    employee_id: employeeId,
                    item: item.key,
                    done: !done,
                  });
                }}
              >
                <button
                  type="submit"
                  disabled={!editable}
                  className={`flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left text-sm ${editable ? "hover:bg-background" : "cursor-default"}`}
                >
                  <span
                    className={`flex size-5 shrink-0 items-center justify-center rounded-full border text-xs ${
                      done
                        ? "border-emerald-500 bg-emerald-500 text-white"
                        : "border-border text-transparent"
                    }`}
                  >
                    ✓
                  </span>
                  <span className={done ? "text-foreground" : "text-muted-foreground"}>
                    {onboardingItemLabel(item, (key) => t(locale, key))}
                  </span>
                  {!editable && item.responsible && (
                    <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                      {t(locale, "onboardingOtherOwner")}
                    </span>
                  )}
                </button>
              </form>
            </li>
          );
        })}
      </ul>
      {mine.length === 0 && (
        <p className="px-2 text-sm text-muted-foreground">{t(locale, "onboardingNoItems")}</p>
      )}
    </>
  );

  const header = (
    <div className="flex flex-1 items-center justify-between gap-2">
      <p className="text-sm font-semibold">
        {t(locale, "onboarding")}
        {complete ? <span className="text-emerald-500"> ✓</span> : null}
      </p>
      <span className="text-xs text-muted-foreground">
        {progress.total === 0
          ? t(locale, "onboardingNoItems")
          : `${progress.done}/${progress.total} · ${progress.percent}%`}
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
