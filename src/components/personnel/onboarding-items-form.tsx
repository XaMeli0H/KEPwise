"use client";

// Конфигуратор приёма на работу: два чек-листа, как в карточке сотрудника.
//
// Первые два варианта (лента карточек, потом списки по должностям с
// ответственным и сроком) отвечали на вопросы, которых компания не задаёт.
// Решение пользователя 12.09: «просто конфигуратор чек-листов, без прочих
// усложнений». Осталось ровно то, что делают с бумажным листом: вписать
// пункт, вычеркнуть, переставить, перенести в другую колонку. 21.09 вернулись
// должности: у пункта можно отметить, кому он положен (пусто — всем), и
// бухгалтер не видит в карточке сканер и тур.
//
// Строка пункта — одна строка; действия спрятаны за «⋯» и раскрываются только
// для того пункта, который правят.

import { useState, useTransition } from "react";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { AppIcon } from "@/components/ui/app-icon";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useConfirm } from "@/components/ui/confirm-dialog";
import {
  ONBOARDING_GROUPS,
  ONBOARDING_GROUP_KEY,
  onboardingItemLabel,
  otherGroup,
  type OnboardingGroup,
  type OnboardingGroupRoles,
  type OnboardingItemRow,
} from "@/lib/personnel/onboarding-items";
import { JOB_ROLE_KEY, JOB_ROLE_ORDER } from "@/lib/personnel/job-roles";
import type { JobRole } from "@/types/database";
import {
  addOnboardingItem,
  countOnboardingItemUsage,
  deleteOnboardingItem,
  moveOnboardingItem,
  renameOnboardingItem,
  reorderOnboardingItem,
  restoreDefaultOnboardingItems,
  setOnboardingGroupRoles,
} from "@/lib/actions/onboarding";

