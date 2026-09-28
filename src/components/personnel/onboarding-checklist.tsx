"use client";

// Чек-лист приёма в карточке сотрудника. Список пунктов задаёт компания
// (`onboarding_items`), а не наш код: бухгалтеру не нужны сканер, машина и тур,
// и прогресс «2 из 8» у полностью оформленного человека — не мелочь, по нему
// решают, кого ещё дооформить.
//
// Галочка откликается сразу и не ждёт сервера (28.09, жалоба владельца: «пять
// галочек подряд — задержка между нажатиями, часть не засчитывается»). Раньше было
// три причины сразу: общий `useTransition` гасил ВСЕ пункты, пока сохранялся один;
// сервер читал jsonb и писал его целиком, и две быстрые записи затирали друг друга;
// каждое нажатие перерисовывало всю карточку (`revalidatePath`, 3–4 секунды).
// Теперь:
//   • состояние пункта — своё: `local[key]` поверх серверного, и занятость одного
//     пункта не трогает соседние;
//   • по одному ключу в полёте не больше одного запроса: пока он летит, нажатия лишь
//     меняют желаемое значение, а по возвращении уходит последнее (дребезг «вкл-выкл»
//     не рождает гонки двух ответов);
//   • сервер меняет один ключ одним UPDATE (`set_onboarding_mark`, 204) и карточку
//     не перерисовывает — подпись «кто · когда» возвращает сам;
//   • отказ откатывает только этот пункт и показывает причину.
import { useRef, useState } from "react";
import { setOnboardingItem } from "@/lib/actions/personnel";
import { applicableItems, exemptItemKeys, progressFor } from "@/lib/personnel/onboarding-config";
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
  firstMarks = {},
  items,
  groupRoles,
  canEdit = true,
  markLabels = {},
}: {
  employeeId: string;
  /** Должность человека: по ней решается, какие колонки чек-листа ему положены (171). */
  jobRole: JobRole;
  onboarding: Record<string, unknown>;
  /** Время первой отметки пункта (`employees.onboarding_first_marks`, 205) — для освобождения. */
  firstMarks?: Record<string, unknown> | null;
  /** Пункты компании целиком; какие положены этому человеку, решает `applicableItems`. */
  items: OnboardingItemRow[];
  /** Кому положена каждая колонка (171); пусто — всем. */
  groupRoles: OnboardingGroupRoles;
  canEdit?: boolean;
  /** Под галочкой: «кто · когда» (сервер уже подобрал имя и формат даты). */
  markLabels?: Record<string, string>;
}) {
  const { t, tError } = useI18n();
  const [error, setError] = useState<string | null>(null);
  // Желаемое состояние пунктов поверх серверного: то, что человек нажал в этой
  // карточке, и есть правда до следующего открытия (сервер подтвердил или откатили).
  const [local, setLocal] = useState<Record<string, boolean>>({});
  const [labels, setLabels] = useState<Record<string, string>>({});
  const inFlight = useRef<Set<string>>(new Set());
  const wanted = useRef<Record<string, boolean>>({});
  const confirmed = useRef<Record<string, boolean>>({});

  const state: Record<string, unknown> = { ...onboarding, ...local };
  const mine = applicableItems(items, jobRole, groupRoles);
  // Пункты, появившиеся после полного оформления человека (204), ему не положены:
  // в процент не входят, в карточке видны отдельной пометкой. Освобождение считается
  // по СЕРВЕРНЫМ отметкам — галочка, поставленная сейчас, не может сделать человека
  // «оформленным в прошлом». А снятая и снова поставленная старая галочка освобождение
  // не отнимает: время берётся от ПЕРВОЙ отметки (205).
  const exempt = exemptItemKeys(onboarding, mine, firstMarks);
  const required = mine.filter((item) => !exempt.has(item.key));
  const progress = progressFor(state, required);
  // Ноль пунктов — не «оформлен», а «оформлять нечего». Расчёт это предвидел
  // (`total === 0`), интерфейс — нет: рисовал «0/0 · 100% ✓».
  const complete = progress.total > 0 && progress.percent >= 100;

  // Отмечает любой кадровик или админ: ответственных за пункт больше нет.
  const canMark = () => canEdit;

  async function flush(key: string) {
    inFlight.current.add(key);
    try {
      while (true) {
        const done = wanted.current[key];
        try {
          const res = await setOnboardingItem({ employee_id: employeeId, item: key, done });
          confirmed.current[key] = done;
          setLabels((prev) => ({ ...prev, [key]: res?.label ?? "" }));
        } catch (e) {
          // Откат ТОЛЬКО этого пункта — к последнему подтверждённому значению.
          const back = key in confirmed.current ? confirmed.current[key] : Boolean(onboarding[key]);
          wanted.current[key] = back;
          setLocal((prev) => ({ ...prev, [key]: back }));
          setError(tError(errorCode(e)));
          return;
        }
        // Пока летел запрос, человек передумал — отправляем последнее желание.
        if (wanted.current[key] === done) return;
      }
    } finally {
      inFlight.current.delete(key);
    }
  }

  function toggle(item: OnboardingItemRow, done: boolean) {
    setError(null);
    wanted.current[item.key] = done;
    setLocal((prev) => ({ ...prev, [item.key]: done }));
    if (!inFlight.current.has(item.key)) void flush(item.key);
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
                  const done = Boolean(state[item.key]);
                  const editable = canMark();
                  const isExempt = exempt.has(item.key);
                  const label = item.key in labels ? labels[item.key] : markLabels[item.key];
                  return (
                    <li key={item.key}>
                      <button
                        type="button"
                        disabled={!editable}
                        aria-pressed={done}
                        data-key={item.key}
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
                          {done && label && (
                            <span className="block text-[11px] text-muted-foreground">{label}</span>
                          )}
                          {isExempt && !done && (
                            <span className="block text-[11px] text-muted-foreground">{t("onboardingExemptHint")}</span>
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
        {/* Только что закрыл последний пункт — список не схлопывается из-под пальца:
            человек может захотеть снять ошибочную галочку. */}
        <details className="group" open={Object.keys(local).length > 0 || undefined}>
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
