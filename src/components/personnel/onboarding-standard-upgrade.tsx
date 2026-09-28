"use client";

// «Обновить до стандартного списка» (204): предпросмотр и переход.
//
// Фирма со своими пунктами сама решает, что из её листа — то же самое, что новый
// стандартный пункт. Мы только подсказываем по похожести названий (выбор уже стоит
// в списке), а человек может его снять или выбрать другой свой пункт. Объединение
// переносит отметки сотрудников, поэтому число людей видно ДО нажатия.
//
// Раньше на этом месте была «Вернуть исходный набор»: она молча докладывала шесть
// новых пунктов рядом со своими пунктами фирмы под тем же смыслом — дубли в каждой
// карточке и знаменатель прогресса, выросший у каждого новичка.
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { upgradeOnboardingToStandard } from "@/lib/actions/onboarding";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { interpolate } from "@/lib/i18n/interpolate";
import {
  ONBOARDING_GROUP_KEY,
  onboardingItemLabel,
  type OnboardingGroupRoles,
  type OnboardingItemRow,
} from "@/lib/personnel/onboarding-items";
import { moveRoleWarnings, type StandardUpgradePlan } from "@/lib/personnel/onboarding-standard";
import { JOB_ROLE_KEY } from "@/lib/personnel/job-roles";

