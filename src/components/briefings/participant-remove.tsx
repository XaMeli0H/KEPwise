"use client";

// «Убрать из ведомости» у неотмеченного участника поимённой ведомости (спек
// 28.09, § 4.6, находка F7): выбрали не того человека, а пересборки по
// должностям у такой ведомости нет. Только `pending` в черновике — остальное
// улика, и страж базы его не отдаст.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { removePendingParticipant } from "@/lib/actions/briefings";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { useConfirm } from "@/components/ui/confirm-dialog";

export function ParticipantRemoveButton({
  briefingId,
  participantId,
  name,
  label,
  confirmText,
}: {
  briefingId: string;
  participantId: string;
  name: string;
  label: string;
  /** «Убрать {name} из ведомости?» */
  confirmText: string;
}) {
  const { tError } = useI18n();
  const router = useRouter();
  const { confirm, dialog } = useConfirm();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  return (
    <>
      <button
        type="button"
        disabled={pending}
        onClick={async () => {
          if (!(await confirm(confirmText.replace("{name}", name)))) return;
          setError(null);
          startTransition(async () => {
            try {
              await removePendingParticipant({ briefingId, participantId });
              router.refresh();
            } catch (e) {
              setError(tError(errorCode(e)));
            }
          });
        }}
        className="min-h-11 shrink-0 rounded-lg border border-border px-2 text-xs text-muted-foreground disabled:opacity-50"
      >
        {label}
      </button>
      {error && <span className="block text-xs text-danger">{error}</span>}
      {dialog}
    </>
  );
}
