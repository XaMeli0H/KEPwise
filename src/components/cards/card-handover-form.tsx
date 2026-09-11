// Передача карты: выдать водителю или принять обратно, под подпись.
// Подпись рисуется тем же SignaturePad, что у осмотров и передач авто.
"use client";

import { useState } from "react";
import { localToday } from "@/lib/i18n/local-date";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { addCardHandover } from "@/lib/actions/cards";
import { SignaturePad } from "@/components/fleet/signature-pad";
import { Spinner } from "@/components/ui/spinner";
import type { DriverOption } from "@/lib/cards/query";

function today(): string {
  return localToday();
}

export function CardHandoverForm({
  cardId,
  drivers,
  holderId,
}: {
  cardId: string;
  drivers: DriverOption[];
  /** Текущий держатель: если карта на руках — предлагаем принять обратно. */
  holderId: string | null;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const [action, setAction] = useState<"issued" | "returned">(holderId ? "returned" : "issued");
  const [employeeId, setEmployeeId] = useState(holderId ?? "");
  const [occurredOn, setOccurredOn] = useState(today);
  const [signature, setSignature] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const field = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";
  const tab = (active: boolean) =>
    `flex-1 rounded-full px-3 py-2 text-center text-sm font-medium transition ${
      active ? "bg-accent text-accent-foreground" : "text-muted-foreground"
    }`;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (action === "issued" && !employeeId) {
      setError(t("fcIssueTo"));
      return;
    }
    setError(null);
    start(async () => {
      const r = await addCardHandover({
        cardId,
        action,
        employeeId: action === "issued" ? employeeId : (holderId ?? (employeeId || null)),
        occurredOn,
        signatureDataUrl: signature,
        note,
      });
      if (!r.ok) {
        setError(tError(r.error));
        return;
      }
      setSignature(null);
      setNote("");
      router.refresh();
    });
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="flex gap-1 rounded-full bg-muted/60 p-1">
        <button type="button" onClick={() => setAction("issued")} className={tab(action === "issued")}>
          {t("fcIssue")}
        </button>
        <button
          type="button"
          onClick={() => setAction("returned")}
          className={tab(action === "returned")}
          disabled={!holderId}
        >
          {t("fcReturn")}
        </button>
      </div>

      {action === "issued" && (
        <label className="block space-y-1 text-xs text-muted-foreground">
          {t("fcIssueTo")}
          {drivers.length === 0 && <span className="block text-sm">{t("emptyNoDriversHint")}</span>}
          <select
            value={employeeId}
            onChange={(e) => setEmployeeId(e.target.value)}
            className={field}
            required
            disabled={drivers.length === 0}
          >
            <option value="">{t("fcIssueTo")}</option>
            {drivers.map((d) => (
              <option key={d.id} value={d.id}>
                {d.full_name}
              </option>
            ))}
          </select>
        </label>
      )}

      <label className="block space-y-1 text-xs text-muted-foreground">
        {t("repairDate")}
        <input
          type="date"
          value={occurredOn}
          onChange={(e) => setOccurredOn(e.target.value)}
          className={field}
          required
        />
      </label>

      <div className="space-y-1">
        <p className="text-xs text-muted-foreground">{t("dmgStepSignatures")}</p>
        <SignaturePad value={signature} onChange={setSignature} />
      </div>

      <label className="block space-y-1 text-xs text-muted-foreground">
        {t("note")}
        <input value={note} onChange={(e) => setNote(e.target.value)} className={field} />
      </label>

      {error && <p className="text-sm text-danger">{error}</p>}
      <button
        type="submit"
        disabled={pending}
        aria-busy={pending || undefined}
        className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-accent px-3 text-sm font-medium text-accent-foreground transition-transform duration-100 active:scale-[0.98] disabled:opacity-50"
      >
        {pending && <Spinner />}
        {action === "issued" ? t("fcIssue") : t("fcReturn")}
      </button>
    </form>
  );
}
