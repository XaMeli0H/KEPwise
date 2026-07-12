"use client";

import { useRef, useState, useTransition } from "react";
import { AppIcon } from "@/components/ui/app-icon";
import { setSupportAccess } from "@/lib/actions/organization";
import { submitFeedback } from "@/lib/actions/feedback";
import { useI18n } from "@/lib/i18n/context";

type Kind = "problem" | "idea";

/**
 * Единый блок «Поддержка»: две опции — решить проблему / предложить идею. Каждая
 * раскрывает форму (текст + фото); «проблема» добавляет чекбокс согласия на доступ провайдера.
 */
export function SupportSection({
  supportEnabled,
  isAdmin = false,
}: {
  supportEnabled: boolean;
  isAdmin?: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState<Kind | null>(null);
  const [sent, setSent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [disablePending, startDisable] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);

  async function onSubmit(formData: FormData) {
    setSubmitting(true);
    const res = await submitFeedback(formData);
    setSubmitting(false);
    if (res.ok) {
      formRef.current?.reset();
      setOpen(null);
      setSent(true);
    }
  }

  if (open) {
    return (
      <form ref={formRef} action={onSubmit} className="space-y-3 rounded-xl border border-border bg-card p-3">
        <input type="hidden" name="kind" value={open} />
        <p className="text-sm font-medium">
          {open === "problem" ? (
            <><AppIcon name="wrench" className="inline size-4 -translate-y-px" /> {t("reportProblem")}</>
          ) : (
            <><AppIcon name="bulb" className="inline size-4 -translate-y-px" /> {t("suggestIdea")}</>
          )}
        </p>
        <textarea
          name="message"
          required
          rows={4}
          placeholder={t("describeDetailed")}
          className="w-full rounded-xl border border-border bg-background p-2 text-sm"
        />
        <input
          type="file"
          name="photos"
          multiple
          accept="image/*"
          className="block w-full text-sm text-muted-foreground file:mr-2 file:rounded-lg file:border-0 file:bg-muted file:px-3 file:py-1.5 file:text-sm"
        />
        {open === "problem" && isAdmin && (
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="consent" className="mt-0.5 h-4 w-4" />
            <span>{t("supportConsentLabel")}</span>
          </label>
        )}
        <div className="flex gap-2">
          <button
            type="submit"
            disabled={submitting}
            className="rounded-full bg-accent px-3 py-2 text-sm font-medium text-accent-foreground disabled:opacity-50"
          >
            {t("send")}
          </button>
          <button
            type="button"
            onClick={() => setOpen(null)}
            disabled={submitting}
            className="rounded-xl border border-border px-3 py-2 text-sm disabled:opacity-50"
          >
            {t("cancel")}
          </button>
        </div>
      </form>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => { setSent(false); setOpen("problem"); }}
          className="rounded-full bg-accent px-3 py-2.5 text-sm font-medium text-accent-foreground"
        >
          <AppIcon name="wrench" className="inline size-4 -translate-y-px" /> {t("reportProblem")}
        </button>
        <button
          type="button"
          onClick={() => { setSent(false); setOpen("idea"); }}
          className="rounded-xl border border-border px-3 py-2.5 text-sm font-medium"
        >
          <AppIcon name="bulb" className="inline size-4 -translate-y-px" /> {t("suggestIdea")}
        </button>
      </div>
      {sent && <p className="text-sm text-success">✓ {t("feedbackSent")}</p>}
      {isAdmin && supportEnabled && (
        <p className="text-xs text-muted-foreground">
          ✓ {t("supportEnabled")} ·{" "}
          <button
            type="button"
            disabled={disablePending}
            onClick={() => startDisable(async () => { await setSupportAccess(false); })}
            className="underline disabled:opacity-50"
          >
            {t("supportDisable")}
          </button>
        </p>
      )}
    </div>
  );
}