export function OnboardingItemsForm({
  items,
  groupRoles,
}: {
  items: OnboardingItemRow[];
  /** Кому положена каждая колонка (171); пусто — всем. */
  groupRoles: OnboardingGroupRoles;
}) {
  const { t, tError } = useI18n();
  const { confirm, dialog } = useConfirm();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [menuId, setMenuId] = useState<string | null>(null);
  /** Раскрытая настройка должностей: колонка, а не пункт (171). */
  const [rolesGroup, setRolesGroup] = useState<OnboardingGroup | null>(null);
  const [renameId, setRenameId] = useState<string | null>(null);
  // Пункт, у которого сейчас открыт выбор должностей.
  const [newTitle, setNewTitle] = useState<Record<OnboardingGroup, string>>({ field: "", office: "" });
  // Подсчёт «в скольких карточках отмечен пункт» идёт к серверу и занимает
  // заметное время. Без индикации человек жмёт «Удалить» второй раз.
  const [counting, setCounting] = useState<string | null>(null);

  const run = (fn: () => Promise<unknown>) => {
    setError(null);
    startTransition(async () => {
      try {
        await fn();
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  };

  const remove = async (item: OnboardingItemRow) => {
    setError(null);
    setCounting(item.id);
    let used = 0;
    try {
      used = await countOnboardingItemUsage(item.id);
    } catch {
      // Число не посчиталось — спрашиваем без него. Молча удалять хуже, чем
      // спросить без цифры.
    } finally {
      setCounting(null);
    }
    // Подстановку делаем руками: `tFormat` берёт текст из полного словаря шести
    // локалей, а у клиента лежит только активная.
    const text = used
      ? t("onboardingItemDeleteWarn").split("{n}").join(String(used))
      : t("onboardingItemDeleteEmpty");
    if (!(await confirm(text))) return;
    run(() => deleteOnboardingItem(item.id));
  };

  const addTo = (group: OnboardingGroup) => {
    const title = newTitle[group].trim();
    if (!title) return;
    run(async () => {
      await addOnboardingItem({ title, group });
      setNewTitle((prev) => ({ ...prev, [group]: "" }));
    });
  };

  const toggleRole = (group: OnboardingGroup, role: JobRole) => {
    const current = groupRoles[group] ?? [];
    const next = current.includes(role) ? current.filter((r: JobRole) => r !== role) : [...current, role];
    run(() => setOnboardingGroupRoles({ group, roles: next }));
  };

  const menuItem = (
    label: string,
    icon: Parameters<typeof AppIcon>[0]["name"],
    onClick: () => void,
    opts: { danger?: boolean; disabled?: boolean } = {},
  ) => (
    <button
      type="button"
      disabled={pending || opts.disabled}
      className={`flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-medium hover:bg-muted disabled:opacity-50 ${
        opts.danger ? "text-danger" : ""
      }`}
      onClick={onClick}
    >
      <AppIcon name={icon} className="size-4.5 shrink-0" />
      {label}
    </button>
  );

  return (
    <div className="space-y-3">
      {error && <p className="rounded-2xl bg-card p-3 text-sm text-danger">{error}</p>}

      <div className="grid gap-3 md:grid-cols-2">
        {ONBOARDING_GROUPS.map((group) => {
          const rows = items.filter((item) => item.group === group);
          return (
            // `min-w-0` обязателен: элемент сетки по умолчанию `min-width: auto`, и
            // колонка растягивается под самый длинный пункт (22.09 на телефоне карточка
            // была 493 px при экране 360 — страница ехала боком, и название приходилось
            // искать прокруткой).
            <section key={group} className="min-w-0 rounded-2xl bg-card p-3 shadow-sm">
              <div className="mb-2 flex items-center justify-between gap-2 px-1">
                <p className="min-w-0 flex-1 truncate text-sm font-semibold">{t(ONBOARDING_GROUP_KEY[group])}</p>
                <div className="flex shrink-0 items-center gap-2">
                  {/* Кому положена колонка — видно, не раскрывая: «почему у бухгалтера
                      нет этого списка» иначе ищут по всем меню.
                      ПОДПИСЬ КОРОТКАЯ НАРОЧНО. Перечисление должностей росло с их
                      числом и вылезало за край колонки («Водитель · Бригадир
                      (Vorarbeiter)» уже не влезало, 22.09). Одна должность — её имя,
                      несколько — значок и число; кто именно, видно в раскрытом списке
                      прямо под шапкой. `max-w` с обрезкой — страховка на случай
                      длинного имени в другом языке. */}
                  {/* НЕ `<button>`: страница оборачивает форму в `<fieldset disabled>` у
                      того, кому дали только «просмотр», и кнопка гаснет вместе с формой —
                      человек не может даже ПОСМОТРЕТЬ, кому положена колонка. Обычная
                      ссылка-переключатель fieldset'ом не гасится: чтение остаётся. */}
                  <span
                    role="button"
                    tabIndex={0}
                    aria-expanded={rolesGroup === group}
                    onClick={() => setRolesGroup((g) => (g === group ? null : group))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setRolesGroup((g) => (g === group ? null : group));
                      }
                    }}
                    className="flex max-w-[9.5rem] cursor-pointer items-center gap-1 rounded-full border border-border px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground"
                  >
                    {(() => {
                      const picked = groupRoles[group] ?? [];
                      if (picked.length === 0) return <span className="truncate">{t("onboardingGroupAllRoles")}</span>;
                      if (picked.length === 1) {
                        return (
                          <>
                            <AppIcon name="users" className="size-3.5 shrink-0" />
                            <span className="truncate">{t(JOB_ROLE_KEY[picked[0]])}</span>
                          </>
                        );
                      }
                      return (
                        <>
                          <AppIcon name="users" className="size-3.5 shrink-0" />
                          <span className="tabular-nums">{picked.length}</span>
                        </>
                      );
                    })()}
                  </span>
                  <span className="text-xs text-muted-foreground">{rows.length}</span>
                </div>
              </div>

              {rolesGroup === group && (
                <div className="mb-2 rounded-xl border border-border p-2">
                  <p className="mb-1.5 text-[11px] leading-snug text-muted-foreground">
                    {t("onboardingGroupRolesHint")}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {JOB_ROLE_ORDER.map((role) => {
                      const on = (groupRoles[group] ?? []).includes(role);
                      return (
                        <button
                          key={role}
                          type="button"
                          disabled={pending}
                          aria-pressed={on}
                          onClick={() => toggleRole(group, role)}
                          className={`min-h-8 rounded-full border px-2.5 text-xs font-medium disabled:opacity-50 ${
                            on ? "border-primary bg-primary/12 text-primary" : "border-border text-muted-foreground hover:bg-muted"
                          }`}
                        >
                          {t(JOB_ROLE_KEY[role])}
                        </button>
                      );
                    })}
                  </div>
                  {(groupRoles[group] ?? []).length > 0 && (
                    <button
                      type="button"
                      disabled={pending}
                      className="mt-2 text-xs font-medium text-primary disabled:opacity-50"
                      onClick={() => run(() => setOnboardingGroupRoles({ group, roles: [] }))}
                    >
                      {t("onboardingRolesAll")}
                    </button>
                  )}
                </div>
              )}

              {rows.length === 0 && (
                <p className="px-1 pb-2 text-xs text-muted-foreground">{t("onboardingNoItems")}</p>
              )}

              <ul>
                {rows.map((item, index) => (
                  <li key={item.id} className="border-b border-border last:border-0">
                    <div className="flex min-h-11 items-start gap-2 px-1">
                      {renameId === item.id ? (
                        <Input
                          autoFocus
                          // У пункта шаблона в поле — текущая подпись; стереть её
                          // целиком значит вернуть словарную на шести языках.
                          defaultValue={item.title || onboardingItemLabel(item, t)}
                          disabled={pending}
                          className="min-h-9 w-full min-w-0 flex-1 text-sm"
                          onKeyDown={(e) => {
                            if (e.key === "Escape") setRenameId(null);
                            if (e.key === "Enter") {
                              e.preventDefault();
                              (e.target as HTMLInputElement).blur();
                            }
                          }}
                          onBlur={(e) => {
                            const title = e.target.value.trim();
                            setRenameId(null);
                            const unchanged = title === (item.title || onboardingItemLabel(item, t));
                            if (unchanged || (!title && !item.isDefault)) return;
                            run(() => renameOnboardingItem({ id: item.id, title }));
                          }}
                        />
                      ) : (
                        <div className="min-w-0 flex-1 py-1.5">
                          {/* Название ПЕРЕНОСИТСЯ, а не обрезается: «Arbeitszeitennachweis /
                              Anweisung zum Kontrollgerät» в одну строку телефона не входит
                              никогда, и обрезанное название не отвечает, что это за пункт.
                              `break-words` — на случай слова длиннее строки (немецкие
                              составные как раз такие). */}
                          <p className="text-sm leading-snug break-words">{onboardingItemLabel(item, t)}</p>
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => setMenuId((id) => (id === item.id ? null : item.id))}
                        aria-expanded={menuId === item.id}
                        aria-label={t("more")}
                        className="shrink-0 rounded-lg p-2 text-muted-foreground hover:bg-muted"
                      >
                        <AppIcon name="more" className="size-5" />
                      </button>
                    </div>

                    {renameId === item.id && item.isDefault && (
                      <p className="px-1 pb-1 text-[11px] text-muted-foreground">{t("onboardingRenameHint")}</p>
                    )}

                    {/* Меню раскрывается ВНУТРИ строки, а не всплывает над ней:
                        стеклянный фон карточек (backdrop-filter) в Chromium режет
                        всё, что вылезает за их границы. */}
                    {menuId === item.id && (
                      <div role="menu" className="mb-1 rounded-xl border border-border p-1">
                        {menuItem(t("onboardingItemRename"), "pencil", () => {
                          setRenameId(item.id);
                          setMenuId(null);
                        })}
                        {menuItem(t("moveUp"), "chevron", () => {
                          setMenuId(null);
                          run(() => reorderOnboardingItem({ id: item.id, direction: "up" }));
                        }, { disabled: index === 0 })}
                        {menuItem(t("moveDown"), "chevron", () => {
                          setMenuId(null);
                          run(() => reorderOnboardingItem({ id: item.id, direction: "down" }));
                        }, { disabled: index === rows.length - 1 })}
                        {menuItem(
                          t(otherGroup(group) === "field" ? "onboardingMoveToField" : "onboardingMoveToOffice"),
                          "list",
                          () => {
                            setMenuId(null);
                            run(() => moveOnboardingItem({ id: item.id, group: otherGroup(group) }));
                          },
                        )}
                        {menuItem(t("delete"), "trash", () => {
                          setMenuId(null);
                          void remove(item);
                        }, { danger: true, disabled: counting === item.id })}
                      </div>
                    )}
                  </li>
                ))}
              </ul>

              <div className="mt-2 flex items-center gap-2">
                <Input
                  value={newTitle[group]}
                  disabled={pending}
                  onChange={(e) => setNewTitle((prev) => ({ ...prev, [group]: e.target.value }))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addTo(group);
                    }
                  }}
                  placeholder={t("onboardingItemAdd")}
                  className="min-h-10 text-sm"
                />
                <Button
                  variant="secondary"
                  disabled={pending || !newTitle[group].trim()}
                  onClick={() => addTo(group)}
                  className="min-h-10 shrink-0 px-3"
                >
                  +
                </Button>
              </div>
            </section>
          );
        })}
      </div>

      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="text-sm text-muted-foreground">{t("onboardingRestoreHint")}</p>
        <Button
          variant="secondary"
          disabled={pending}
          onClick={async () => {
            // Спрашиваем: с 172 в шаблоне девятнадцать пунктов, и у фирмы, которая
            // завела такие же своими строками, они встанут рядом дублями — знаменатель
            // прогресса вырастет у каждого новичка. Отмены у восстановления нет,
            // убирать придётся по одному.
            if (!(await confirm(t("onboardingRestoreConfirm")))) return;
            run(() => restoreDefaultOnboardingItems());
          }}
          className="mt-2 min-h-9 px-3"
        >
          {t("onboardingRestore")}
        </Button>
      </section>

      {dialog}
    </div>
  );
}
