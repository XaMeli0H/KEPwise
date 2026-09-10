"use client";

// Конфигуратор пунктов приёма на работу.
//
// Список редактируется на месте, без отдельной формы на каждый пункт: пунктов
// восемь-двенадцать, и переход на страницу ради одной галочки «для водителей»
// превращает пятиминутную настройку в десять переходов.

import { useState, useTransition } from "react";
import { useI18n } from "@/lib/i18n/context";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { JOB_ROLE_KEY, JOB_ROLE_ORDER } from "@/lib/personnel/job-roles";
import { onboardingItemLabel, type OnboardingItemRow } from "@/lib/personnel/onboarding-items";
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
  const [newTitle, setNewTitle] = useState("");
  // Подсчёт «в скольких карточках отмечен пункт» идёт к серверу и занимает
  // заметное время. Без индикации человек жмёт «Удалить» второй раз.
  const [counting, setCounting] = useState<string | null>(null);

  const run = (fn: () => Promise<unknown>) => {
    setError(null);
    startTransition(async () => {
      try {
        await fn();
      } catch (e) {
        setError(tError(e instanceof Error ? e.message : null));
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

  return (
    <div className="space-y-3">
      {error && <p className="rounded-2xl bg-card p-3 text-sm text-danger">{error}</p>}

      {items.length === 0 && (
        <p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground">
          {t("onboardingNoItems")}
        </p>
      )}

      {items.map((item) => (
        <section key={item.id} className="rounded-2xl bg-card p-4 shadow-sm">
          <div className="flex items-start justify-between gap-3">
            {item.isDefault ? (
              <p className="font-medium">{onboardingItemLabel(item, t)}</p>
            ) : (
              <Input
                defaultValue={item.title}
                disabled={pending}
                onBlur={(e) => {
                  if (e.target.value.trim() !== item.title) save(item, { title: e.target.value });
                }}
                className="max-w-xs"
              />
            )}
            <label className="flex shrink-0 items-center gap-2 text-sm text-muted-foreground">
              <input
                type="checkbox"
                checked={item.active}
                disabled={pending}
                onChange={(e) => save(item, { active: e.target.checked })}
                className="size-4"
              />
              {t("onboardingItemActive")}
            </label>
          </div>

          <p className="mt-3 text-xs font-medium text-muted-foreground">
            {t("onboardingItemRoles")}
          </p>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {/* Пустой набор должностей = пункт положен всем. Отдельная кнопка
                «для всех» честнее пустоты: иначе не отличить «ещё не выбрали»
                от «выбрали никого». */}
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

          <div className="mt-3 flex flex-wrap items-end gap-3">
            <label className="text-sm">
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

            <Button
              variant="ghost"
              disabled={pending || counting === item.id}
              loading={counting === item.id}
              onClick={() => void remove(item)}
              className="ml-auto min-h-9 px-3 text-danger"
            >
              {t("delete")}
            </Button>
          </div>
        </section>
      ))}

      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex-1 text-sm">
            <span className="mb-1 block text-xs font-medium text-muted-foreground">
              {t("onboardingItemTitle")}
            </span>
            <Input
              value={newTitle}
              disabled={pending}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder={t("onboardingItemAdd")}
            />
          </label>
          <Button
            disabled={pending || !newTitle.trim()}
            onClick={() =>
              run(async () => {
                await addOnboardingItem({
                  title: newTitle,
                  roles: [],
                  responsible: null,
                  dueDays: null,
                });
                setNewTitle("");
              })
            }
            className="min-h-11"
          >
            {t("onboardingItemAdd")}
          </Button>
        </div>
      </section>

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
