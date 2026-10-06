"use client";

// Протокол пересчёта (PDF, маршрут Task 10) и «Поставить печать» у закрытого
// без печати (спек 6.3, п. 5; риск 14: печать — после закрытия, не в той же
// транзакции).
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { downloadSigned, gestureStart } from "@/lib/download/client";
import { sealCountAgain } from "@/lib/actions/inventory-counts";
import { AppIcon } from "@/components/ui/app-icon";
import { Spinner } from "@/components/ui/spinner";

export function CountProtocolButton({ countId, draft }: { countId: string; draft: boolean }) {
  const { t, tError } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function download() {
    if (busy) return;
    setBusy(true);
    setError(null);
    const started = gestureStart();
    try {
      const res = await fetch(`/api/inventory/counts/${countId}/protocol`, { cache: "no-store" });
      const json = (await res.json().catch(() => null)) as { url?: string; fileName?: string; error?: string } | null;
      if (res.ok && json?.url) await downloadSigned(json.url, json.fileName, started);
      else setError(tError(json?.error ?? "rptErrBuild"));
    } catch {
      setError(tError("rptErrNetwork"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-1">
      <button
        type="button"
        onClick={download}
        disabled={busy}
        aria-busy={busy || undefined}
        className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 text-sm font-medium disabled:opacity-60"
      >
        {busy ? <Spinner /> : <AppIcon name="download" className="size-4" />}
        {t(draft ? "invCountProtocolDraft" : "invCountProtocol")}
      </button>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

export function CountSealButton({ countId }: { countId: string }) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const [error, setError] = useState<string | null>(null);

  const seal = () => {
    setError(null);
    start(async () => {
      try {
        const { sealed } = await sealCountAgain(countId);
        if (!sealed) setError(t("invCloseSealFailed"));
        router.refresh();
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  };

  return (
    <div className="space-y-1">
      <button
        type="button"
        onClick={seal}
        disabled={pending}
        className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-accent px-3 text-sm font-semibold text-accent-foreground disabled:opacity-50"
      >
        {pending && <Spinner />}
        {t("invCountSealAgain")}
      </button>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
