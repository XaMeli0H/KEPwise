"use client";

// Связки фирм в кабинете платформы (236): выбрать две головные организации →
// «Предложить связку»; список пар со статусом и датами подтверждений; «Разорвать».
// Предлагает и рвёт платформа (оба действия пишутся в журнал доступа обеих фирм),
// подтверждают собственники в своих настройках.
import { useState, useTransition } from "react";
import { AppIcon } from "@/components/ui/app-icon";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { formatDate } from "@/lib/i18n/datetime";
import {
  platformDissolveCompanyLink,
  proposeCompanyLink,
  type CompanyLinkAdminView,
} from "@/lib/actions/company-links";

const selectCls = "min-h-9 w-full rounded-lg border border-border bg-card px-2 text-sm";

const STATUS_KEY = {
  proposed: "lnkStatusProposed",
  active: "lnkStatusActive",
  declined: "lnkStatusDeclined",
  dissolved: "lnkStatusDissolved",
} as const;

export function CompanyLinksSection({
  companies,
  links,
  timezone,
}: {
  /** Только головные организации: связываются фирмы целиком, не локации. */
  companies: { id: string; name: string }[];
  links: CompanyLinkAdminView[];
  timezone: string;
}) {
  const { t, tf, tError, locale } = useI18n();
  const { confirm, dialog } = useConfirm();
  const [pending, start] = useTransition();
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const run = (fn: () => Promise<unknown>, onOk?: () => void) => {
    setError(null);
    setDone(false);
    start(async () => {
      try {
        await fn();
        onOk?.();
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  };

  const side = (c: { name: string; confirmedAt: string | null }) =>
    `${c.name || "—"}: ${c.confirmedAt ? tf("lnkConfirmedAt", { date: formatDate(c.confirmedAt, timezone, locale) }) : t("lnkWaiting")}`;

  return (
    <details className="rounded-2xl bg-card p-4 shadow-sm">
      <summary className="cursor-pointer text-sm font-medium">
        <AppIcon name="swap" className="inline size-4 -translate-y-px" /> {t("lnkTitle")}
        {links.length > 0 && <span className="ml-1 text-xs text-muted-foreground">({links.length})</span>}
      </summary>
      <p className="mt-2 text-xs text-muted-foreground">{t("lnkPlatformHint")}</p>

      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        {[
          { label: t("lnkPickA"), value: a, set: setA },
          { label: t("lnkPickB"), value: b, set: setB },
        ].map((f) => (
          <label key={f.label} className="flex flex-col gap-1">
            <span className="text-xs font-medium text-muted-foreground">{f.label}</span>
            <select value={f.value} onChange={(e) => f.set(e.target.value)} className={selectCls} disabled={pending}>
              <option value="">{t("lnkPickPlaceholder")}</option>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <button
        type="button"
        disabled={pending || !a || !b || a === b}
        onClick={() =>
          run(
            () => proposeCompanyLink(a, b),
            () => {
              setA("");
              setB("");
              setDone(true);
            },
          )
        }
        className="mt-3 min-h-10 rounded-xl bg-blue-600 px-4 text-sm font-medium text-white disabled:opacity-50"
      >
        {t("lnkPropose")}
      </button>
      {error && <p className="mt-2 text-xs text-danger">{error}</p>}
      {done && <p className="mt-2 text-xs text-success">{t("lnkProposedOk")}</p>}

      {links.length === 0 ? (
        <p className="mt-3 text-xs text-muted-foreground">{t("lnkPlatformEmpty")}</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {links.map((l) => {
            const open = l.status === "proposed" || l.status === "active";
            return (
              <li key={l.id} className={`rounded-xl bg-muted/50 p-3 text-xs ${open ? "" : "opacity-70"}`}>
                <div className="flex items-start justify-between gap-2">
                  <p className="min-w-0 truncate text-sm font-medium">
                    {l.companyA.name || "—"} ↔ {l.companyB.name || "—"}
                  </p>
                  <span className="shrink-0 rounded-full bg-card px-2 py-0.5 text-[11px] font-medium">
                    {t(STATUS_KEY[l.status])}
                  </span>
                </div>
                <p className="mt-0.5 text-muted-foreground">
                  {tf("lnkProposedOn", { date: formatDate(l.proposedAt, timezone, locale) })}
                </p>
                <ul className="mt-1.5 space-y-0.5 text-muted-foreground">
                  <li>{side(l.companyA)}</li>
                  <li>{side(l.companyB)}</li>
                </ul>
                {open && (
                  <button
                    type="button"
                    disabled={pending}
                    onClick={async () => {
                      if (await confirm(tf("lnkPlatformDissolveAsk", { a: l.companyA.name, b: l.companyB.name }), t("lnkDissolve"))) {
                        run(() => platformDissolveCompanyLink(l.id));
                      }
                    }}
                    className="mt-2 min-h-9 rounded-lg border border-border px-3 text-xs font-medium disabled:opacity-50"
                  >
                    {t("lnkDissolve")}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {dialog}
    </details>
  );
}
