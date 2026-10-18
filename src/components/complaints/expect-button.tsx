"use client";

// «Ожидать UHB» у жалобы «потеряна» без требования (спек, уточнение 2): ожидаемое не
// родилось автоматически или его удалили — человек заводит его сам. Уже есть — карточка
// просто обновится и покажет его.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { expectWarenschaden } from "@/lib/actions/warenschaden";

export function ExpectButton({ complaintId }: { complaintId: string }) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, run] = useGuardedSubmit();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="space-y-1">
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          run(async () => {
            setError(null);
            try {
              await expectWarenschaden(complaintId);
              router.refresh();
            } catch (e) {
              setError(tError(errorCode(e)));
            }
          })
        }
        className="cv-visible min-h-11 rounded-full border border-border bg-card px-4 text-sm font-medium disabled:opacity-50"
      >
        {pending ? "…" : t("uhbExpectButton")}
      </button>
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
