"use client";

import { useState } from "react";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { createOrganization } from "@/lib/actions/platform";
import { CARRIER_PRESETS } from "@/lib/org/carriers";
import { useI18n } from "@/lib/i18n/context";
import { reportActionError } from "@/lib/i18n/action-errors";

export function CreateOrgForm() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  // Машин в тарифе — стартовое число для счёта, не потолок (лимита по машинам нет).
  const [billable, setBillable] = useState("5");
  const [carrier, setCarrier] = useState("GLS");
  const [pending, start] = useGuardedSubmit();
  const [error, setError] = useState("");
  const [sentTo, setSentTo] = useState("");

  if (!open) {
    return (
      <div className="space-y-3">
        <button
          type="button"
          onClick={() => {
            setOpen(true);
            setSentTo("");
          }}
          className="w-full rounded-full bg-accent px-3 py-2.5 text-sm font-medium text-accent-foreground"
        >
          ＋ {t("createOrganization")}
        </button>
        {sentTo && (
          <p className="rounded-xl bg-accent/10 px-3 py-2 text-xs text-foreground">
            {t("inviteSent").replace("{email}", sentTo)}
          </p>
        )}
      </div>
    );
  }

  const field = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim() || !ownerEmail.trim()) return;
        setError("");
        start(async () => {
          const res = await createOrganization({
            name,
            billableVehicles: Number(billable) || 5,
            ownerEmail: ownerEmail.trim(),
            carrier: carrier.trim() || undefined,
          });
          if (!res.ok) {
            setError(t(reportActionError(res.error)));
            return;
          }
          const invited = res.email ?? ownerEmail.trim();
          setOpen(false);
          setName("");
          setOwnerEmail("");
          setBillable("5");
          setCarrier("GLS");
          setSentTo(invited);
        });
      }}
      className="space-y-3 rounded-2xl border border-border bg-card p-4"
    >
      <input className={field} placeholder={t("name")} value={name} onChange={(e) => setName(e.target.value)} required />
      <input className={field} type="email" placeholder={t("ownerEmail")} value={ownerEmail} onChange={(e) => setOwnerEmail(e.target.value)} required />
      <p className="text-xs text-muted-foreground">{t("inviteHintEmail")}</p>
      <div>
        <label className="text-xs text-muted-foreground">{t("carrier")}</label>
        <input list="carrier-presets-create" className={field} value={carrier} onChange={(e) => setCarrier(e.target.value)} maxLength={40} placeholder="GLS" />
        <datalist id="carrier-presets-create">
          {CARRIER_PRESETS.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
        <p className="mt-1 text-xs text-muted-foreground">{t("carrierHint")}</p>
      </div>
      <div>
        <label className="text-xs text-muted-foreground">{t("subBillableVehicles")}</label>
        <input type="number" min={0} className={field} value={billable} onChange={(e) => setBillable(e.target.value)} />
      </div>
      {error && <p className="text-xs text-danger">{error}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={() => setOpen(false)} className="flex-1 rounded-xl border border-border px-3 py-2 text-sm">
          {t("cancel")}
        </button>
        <button
          type="submit"
          disabled={pending}
          className="flex-1 rounded-full bg-accent px-3 py-2 text-sm font-medium text-accent-foreground disabled:opacity-50"
        >
          {t("createOrganization")}
        </button>
      </div>
    </form>
  );
}
