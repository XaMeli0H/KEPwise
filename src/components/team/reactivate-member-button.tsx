"use client";

// Вернуть отключённый аккаунт (128): раньше деактивированный исчезал из
// команды, и включить его обратно можно было только SQL-ом — а с депо
// отключение действует на всю компанию, цена ошибки выросла.
import { useState, useTransition } from "react";
import { setMemberActive } from "@/lib/actions/team";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";

export function ReactivateMemberButton({ memberId }: { memberId: string }) {
  const { t, tError } = useI18n();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="flex items-center gap-2">
      <button
        type="button"
        disabled={pending}
        onClick={() => {
          setError(null);
          start(async () => {
            try {
              await setMemberActive(memberId, true);
            } catch (e) {
              setError(tError(errorCode(e)));
            }
          });
        }}
        className="min-h-8 rounded-lg border border-border px-3 text-xs font-medium hover:bg-muted disabled:opacity-50"
      >
        {t("activate")}
      </button>
      {error && <span className="text-xs text-danger">{error}</span>}
    </span>
  );
}
