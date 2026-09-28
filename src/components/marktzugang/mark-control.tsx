"use client";

// «Не относится» на пункт договорного списка (П6): отметка с причиной, снять —
// одной кнопкой (строка остаётся в истории, 209). Закон так не отмечают:
// у BNetzA нужное решает вариант заявки.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { removeMaItemMark, setMaItemMark } from "@/lib/actions/marktzugang";

export function MaMarkControl({
  listCode,
  docType,
  instanceKey,
  markId,
}: {
  listCode: string;
  docType: string;
  instanceKey: string | null;
  markId: string | null;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function run(fn: () => Promise<void>) {
    setError(null);
    start(async () => {
      try {
        await fn();
        setOpen(false);
        setReason("");
        router.refresh();
      } catch (e) {
        setError(tError(errorCode(e) ?? "error"));
      }
    });
  }

  if (markId) {
    return (
      <span className="inline-flex items-center gap-2">
        <button
          type="button"
          disabled={pending}
          onClick={() => run(() => removeMaItemMark({ id: markId }))}
          className="font-medium text-accent hover:underline disabled:opacity-50"
        >
          {t("maMarkUndo")}
        </button>
        {error && <span className="text-danger">{error}</span>}
      </span>
    );
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="text-muted-foreground hover:underline">
        {t("maMarkNa")}
      </button>
    );
  }

  return (
    <form
      className="mt-1 flex w-full flex-col gap-2 sm:flex-row sm:items-center"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => setMaItemMark({ list_code: listCode, doc_type: docType, instance_key: instanceKey, reason }));
      }}
    >
      <Input
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder={t("maMarkReasonPlaceholder")}
        maxLength={300}
        aria-label={t("maMarkReasonPlaceholder")}
      />
      <div className="flex gap-2">
        <Button type="submit" variant="secondary" loading={pending}>
          {t("maMarkNa")}
        </Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
          {t("cancel")}
        </Button>
      </div>
      {error && <p className="text-danger">{error}</p>}
    </form>
  );
}
