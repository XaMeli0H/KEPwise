"use client";

// Лента комментариев требования (копия ленты жалобы на warenschaden_comments): append-only,
// ошибочный отменяет автор или админ фирмы — строка остаётся «Комментарий отменён · кем · дата».
// Без права на правку (claims view, read-only подписка) — ни поля ввода, ни «Отменить».
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { addWarenschadenComment, cancelWarenschadenComment } from "@/lib/actions/warenschaden";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { FileField } from "@/components/ui/file-field";
import { AppIcon } from "@/components/ui/app-icon";
import { useUploadOnce } from "./use-upload-once";

export type WarenschadenFeedComment = {
  id: string;
  authorName: string;
  /** Дата уже в поясе фирмы и языке человека. */
  at: string;
  body: string;
  files: { path: string; url: string | null; pdf: boolean }[];
  mayCancel: boolean;
  removed: { by: string; at: string } | null;
};

export function WarenschadenFeed({
  claimId,
  orgId,
  canEdit,
  comments,
}: {
  claimId: string;
  orgId: string;
  canEdit: boolean;
  comments: WarenschadenFeedComment[];
}) {
  const { t, tf, tError } = useI18n();
  const router = useRouter();
  const { confirm, dialog } = useConfirm();
  const [pending, run] = useGuardedSubmit();
  const [body, setBody] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [fileKey, setFileKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  // Отказ action — повтор «Отправить» не грузит те же файлы второй раз.
  const upload = useUploadOnce(orgId);

  const send = () => {
    if (!body.trim() && !files.length) return;
    setError(null);
    run(async () => {
      try {
        const paths = await upload(files);
        await addWarenschadenComment(claimId, body, paths);
        setBody("");
        setFiles([]);
        setFileKey((k) => k + 1);
        router.refresh();
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  };

  const cancel = async (id: string) => {
    if (!(await confirm(t("cfeedCancelConfirm"), t("cfeedCancel")))) return;
    setError(null);
    run(async () => {
      try {
        await cancelWarenschadenComment(id);
        router.refresh();
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  };

  return (
    <section className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
      <p className="text-sm font-semibold">{t("cfeedTitle")}</p>

      {comments.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("cfeedEmpty")}</p>
      ) : (
        <ul className="space-y-3">
          {comments.map((c) =>
            c.removed ? (
              <li key={c.id} className="text-xs italic text-muted-foreground">
                {tf("cfeedRemoved", { who: c.removed.by || "—", date: c.removed.at })}
              </li>
            ) : (
              <li key={c.id} className="space-y-1">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="min-w-0 truncate text-xs text-muted-foreground">
                    <span className="font-medium text-foreground">{c.authorName || "—"}</span> · {c.at}
                  </p>
                  {canEdit && c.mayCancel && (
                    <button
                      type="button"
                      onClick={() => void cancel(c.id)}
                      disabled={pending}
                      className="min-h-11 shrink-0 px-1 text-xs text-muted-foreground underline disabled:opacity-50"
                    >
                      {t("cfeedCancel")}
                    </button>
                  )}
                </div>
                {c.body && <p className="whitespace-pre-wrap break-words text-sm">{c.body}</p>}
                {c.files.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {c.files.map((f, i) =>
                      !f.url ? (
                        <span key={f.path} className="text-sm text-muted-foreground">
                          {t("cfeedFileUnavailable")}
                        </span>
                      ) : f.pdf ? (
                        <a key={f.path} href={f.url} target="_blank" rel="noreferrer" className="text-sm underline">
                          <AppIcon name="file" className="inline size-4 -translate-y-px" /> PDF {i + 1}
                        </a>
                      ) : (
                        <a key={f.path} href={f.url} target="_blank" rel="noreferrer">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={f.url} alt={`${t("cfeedFile")} ${i + 1}`} className="max-h-40 rounded-xl" />
                        </a>
                      ),
                    )}
                  </div>
                )}
              </li>
            ),
          )}
        </ul>
      )}

      {canEdit && (
        <div className="space-y-2 border-t border-border pt-3">
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={2}
            maxLength={4000}
            placeholder={t("cfeedPlaceholder")}
            aria-label={t("cfeedPlaceholder")}
            className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <FileField
              key={fileKey}
              multiple
              accept="image/*,application/pdf"
              onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
              className="min-w-0 flex-1"
            />
            <button
              type="button"
              onClick={send}
              disabled={pending || (!body.trim() && !files.length)}
              className="min-h-11 shrink-0 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-50"
            >
              {t("cfeedSend")}
            </button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
      {dialog}
    </section>
  );
}
