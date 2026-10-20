"use client";

// Шторка жалобы на сообщение (274; спек § 8). Та же нижняя шторка-портал, что
// меню сообщения: цитата, пять причин одним нажатием, необязательный
// комментарий до 1000 знаков. Отказ (предел жалоб в сутки, сообщение уже
// удалено) остаётся в шторке текстом: тост чата лежит под её затемнением.
import { useState } from "react";
import { createPortal } from "react-dom";
import { AppIcon } from "@/components/ui/app-icon";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { useBackdropDismiss } from "@/lib/hooks/use-backdrop-dismiss";
import { reportChatMessage } from "@/lib/actions/chat-moderation";
import { REPORT_COMMENT_MAX, REPORT_REASONS, REPORT_REASON_KEYS } from "@/lib/chat/moderation";
import type { ChatFeedMessage } from "@/lib/chat/feed";
import type { ChatReportReason } from "@/types/database";

/** Длина по кодовым точкам — так же считает действие (`Array.from`). */
function clip(v: string): string {
  const chars = Array.from(v);
  return chars.length <= REPORT_COMMENT_MAX ? v : chars.slice(0, REPORT_COMMENT_MAX).join("");
}

export function ReportSheet({
  message,
  onClose,
  onSent,
}: {
  message: ChatFeedMessage;
  onClose: () => void;
  onSent: () => void;
}) {
  const { t, tError } = useI18n();
  const backdrop = useBackdropDismiss(onClose);
  const [reason, setReason] = useState<ChatReportReason | null>(null);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const files = message.company_chat_attachments?.length ?? 0;
  const quote = message.body?.trim() || (files ? `📎 ${files}` : "");

  async function send() {
    if (!reason || busy) return;
    setBusy(true);
    setError(null);
    try {
      await reportChatMessage({ messageId: message.id, reason, comment: comment.trim() });
      onSent();
    } catch (e) {
      setError(tError(errorCode(e)));
    } finally {
      setBusy(false);
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-[80] flex h-[100dvh] items-end justify-center bg-black/40" {...backdrop} role="dialog" aria-modal="true">
      <div className="max-h-[92dvh] w-full max-w-lg space-y-3 overflow-y-auto rounded-t-2xl border border-border bg-card p-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))]">
        <p className="flex items-center gap-2 text-sm font-semibold">
          <AppIcon name="warn" className="size-4.5 text-danger" />
          {t("chatReportTitle")}
        </p>
        {quote && (
          <blockquote className="line-clamp-2 whitespace-pre-wrap break-words border-l-2 border-border pl-3 text-sm text-muted-foreground">
            {quote}
          </blockquote>
        )}
        <div role="radiogroup" aria-label={t("chatReportTitle")} className="space-y-2">
          {REPORT_REASONS.map((r) => (
            <button
              key={r}
              type="button"
              role="radio"
              aria-checked={reason === r}
              onClick={() => setReason(r)}
              className={`flex min-h-12 w-full items-center gap-3 rounded-xl border px-3 text-left text-sm ${
                reason === r ? "border-accent bg-accent/10 font-medium" : "border-border"
              }`}
            >
              <span
                aria-hidden="true"
                className={`flex size-4.5 shrink-0 items-center justify-center rounded-full border ${reason === r ? "border-accent" : "border-muted-foreground/50"}`}
              >
                {reason === r && <span className="size-2.5 rounded-full bg-accent" />}
              </span>
              {t(REPORT_REASON_KEYS[r])}
            </button>
          ))}
        </div>
        <div>
          <textarea
            value={comment}
            onChange={(e) => setComment(clip(e.target.value))}
            placeholder={t("chatReportCommentPlaceholder")}
            rows={3}
            className="w-full resize-none rounded-xl border border-border bg-background px-3 py-2 text-sm"
          />
          <p className="text-right text-[11px] text-muted-foreground">{`${Array.from(comment).length}/${REPORT_COMMENT_MAX}`}</p>
        </div>
        <p className="text-xs text-muted-foreground">{t("chatReportHint")}</p>
        {error && (
          <p role="alert" className="rounded-xl bg-danger/10 px-3 py-2 text-xs text-danger">
            {error}
          </p>
        )}
        <button
          type="button"
          onClick={() => void send()}
          disabled={!reason || busy}
          className="min-h-12 w-full rounded-full bg-accent text-sm font-semibold text-accent-foreground disabled:opacity-40"
        >
          {t("chatReportSend")}
        </button>
        <button type="button" onClick={onClose} className="min-h-11 w-full rounded-full border border-border text-sm text-muted-foreground">
          {t("cancel")}
        </button>
      </div>
    </div>,
    document.body,
  );
}
