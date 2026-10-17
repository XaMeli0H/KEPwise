"use client";

import { useBackdropDismiss } from "@/lib/hooks/use-backdrop-dismiss";
import { useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "@/lib/i18n/context";

// Мини-диалог «Причина доступа»: обязательный текст → onConfirm(reason).
// Общий для входа в организацию (org-row) и режима поддержки (app-shell).
// Внутренность смонтирована только пока open — при каждом открытии поле
// заново инициализируется актуальным defaultReason (без setState в эффекте).
export function AccessReasonDialog({
  open,
  defaultReason = "",
  onConfirm,
  onClose,
}: {
  open: boolean;
  defaultReason?: string;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  if (!open) return null;
  return <DialogBody defaultReason={defaultReason} onConfirm={onConfirm} onClose={onClose} />;
}

function DialogBody({
  defaultReason,
  onConfirm,
  onClose,
}: {
  defaultReason: string;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [reason, setReason] = useState(defaultReason);
  const backdrop = useBackdropDismiss(onClose);
  // Портал в body: карточка организации (org-row) в теме «стекло» — containing
  // block для fixed, диалог иначе сжимался в неё же.
  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4"
      {...backdrop}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("accessReasonTitle")}
        className="w-full max-w-sm space-y-3 rounded-2xl bg-card p-4 shadow-lg"
        onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
        }}
      >
        <p className="text-sm font-semibold">{t("accessReasonTitle")}</p>
        <input
          autoFocus
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && reason.trim()) onConfirm(reason.trim());
          }}
          placeholder={t("accessReasonPrompt")}
          className="min-h-9 w-full rounded-xl border border-border bg-background px-3 py-2 text-sm"
        />
        {/* Кнопка отключена, пока поле пустое. Без этой строки отключённая
            кнопка выглядит как «приложение не пускает». */}
        {!reason.trim() && (
          <p className="text-xs text-muted-foreground">{t("accessReasonRequiredHint")}</p>
        )}
        <div className="flex justify-end gap-2 text-sm">
          <button
            type="button"
            className="min-h-9 rounded-xl px-3 py-1.5 text-muted-foreground"
            onClick={onClose}
          >
            {t("cancel")}
          </button>
          <button
            type="button"
            className="min-h-9 rounded-xl bg-accent px-3 py-1.5 font-medium text-accent-foreground disabled:opacity-50"
            disabled={!reason.trim()}
            onClick={() => onConfirm(reason.trim())}
          >
            {t("confirm")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
