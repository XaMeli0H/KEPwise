"use client";

// Конфигуратор приёма на работу — чек-листами, как доска задач.
//
// Первый вариант был одной плоской лентой: карточка на пункт, в каждой развёрнуты
// должности, ответственный и срок. Двенадцать пунктов давали экран в три
// прокрутки, и на вопрос «что оформляют кладовщику» он не отвечал вовсе.
//
// Теперь то же самое лежит списками: общий и по одному на должность. Строка
// пункта — одна строка; всё, что с ним можно сделать, спрятано за «⋯» и
// раскрывается только для того пункта, который правят.
//
// Отдельной сущности «чек-лист» в базе нет: список — это должность, см.
// `onboarding-lists.ts`.

import { useState, useTransition } from "react";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { AppIcon } from "@/components/ui/app-icon";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { JOB_ROLE_KEY, JOB_ROLE_ORDER, isJobRole } from "@/lib/personnel/job-roles";
import { onboardingLists } from "@/lib/personnel/onboarding-lists";
import { ONBOARDING_GROUPS, ONBOARDING_GROUP_KEY, onboardingItemLabel, type OnboardingItemRow } from "@/lib/personnel/onboarding-items";
import {
  addOnboardingItem,
  countOnboardingItemUsage,
  deleteOnboardingItem,
  restoreDefaultOnboardingItems,
  updateOnboardingItem,
} from "@/lib/actions/onboarding";
import type { MemberInfo } from "@/lib/members/query";

