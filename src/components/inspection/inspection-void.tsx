"use client";

// Аннулировать обход, внесённый по ошибке (M1, 27.09). Не удаление: строка
// остаётся в истории с причиной, но перестаёт двигать срок «нужен обход».
// Та же форма, что у аннулирования точки одометра на этой же карточке.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { voidInspection } from "@/lib/actions/inspection";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function InspectionVoid({ id, vehicleId }: { id: string; vehicleId: string }) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const { confirm, dialog } = useConfirm();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [pending, run] = useGuardedSubmit();

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="min-h-11 text-[11px] font-medium text-danger underline"
      >
        {t("inspVoid")}
      </button>
    );
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) {
      setError(t("fuelVoidReasonRequired"));
      return;
    }
    if (pending || confirming) return;
    setError(null);
    // Подтверждение — ДО перехода (тот же приём, что у одометра): окно внутри
    // перехода ждало бы само себя, и кнопка крутилась бы вечно.
    setConfirming(true);
    let confirmed = false;
    try {
      confirmed = await confirm(t("inspVoidHint"));
    } finally {
      setConfirming(false);
    }
    if (!confirmed) return;
    run(async () => {
      const r = await voidInspection(id, vehicleId, reason);
      if (!r.ok) {
        setError(tError(r.error));
        return;
      }
      setOpen(false);
      router.refresh();
    });
  };

  return (
    <form onSubmit={submit} className="space-y-2 rounded-xl border border-danger/40 p-2">
      <p className="text-[11px] leading-snug text-muted-foreground">{t("inspVoidHint")}</p>
      <Input
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        maxLength={300}
        placeholder={t("reasonLabel")}
        aria-label={t("reasonLabel")}
        autoFocus
        required
      />
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="button" variant="secondary" onClick={() => setOpen(false)} disabled={pending || confirming} className="shrink-0">
          {t("cancel")}
        </Button>
        <Button type="submit" variant="danger" loading={pending} disabled={pending || confirming} className="flex-1">
          {t("inspVoid")}
        </Button>
      </div>
      {dialog}
    </form>
  );
}
