"use client";

// «Связанные фирмы» в настройках компании (236): статус каждой связки, кто и когда
// подтвердил, «Подтвердить / Отклонить / Разорвать». Подтверждает, отклоняет и рвёт
// только собственник (функции базы это проверяют); админ без этой роли видит статус
// и подсказку. Последствия — в окне подтверждения приложения, не в window.confirm().
import { useState, useTransition } from "react";
import { respondCompanyLink, dissolveCompanyLink, type CompanyLinkView } from "@/lib/actions/company-links";
import { errorCode } from "@/lib/i18n/action-errors";
import { formatDate } from "@/lib/i18n/datetime";
import { useI18n } from "@/lib/i18n/context";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Button } from "@/components/ui/button";

const STATUS_KEY = {
  proposed: "lnkStatusProposed",
  active: "lnkStatusActive",
  declined: "lnkStatusDeclined",
  dissolved: "lnkStatusDissolved",
} as const;

const STATUS_STYLE = {
  proposed: "bg-warning/15 text-warning",
  active: "bg-success/15 text-success",
  declined: "bg-muted text-muted-foreground",
  dissolved: "bg-muted text-muted-foreground",
} as const;

export function LinkedCompanies({
  links,
  isOwner,
  canWrite,
  timezone,
}: {
  links: CompanyLinkView[];
  /** Собственник фирмы: только он подтверждает, отклоняет и разрывает. */
  isOwner: boolean;
  /** Подписка не «только чтение» (`canWrite(session)`). */
  canWrite: boolean;
  timezone: string | null;
}) {
  const { t, tf, tError, locale } = useI18n();
  const { confirm, dialog } = useConfirm();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const run = (fn: () => Promise<unknown>) => {
    setError(null);
    start(async () => {
      try {
        await fn();
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  };

  const day = (iso: string) => formatDate(iso, timezone, locale);
  const canAct = isOwner && canWrite;

  if (links.length === 0) {
    return <p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground shadow-sm">{t("lnkEmpty")}</p>;
  }

  return (
    <div className="space-y-3">
      {error && <p className="rounded-2xl bg-card p-3 text-sm text-danger">{error}</p>}
      {!isOwner && <p className="px-1 text-xs text-muted-foreground">{t("lnkOwnerOnly")}</p>}
      <ul className="space-y-2">
        {links.map((l) => {
          const name = l.otherCompany.name;
          const open = l.status === "proposed" || l.status === "active";
          // Чей ход: связка предложена, а наша отметка ещё пуста (как awaitingMyConfirmation).
          const mine = l.status === "proposed" && l.myConfirmedAt == null;
          return (
            <li key={l.id} className={`rounded-2xl bg-card p-4 shadow-sm ${open ? "" : "opacity-70"}`}>
              <div className="flex items-start justify-between gap-3">
                <p className="min-w-0 truncate text-sm font-semibold">{name}</p>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${STATUS_STYLE[l.status]}`}>
                  {t(STATUS_KEY[l.status])}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">{tf("lnkProposedOn", { date: day(l.proposedAt) })}</p>
              {l.status !== "declined" && l.status !== "dissolved" && (
                <ul className="mt-2 space-y-0.5 text-xs text-muted-foreground">
                  <li>{l.myConfirmedAt ? tf("lnkYouConfirmed", { date: day(l.myConfirmedAt) }) : t("lnkYouPending")}</li>
                  <li>
                    {l.otherConfirmedAt
                      ? tf("lnkOtherConfirmed", { name, date: day(l.otherConfirmedAt) })
                      : tf("lnkOtherPending", { name })}
                  </li>
                </ul>
              )}
              {open && canAct && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {mine && (
                    <>
                      <Button
                        type="button"
                        disabled={pending}
                        onClick={async () => {
                          if (await confirm(tf("lnkAcceptAsk", { name }), t("lnkAccept"))) run(() => respondCompanyLink(l.id, true));
                        }}
                      >
                        {t("lnkAccept")}
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={pending}
                        onClick={async () => {
                          if (await confirm(tf("lnkDeclineAsk", { name }), t("lnkDecline"))) run(() => respondCompanyLink(l.id, false));
                        }}
                      >
                        {t("lnkDecline")}
                      </Button>
                    </>
                  )}
                  {!mine && (
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={pending}
                      onClick={async () => {
                        if (await confirm(tf("lnkDissolveAsk", { name }), t("lnkDissolve"))) run(() => dissolveCompanyLink(l.id));
                      }}
                    >
                      {t("lnkDissolve")}
                    </Button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {dialog}
    </div>
  );
}
