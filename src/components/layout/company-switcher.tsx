"use client";

// Смена ФИРМЫ (23.09). Один человек работает в двух фирмах одним аккаунтом:
// раньше попасть во вторую можно было только выйдя и войдя заново, потому что
// переключатель знал лишь локации текущей компании.
//
// Живёт в шапке, на названии фирмы (просьба владельца): там человек и так
// смотрит, где он сейчас, и туда же тянется, когда хочет уйти в другую. Ниже
// «Инструменты» показывают ту же панель рядом с «Выйти» — сменить фирму и выйти
// из аккаунта это РАЗНЫЕ действия, и путать их нельзя.
//
// Кнопки нет вовсе, когда фирма одна: у большинства людей она одна, и лишний
// элемент в шапке им только мешает.
import { useBackdropDismiss } from "@/lib/hooks/use-backdrop-dismiss";
import { useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { switchCompany } from "@/lib/actions/depots";
import { useI18n } from "@/lib/i18n/context";
import { AppIcon } from "@/components/ui/app-icon";

export type CompanyLite = { id: string; name: string };

export function CompanySheet({
  companies,
  activeId,
  open,
  onClose,
}: {
  companies: CompanyLite[];
  activeId: string | null;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [pending, start] = useTransition();
  const backdrop = useBackdropDismiss(onClose);
  if (!open) return null;
  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex h-[100dvh] items-end justify-center bg-black/50"
      role="dialog"
      aria-modal="true"
      {...backdrop}
    >
      <div
        className="w-full max-w-lg rounded-t-2xl border border-border bg-card p-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))]"
      >
        <p className="mb-3 text-sm font-semibold">{t("companySwitch")}</p>
        <div className="space-y-2">
          {companies.map((c) => {
            const current = c.id === activeId;
            return (
              <button
                key={c.id}
                type="button"
                disabled={pending || current}
                onClick={() => start(() => switchCompany(c.id))}
                className={`flex min-h-12 w-full items-center gap-2 rounded-xl border px-3 text-left text-sm disabled:opacity-60 ${
                  current ? "border-accent bg-accent/10 font-medium" : "border-border hover:bg-muted"
                }`}
              >
                <AppIcon name={current ? "ok" : "globe"} className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{c.name}</span>
                {current && <span className="shrink-0 text-xs text-muted-foreground">{t("companyCurrent")}</span>}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="mt-3 min-h-11 w-full rounded-full border border-border text-sm text-muted-foreground"
        >
          {t("cancel")}
        </button>
      </div>
    </div>,
    document.body,
  );
}

/** Кнопка «сменить фирму» для «Инструментов» — рядом с выходом из аккаунта. */
export function CompanySwitchButton({
  companies,
  activeId,
}: {
  companies: CompanyLite[];
  activeId: string | null;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  if (companies.length < 2) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="min-h-11 rounded-xl border border-border px-3 text-sm text-foreground hover:bg-muted"
      >
        <AppIcon name="globe" className="mr-1.5 inline size-4 -translate-y-px text-muted-foreground" />
        {t("companySwitch")}
      </button>
      <CompanySheet companies={companies} activeId={activeId} open={open} onClose={() => setOpen(false)} />
    </>
  );
}
