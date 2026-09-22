"use client";

// Чек-лист приёма в карточке сотрудника. Список пунктов задаёт компания
// (`onboarding_items`), а не наш код: бухгалтеру не нужны сканер, машина и тур,
// и прогресс «2 из 8» у полностью оформленного человека — не мелочь, по нему
// решают, кого ещё дооформить.
//
// Клиентский компонент и `useOptimistic` — не украшение. Раньше пункт был
// обычной `<form action={сервер-экшен}>`: галочка меняла цвет только когда
// назад приходил весь RSC-пейлоад карточки (документы, периоды, туры,
// страховки — десяток запросов), а это 3-4 секунды без единого признака, что
// нажатие вообще замечено. Теперь галочка и полоса прогресса откликаются
// сразу, а `setOnboardingItem` дописывает базу и обновляет карточку следом;
// ошибка (чужой пункт, отказ права) откатывает галочку назад и показывает причину.
import { useOptimistic, useState, useTransition } from "react";
import { setOnboardingItem } from "@/lib/actions/personnel";
import { applicableItems, progressFor } from "@/lib/personnel/onboarding-config";
import {
  ONBOARDING_GROUPS,
  ONBOARDING_GROUP_KEY,
  onboardingItemLabel,
  type OnboardingGroupRoles,
  type OnboardingItemRow,
} from "@/lib/personnel/onboarding-items";
import { errorCode } from "@/lib/i18n/action-errors";
import { interpolate } from "@/lib/i18n/interpolate";
import { JOB_ROLE_KEY } from "@/lib/personnel/job-roles";
import { useI18n } from "@/lib/i18n/context";
import type { JobRole } from "@/types/database";

export function OnboardingChecklist({
  employeeId,
  jobRole,
  onboarding,
  items,
  groupRoles,
  canEdit = true,
  markLabels = {},
}: {
  employeeId: string;
  /** Должность человека: по ней решается, какие колонки чек-листа ему положены (171). */
  jobRole: JobRole;
  onboarding: Record<string, unknown>;
  /** Пункты компании целиком; какие положены этому человеку, решает `applicableItems`. */
  items: OnboardingItemRow[];
  /** Кому положена каждая колонка (171); пусто — всем. */
  groupRoles: OnboardingGroupRoles;
  canEdit?: boolean;
  /** Под галочкой: «кто · когда» (сервер уже подобрал имя и формат даты). */
  markLabels?: Record<string, string>;
}) {
  const { t, tError } = useI18n();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // Оптимистичное состояние живёт поверх серверного: пока экшен летит, галочка
  // уже переключена; когда придёт свежий `onboarding` с сервера (или экшен
  // упадёт и React откатит патч сам), значения совпадут без мигания.
  const [optimistic, applyPatch] = useOptimistic(
    onboarding,
    (state, patch: { key: string; done: boolean }) => ({ ...state, [patch.key]: patch.done }),
  );

  const mine = applicableItems(items, jobRole, groupRoles);
  const progress = progressFor(optimistic, mine);
  // Ноль пунктов — не «оформлен», а «оформлять нечего». Расчёт это предвидел
  // (`total === 0`), интерфейс — нет: рисовал «0/0 · 100% ✓».
  const complete = progress.total > 0 && progress.percent >= 100;

  // Отмечает любой кадровик или админ: ответственных за пункт больше нет.
  const canMark = () => canEdit;

  function toggle(item: OnboardingItemRow, done: boolean) {
    setError(null);
    startTransition(async () => {
      applyPatch({ key: item.key, done });
      try {
        await setOnboardingItem({ employee_id: employeeId, item: item.key, done });
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  }

  const body = (
    <>
      <div className="mb-3 h-2 rounded-full bg-muted">
        <div
          className="h-2 rounded-full bg-emerald-500 transition-all"
          // Ноль пунктов — пустая полоса, а не полная: «оформлять нечего» ≠ «оформлен».
          style={{ width: `${progress.total === 0 ? 0 : progress.percent}%` }}
        />
      </div>
      {/* Две колонки по группам (12.09): оперативная и операционная. На узком
          экране группы стопкой, пустую группу не рисуем — у бухгалтера
          оперативных пунктов нет, и пустой столбец с заголовком лгал бы. */}
      <div className="grid grid-cols-1 gap-3 min-[400px]:grid-cols-2">
        {ONBOARDING_GROUPS.map((group) => {
          const rows = mine.filter((item) => item.group === group);
          if (rows.length === 0) return null;
          return (
            <div key={group}>
              <p className="mb-1 px-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                {t(ONBOARDING_GROUP_KEY[group])}
              </p>
              <ul className="space-y-1">
                {rows.map((item) => {
                  const done = Boolean(optimistic[item.key]);
                  const editable = canMark() && !pending;
                  return (
                    <li key={item.key}>
                      <button
                        type="button"
                        disabled={!editable}
                        onClick={() => toggle(item, !done)}
                        className={`flex w-full items-start gap-2 rounded-xl px-2 py-2 text-left text-sm ${canMark() ? "hover:bg-background" : "cursor-default"} disabled:opacity-70`}
                      >
                        <span
                          className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border text-xs ${
                            done
                              ? "border-emerald-500 bg-emerald-500 text-white"
                              : "border-border text-transparent"
                          }`}
                        >
                          ✓
                        </span>
                        <span className={`min-w-0 ${done ? "text-foreground" : "text-muted-foreground"}`}>
                          {onboardingItemLabel(item, t)}
                          {done && markLabels[item.key] && (
                            <span className="block text-[11px] text-muted-foreground">{markLabels[item.key]}</span>
                          )}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>
      {/* Пусто по двум разным причинам, и путать их нельзя: у фирмы нет пунктов вовсе —
          или пункты есть, но обе колонки отданы другим должностям (171). Раньше обе
          рисовались одним текстом «Пунктов нет», и кадровик шёл в настройки, видел там
          девятнадцать пунктов и решал, что программа их потеряла. */}
      {mine.length === 0 && (
        <p className="px-2 text-sm text-muted-foreground">
          {items.some((i) => i.active)
            ? interpolate(t("onboardingNotForRole"), { role: t(JOB_ROLE_KEY[jobRole]) })
            : t("onboardingNoItems")}
        </p>
      )}
      {error && <p className="mt-2 px-2 text-xs text-danger">{error}</p>}
    </>
  );

  const header = (
    <div className="flex flex-1 items-center justify-between gap-2">
      <p className="text-sm font-semibold">
        {t("onboarding")}
        {complete ? <span className="text-emerald-500"> ✓</span> : null}
      </p>
      <span className="text-xs text-muted-foreground">
        {progress.total === 0
          ? t("onboardingNoItems")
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