export function OnboardingItemsForm({
  items,
  members,
}: {
  items: OnboardingItemRow[];
  members: MemberInfo[];
}) {
  const { t, tError } = useI18n();
  const { confirm, dialog } = useConfirm();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // Пустой список должности, заведённый прямо сейчас: в базе его нет и быть не
  // может — список существует ровно пока в нём есть пункты. Держим до первого
  // добавления, иначе добавлять некуда.
  const [draftLists, setDraftLists] = useState<string[]>([]);
  // Раскрытые настройки — по одному пункту за раз, иначе экран снова
  // превращается в ленту форм.
  const [openId, setOpenId] = useState<string | null>(null);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [newTitle, setNewTitle] = useState<Record<string, string>>({});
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

  const save = (item: OnboardingItemRow, patch: Partial<OnboardingItemRow>) =>
    run(() =>
      updateOnboardingItem({
        id: item.id,
        // Название своих пунктов правится, наших — нет: у них подпись из
        // словаря на шести языках, вписанный текст сделал бы её одноязычной.
        title: item.isDefault ? undefined : (patch.title ?? item.title),
        roles: patch.roles ?? item.roles,
        responsible: patch.responsible !== undefined ? patch.responsible : item.responsible,
        dueDays: patch.dueDays !== undefined ? patch.dueDays : item.dueDays,
        active: patch.active ?? item.active,
        group: patch.group ?? item.group,
      }),
    );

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

  const toggleRole = (item: OnboardingItemRow, role: string) => {
    const roles = item.roles.includes(role)
      ? item.roles.filter((r) => r !== role)
      : [...item.roles, role];
    save(item, { roles });
  };

  // Должность мимо справочника показываем как есть: подписи для неё нет, а
  // молча спрятать список нельзя — пункты в нём у людей отмечаются.
  const roleLabel = (role: string | null) => {
    if (role === null) return t("onboardingListCommon");
    const key = isJobRole(role) ? JOB_ROLE_KEY[role] : null;
    return key ? t(key) : role;
  };

  const memberName = (id: string | null) =>
    id ? (members.find((m) => m.id === id)?.fullName || t("teamMemberNoName")) : null;

  const addTo = (role: string | null) => {
    const key = role ?? "";
    const title = (newTitle[key] ?? "").trim();
    if (!title) return;
    run(async () => {
      await addOnboardingItem({
        // Пункт заводится сразу в тот список, куда его пишут: перекладывать его
        // вторым действием никто не станет — забудут, и пункт достанется всем.
        title,
        roles: role ? [role] : [],
        responsible: null,
        dueDays: null,
      });
      setNewTitle((prev) => ({ ...prev, [key]: "" }));
      if (role) setDraftLists((prev) => prev.filter((r) => r !== role));
    });
  };

  const lists = onboardingLists(items, JOB_ROLE_ORDER);
  const shown = [
    ...lists,
    ...draftLists
      .filter((role) => !lists.some((l) => l.role === role))
      .map((role) => ({ role, items: [] as OnboardingItemRow[] })),
  ];
  const freeRoles = JOB_ROLE_ORDER.filter((role) => !shown.some((l) => l.role === role));

  return (
    <div className="space-y-3">
      {error && <p className="rounded-2xl bg-card p-3 text-sm text-danger">{error}</p>}

      <div className="grid gap-3 md:grid-cols-2">
        {shown.map((list) => {
          const key = list.role ?? "";
          return (
            <section key={key} className="rounded-2xl bg-card p-3 shadow-sm">
              <div className="mb-2 flex items-center justify-between gap-2 px-1">
                <p className="text-sm font-semibold">{roleLabel(list.role)}</p>
                <span className="text-xs text-muted-foreground">{list.items.length}</span>
              </div>

              {list.items.length === 0 && (
                <p className="px-1 pb-2 text-xs text-muted-foreground">{t("onboardingNoItems")}</p>
              )}

              <ul>
                {list.items.map((item) => (
                  <li key={item.id} className="border-b border-border last:border-0">
                    <div className="flex min-h-11 items-center gap-2 px-1">
                      <div className="min-w-0 flex-1">
                        <p
                          className={`truncate text-sm ${
                            item.active ? "" : "text-muted-foreground line-through"
                          }`}
                        >
                          {onboardingItemLabel(item, t)}
                        </p>
                        {(item.responsible || item.dueDays) && (
                          <p className="truncate text-[11px] text-muted-foreground">
                            {[
                              memberName(item.responsible),
                              item.dueDays ? `${item.dueDays} ${t("daysShort")}` : null,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        )}
                      </div>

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

                    {/* Меню раскрывается ВНУТРИ строки, а не всплывает над ней.
                        Всплывающее обрезалось нижним краем карточки: у карточек
                        стеклянный фон (backdrop-filter), а он в Chromium режет
                        всё, что вылезает за их границы, — «Удалить» было видно
                        наполовину. */}
                    {menuId === item.id && (
                      <div role="menu" className="mb-1 rounded-xl border border-border p-1">
                        <button
                          type="button"
                          className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-medium hover:bg-muted"
                          onClick={() => {
                            setOpenId((id) => (id === item.id ? null : item.id));
                            setMenuId(null);
                          }}
                        >
                          <AppIcon name="pencil" className="size-4.5 shrink-0" />
                          {t("onboardingItemSetup")}
                        </button>
                        <button
                          type="button"
                          disabled={pending}
                          className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-medium hover:bg-muted"
                          onClick={() => {
                            save(item, { active: !item.active });
                            setMenuId(null);
                          }}
                        >
                          <AppIcon name="ok" className="size-4.5 shrink-0" />
                          {item.active ? t("onboardingItemDisable") : t("onboardingItemEnable")}
                        </button>
                        <button
                          type="button"
                          disabled={pending || counting === item.id}
                          className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-medium text-danger hover:bg-muted"
                          onClick={() => {
                            setMenuId(null);
                            void remove(item);
                          }}
                        >
                          <AppIcon name="trash" className="size-4.5 shrink-0" />
                          {t("delete")}
                        </button>
                      </div>
                    )}

                    {openId === item.id && (
                      <div className="space-y-3 rounded-xl bg-muted/40 p-3">
                        {!item.isDefault && (
                          <label className="block text-sm">
                            <span className="mb-1 block text-xs font-medium text-muted-foreground">
                              {t("onboardingItemTitle")}
                            </span>
                            <Input
                              defaultValue={item.title}
                              disabled={pending}
                              onBlur={(e) => {
                                if (e.target.value.trim() !== item.title) {
                                  save(item, { title: e.target.value });
                                }
                              }}
                            />
                          </label>
                        )}

                        <div>
                          <p className="mb-1 text-xs font-medium text-muted-foreground">
                            {t("onboardingItemRoles")}
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {/* Пустой набор должностей = пункт положен всем. Отдельная
                                кнопка «для всех» честнее пустоты: иначе не отличить
                                «ещё не выбрали» от «выбрали никого». */}
                            <button
                              type="button"
                              disabled={pending}
                              onClick={() => save(item, { roles: [] })}
                              className={`min-h-8 rounded-lg px-2.5 text-xs ${
                                item.roles.length === 0
                                  ? "bg-blue-600 text-white"
                                  : "border border-border text-muted-foreground"
                              }`}
                            >
                              {t("onboardingItemRolesAll")}
                            </button>
                            {JOB_ROLE_ORDER.map((role) => (
                              <button
                                key={role}
                                type="button"
                                disabled={pending}
                                onClick={() => toggleRole(item, role)}
                                className={`min-h-8 rounded-lg px-2.5 text-xs ${
                                  item.roles.includes(role)
                                    ? "bg-blue-600 text-white"
                                    : "border border-border text-muted-foreground"
                                }`}
                              >
                                {t(JOB_ROLE_KEY[role])}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div>
                          <p className="mb-1 text-xs font-medium text-muted-foreground">
                            {t("onboardingItemGroup")}
                          </p>
                          {/* Колонка чек-листа в карточке: оперативная (склад, машина,
                              карта, тур) или операционная (договор, документы, обучение). */}
                          <div className="flex flex-wrap gap-1.5">
                            {ONBOARDING_GROUPS.map((group) => (
                              <button
                                key={group}
                                type="button"
                                disabled={pending}
                                onClick={() => save(item, { group })}
                                className={`min-h-8 rounded-lg px-2.5 text-xs ${
                                  item.group === group
                                    ? "bg-blue-600 text-white"
                                    : "border border-border text-muted-foreground"
                                }`}
                              >
                                {t(ONBOARDING_GROUP_KEY[group])}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-end gap-3">
                          <label className="min-w-40 flex-1 text-sm">
                            <span className="mb-1 block text-xs font-medium text-muted-foreground">
                              {t("onboardingItemResponsible")}
                            </span>
                            <Select
                              value={item.responsible ?? ""}
                              disabled={pending}
                              onChange={(e) => save(item, { responsible: e.target.value || null })}
                            >
                              <option value="">{t("onboardingNoResponsible")}</option>
                              {members.map((m) => (
                                <option key={m.id} value={m.id}>
                                  {m.fullName || m.userId}
                                </option>
                              ))}
                            </Select>
                          </label>

                          <label className="text-sm">
                            <span className="mb-1 block text-xs font-medium text-muted-foreground">
                              {t("onboardingItemDue")}
                            </span>
                            <Input
                              type="number"
                              min={1}
                              max={365}
                              inputMode="numeric"
                              defaultValue={item.dueDays ?? ""}
                              disabled={pending}
                              onBlur={(e) =>
                                save(item, { dueDays: e.target.value ? Number(e.target.value) : null })
                              }
                              className="w-24"
                            />
                          </label>
                        </div>
                      </div>
                    )}
                  </li>
                ))}
              </ul>

              <div className="mt-2 flex items-center gap-2">
                <Input
                  value={newTitle[key] ?? ""}
                  disabled={pending}
                  onChange={(e) => setNewTitle((prev) => ({ ...prev, [key]: e.target.value }))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addTo(list.role);
                    }
                  }}
                  placeholder={t("onboardingItemAdd")}
                  className="min-h-10 text-sm"
                />
                <Button
                  variant="secondary"
                  disabled={pending || !(newTitle[key] ?? "").trim()}
                  onClick={() => addTo(list.role)}
                  className="min-h-10 shrink-0 px-3"
                >
                  +
                </Button>
              </div>
            </section>
          );
        })}
      </div>

      {freeRoles.length > 0 && (
        <section className="rounded-2xl bg-card p-3 shadow-sm">
          <label className="text-sm">
            <span className="mb-1 block text-xs font-medium text-muted-foreground">
              {t("onboardingListAdd")}
            </span>
            <Select
              value=""
              disabled={pending}
              onChange={(e) => {
                if (e.target.value) setDraftLists((prev) => [...prev, e.target.value]);
              }}
              className="max-w-xs"
            >
              <option value="">—</option>
              {freeRoles.map((role) => (
                <option key={role} value={role}>
                  {t(JOB_ROLE_KEY[role])}
                </option>
              ))}
            </Select>
          </label>
        </section>
      )}

      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="text-sm text-muted-foreground">{t("onboardingRestoreHint")}</p>
        <Button
          variant="secondary"
          disabled={pending}
          onClick={() => run(() => restoreDefaultOnboardingItems())}
          className="mt-2 min-h-9 px-3"
        >
          {t("onboardingRestore")}
        </Button>
      </section>

      {dialog}
    </div>
  );
}
