"use client";

import { useState } from "react";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { createOrganization } from "@/lib/actions/platform";
import { CARRIER_PRESETS } from "@/lib/org/carriers";
import { useI18n } from "@/lib/i18n/context";
import { CredentialsBox } from "@/components/team/credentials-box";

export function CreateOrgForm() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [limit, setLimit] = useState("35");
  const [carrier, setCarrier] = useState("GLS");
  const [pending, start] = useGuardedSubmit();
  const [error, setError] = useState("");
  const [creds, setCreds] = useState<{ email: string; password: string } | null>(null);

  if (!open) {
    return (
      <div className="space-y-3">
        <button
          type="button"
          onClick={() => {
            setOpen(true);
            setCreds(null);
          }}
          className="w-full rounded-full bg-accent px-3 py-2.5 text-sm font-medium text-accent-foreground"
        >
          ＋ {t("createOrganization")}
        </button>
        {creds && <CredentialsBox email={creds.email} password={creds.password} />}
      </div>
    );
  }

  const field = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        setError("");
        start(async () => {
          const res = await createOrganization({
            name,
            vehicleLimit: Number(limit) || 35,
            ownerEmail: ownerEmail.trim() || undefined,
            carrier: carrier.trim() || undefined,
          });
          if (res.error) {
            // компания создана, но ссылку владельца сгенерировать не удалось — показываем причину
            setError(t(res.error));
            return;
          }
          setOpen(false);
          setName("");
          setOwnerEmail("");
          setLimit("35");
          setCarrier("GLS");
          setCreds(res.email && res.password ? { email: res.email, password: res.password } : null);
        });
      }}
      className="space-y-3 rounded-2xl border border-border bg-card p-4"
    >
      <input className={field} placeholder={t("name")} value={name} onChange={(e) => setName(e.target.value)} required />
      <input className={field} type="email" placeholder={t("ownerEmail")} value={ownerEmail} onChange={(e) => setOwnerEmail(e.target.value)} />
      <p className="text-xs text-muted-foreground">{t("inviteHint")}</p>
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
        <label className="text-xs text-muted-foreground">{t("vehicleLimit")}</label>
        <input type="number" min={1} className={field} value={limit} onChange={(e) => setLimit(e.target.value)} />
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
