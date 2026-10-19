"use client";

// Действия экрана пакета (этап 3): «Повторить» распознавание упавшего/зависшего
// пакета, «Отменить пакет» (не тот PDF), «Подтвердить» документ одним нажатием
// (ТЗ § 2: каждое значение — одним тапом; массового подтверждения нет).
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useLeave } from "@/components/layout/use-leave";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { cancelMaBatch, updateMaDocument } from "@/lib/actions/marktzugang";
import { useAiConsent } from "@/components/ai/ai-consent-provider";

export function MaBatchRetry({ batchId }: { batchId: string }) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const { ensure } = useAiConsent();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  return (
    <div className="space-y-2">
      <Button
        type="button"
        loading={pending}
        onClick={async () => {
          setError(null);
          // Согласие на ИИ (272) — повтор тоже шлёт страницы к модели.
          if (!(await ensure())) return;
          setPending(true);
          try {
            const res = await fetch("/api/marktzugang/analyze", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ retryBatchId: batchId }),
            });
            const json = (await res.json().catch(() => ({}))) as { error?: string };
            if (!res.ok) setError(tError(json.error ?? "error"));
          } catch {
            setError(t("maAiConnectionLost"));
          } finally {
            setPending(false);
            router.refresh();
          }
        }}
      >
        {pending ? t("maAiAnalyzing") : t("maAiRetry")}
      </Button>
      {error && <p className="text-sm text-danger">{error}</p>}
    </div>
  );
}

export function MaBatchCancel({ batchId }: { batchId: string }) {
  const { t, tError } = useI18n();
  const leave = useLeave();
  const { confirm, dialog } = useConfirm();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <>
      <button
        type="button"
        disabled={pending}
        className="text-sm text-muted-foreground hover:text-danger disabled:opacity-50"
        onClick={async () => {
          if (!(await confirm(t("maBatchCancelConfirm"), t("maBatchCancel")))) return;
          start(async () => {
            try {
              await cancelMaBatch({ id: batchId });
              // Пачки больше нет — шаг назад к экрану, откуда её открыли, а не push (17.10).
              leave.back("/marktzugang/documents", { refresh: true });
            } catch (e) {
              setError(tError(errorCode(e) ?? "error"));
            }
          });
        }}
      >
        ✕ {t("maBatchCancel")}
      </button>
      {error && <p className="text-sm text-danger">{error}</p>}
      {dialog}
    </>
  );
}

export function MaQuickConfirm({
  doc,
}: {
  doc: {
    id: string;
    doc_type: string;
    instance_key: string | null;
    issued_on: string | null;
    valid_until: string | null;
    note: string;
  };
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <Button
        type="button"
        variant="secondary"
        className="min-h-9 px-3 text-xs"
        loading={pending}
        onClick={() =>
          start(async () => {
            setError(null);
            try {
              await updateMaDocument({ ...doc, confirm: true });
              router.refresh();
            } catch (e) {
              setError(tError(errorCode(e) ?? "error"));
            }
          })
        }
      >
        {t("maConfirmAction")}
      </Button>
      {error && <span className="text-xs text-danger">{error}</span>}
    </span>
  );
}