export function OnboardingStandardUpgrade({
  plan,
  items,
  ownUsage,
  groupRoles,
}: {
  plan: StandardUpgradePlan;
  items: OnboardingItemRow[];
  /** Должности колонок (171): перенос в ограниченную колонку меняет, кому пункт положен. */
  groupRoles: OnboardingGroupRoles;
  /** Свой ключ → у скольких сотрудников отмечен. */
  ownUsage: Record<string, number>;
}) {
  const { t, tError } = useI18n();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  // Стандартный ключ → свой ключ, с которым объединяем ("" — не объединять).
  const [merge, setMerge] = useState<Record<string, string>>(() =>
    Object.fromEntries(plan.suggestions.map((s) => [s.to, s.from])),
  );

  const own = items.filter((i) => !i.isDefault);
  const byKey = new Map(items.map((i) => [i.key, i]));
  const label = (key: string) => onboardingItemLabel({ key, title: byKey.get(key)?.title ?? "" }, t);

  const apply = () => {
    setError(null);
    const merges = Object.entries(merge)
      .filter(([, from]) => from)
      .map(([to, from]) => ({ from, to }));
    startTransition(async () => {
      try {
        const res = await upgradeOnboardingToStandard({ merges });
        const summary = interpolate(t("onboardingUpgradeDone"), {
          added: res.added,
          moved: res.moved,
          merged: res.merged.length,
        });
        // Пары «свой → стандартный»: объединение не отменить кнопкой, и человек должен
        // увидеть, что именно слилось, пока экран перед глазами (дефект 10, прогон 28.09).
        const pairs = res.merged
          .map((m) => `${m.from} → ${onboardingItemLabel({ key: m.to }, t)}`)
          .join("; ");
        setDone(pairs ? `${summary} ${interpolate(t("onboardingUpgradeDoneMerged"), { pairs })}` : summary);
        setOpen(false);
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  };

  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      <p className="text-sm font-semibold">{t("onboardingUpgradeTitle")}</p>
      {done && <p className="mt-1 text-sm text-emerald-600 dark:text-emerald-400">{done}</p>}
      {plan.upToDate ? (
        !done && <p className="mt-1 text-sm text-muted-foreground">{t("onboardingUpgradeUpToDate")}</p>
      ) : (
        <>
          <p className="mt-1 text-sm text-muted-foreground">{t("onboardingUpgradeHint")}</p>
          {!open && (
            <Button variant="secondary" className="mt-2 min-h-9 px-3" onClick={() => setOpen(true)}>
              {t("onboardingUpgradeButton")}
            </Button>
          )}
          {open && (
            <div className="mt-3 space-y-3">
              {plan.add.length > 0 && (
                <div>
                  <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {interpolate(t("onboardingUpgradeAdd"), { n: plan.add.length })}
                  </p>
                  <ul className="space-y-2">
                    {plan.add.map((a) => {
                      const from = merge[a.key] ?? "";
                      const fromItem = from ? byKey.get(from) : null;
                      // Свой пункт уже выбран для другого стандартного — второй раз не предлагаем.
                      const takenElsewhere = new Set(
                        Object.entries(merge)
                          .filter(([to, f]) => to !== a.key && f)
                          .map(([, f]) => f),
                      );
                      return (
                        <li key={a.key} className="rounded-xl border border-border p-2">
                          <p className="text-sm leading-snug break-words">
                            {onboardingItemLabel({ key: a.key }, t)}
                            <span className="ml-1 text-[11px] text-muted-foreground">
                              · {t(ONBOARDING_GROUP_KEY[a.group])}
                            </span>
                          </p>
                          {own.length > 0 && (
                            <label className="mt-1.5 block text-[11px] text-muted-foreground">
                              {t("onboardingUpgradeMergeWith")}
                              <select
                                value={from}
                                disabled={pending}
                                onChange={(e) => setMerge((m) => ({ ...m, [a.key]: e.target.value }))}
                                className="mt-1 block min-h-9 w-full min-w-0 rounded-lg border border-border bg-background px-2 text-sm text-foreground"
                              >
                                <option value="">{t("onboardingUpgradeMergeNone")}</option>
                                {own
                                  .filter((o) => !takenElsewhere.has(o.key))
                                  .map((o) => (
                                    <option key={o.key} value={o.key}>
                                      {o.title}
                                    </option>
                                  ))}
                              </select>
                            </label>
                          )}
                          {fromItem && (
                            <p className="mt-1 text-[11px] leading-snug text-muted-foreground">
                              {interpolate(t("onboardingUpgradeMergeHint"), {
                                n: ownUsage[fromItem.key] ?? 0,
                                title: fromItem.title,
                              })}
                            </p>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
              {plan.move.length > 0 && (
                <div>
                  <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {interpolate(t("onboardingUpgradeMove"), { n: plan.move.length })}
                  </p>
                  <ul className="space-y-1">
                    {plan.move.map((m) => (
                      <li key={m.key} className="text-sm leading-snug break-words">
                        {label(m.key)}
                        <span className="text-muted-foreground"> → {t(ONBOARDING_GROUP_KEY[m.to])}</span>
                      </li>
                    ))}
                  </ul>
                  {/* Колонки ограничены должностями — перенос меняет, КОМУ пункт положен.
                      Говорим это до нажатия, словами и с перечнем. */}
                  {moveRoleWarnings(plan, groupRoles).map((w) => (
                    <p
                      key={`${w.to}:${w.kind}`}
                      role="note"
                      className="mt-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2 text-[12px] leading-snug text-amber-800 dark:text-amber-200"
                    >
                      {interpolate(
                        t(w.kind === "restricted" ? "onboardingUpgradeMoveRestricted" : "onboardingUpgradeMoveOpened"),
                        {
                          items: w.keys.map(label).join(", "),
                          group: t(ONBOARDING_GROUP_KEY[w.to]),
                          roles: w.roles.map((r) => t(JOB_ROLE_KEY[r])).join(", "),
                        },
                      )}
                    </p>
                  ))}
                </div>
              )}
              {(plan.reorder || plan.ownCount > 0 || plan.add.length > 0) && (
                <p className="text-[11px] leading-snug text-muted-foreground">{t("onboardingUpgradeOrder")}</p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button disabled={pending} onClick={apply} className="min-h-9 px-3">
                  {t("onboardingUpgradeApply")}
                </Button>
                <Button variant="secondary" disabled={pending} onClick={() => setOpen(false)} className="min-h-9 px-3">
                  {t("cancel")}
                </Button>
              </div>
            </div>
          )}
        </>
      )}
      {error && <p className="mt-2 text-sm text-danger">{error}</p>}
    </section>
  );
}
