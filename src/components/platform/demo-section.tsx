"use client";
// Кабинет платформы: публичное демо (212). Показывает, собрано ли демо и когда
// последний раз, и даёт пересобрать его сейчас — тем же запуском, что ночной крон.
import { useState, useTransition } from "react";
import { AppIcon } from "@/components/ui/app-icon";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { useI18n } from "@/lib/i18n/context";
import { formatDateTime } from "@/lib/i18n/datetime";
import { rebuildDemoNow } from "@/lib/actions/demo-platform";

export function DemoSection({ ready, resetAt, timezone }: { ready: boolean; resetAt: string | null; timezone: string | null }) {
  const { t, tf, tError, locale } = useI18n();
  const { confirm, dialog } = useConfirm();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  const rebuild = async () => {
    if (!(await confirm(t("platformDemoConfirm")))) return;
    setMsg(null);
    start(async () => {
      try {
        const r = await rebuildDemoNow();
        if (r.ok) setMsg({ tone: "ok", text: tf("platformDemoDone", { s: Math.round((r.durationMs ?? 0) / 1000) }) });
        else setMsg({ tone: "err", text: tError(r.error) });
      } catch {
        setMsg({ tone: "err", text: tError("error") });
      }
    });
  };

  return (
    <details className="rounded-2xl bg-card p-4 shadow-sm">
      <summary className="cursor-pointer text-sm font-medium">
        <AppIcon name="eye" className="inline size-4 -translate-y-px" /> {t("platformDemoTitle")}
      </summary>
      <div className="mt-3 space-y-3">
        <p className="text-xs leading-snug text-muted-foreground">
          {ready && resetAt
            ? tf("platformDemoLastReset", { at: formatDateTime(resetAt, timezone ?? "Europe/Berlin", locale) })
            : t("platformDemoNotBuilt")}
        </p>
        <button
          type="button"
          disabled={pending}
          onClick={rebuild}
          className="min-h-11 rounded-lg border border-border px-4 text-sm disabled:opacity-50"
        >
          {pending ? t("platformDemoRunning") : t("platformDemoRebuild")}
        </button>
        {msg && (
          <p role={msg.tone === "err" ? "alert" : "status"} className={`text-xs ${msg.tone === "ok" ? "text-success" : "text-danger"}`}>
            {msg.text}
          </p>
        )}
        {dialog}
      </div>
    </details>
  );
}
