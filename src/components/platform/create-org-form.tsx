"use client";

import { useState, useTransition } from "react";
import { createOrganization } from "@/lib/actions/platform";
import { useI18n } from "@/lib/i18n/context";

export function CreateOrgForm() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [limit, setLimit] = useState("35");
  const [pending, start] = useTransition();

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="w-full rounded-xl bg-accent px-3 py-2.5 text-sm font-medium text-accent-foreground"
      >
        ＋ {t("createOrganization")}
      </button>
    );
  }

  const field = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        start(async () => {
          await createOrganization({ name, vehicleLimit: Number(limit) || 35 });
          setOpen(false);
          setName("");
          setLimit("35");
        });
      }}
      className="space-y-3 rounded-2xl border border-border bg-card p-4"
    >
      <input className={field} placeholder={t("name")} value={name} onChange={(e) => setName(e.target.value)} required />
      <div>
        <label className="text-xs text-muted-foreground">{t("vehicleLimit")}</label>
        <input type="number" min={1} className={field} value={limit} onChange={(e) => setLimit(e.target.value)} />
      </div>
      <div className="flex gap-2">
        <button type="button" onClick={() => setOpen(false)} className="flex-1 rounded-xl border border-border px-3 py-2 text-sm">
          {t("cancel")}
        </button>
        <button
          type="submit"
          disabled={pending}
          className="flex-1 rounded-xl bg-accent px-3 py-2 text-sm font-medium text-accent-foreground disabled:opacity-50"
        >
          {t("createOrganization")}
        </button>
      </div>
    </form>
  );
}
