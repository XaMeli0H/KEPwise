"use client";

// «Учёт не ведётся» (§ 6.1 спека): Geschäftsführer, Büro — человек уходит из таблицы
// месяца в фильтр «учёт не ведётся» с причиной. Вернуть — одной кнопкой.
import { useState } from "react";
import { setTracking } from "@/lib/actions/worktime";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import type { AskOptions } from "./use-worktime-write";

export function TrackingToggle({
  employeeId,
  tracking,
  reason,
  canEdit,
  ask,
  refresh,
}: {
  employeeId: string;
  tracking: boolean;
  reason: string | null;
  canEdit: boolean;
  ask: (o: AskOptions) => Promise<string | null>;
  refresh: () => void;
}) {
  const { t, tf, tError } = useI18n();
  const [busy, setBusy] = useState(false);
  // Сообщение — рядом с блоком: плашка вверху страницы отсюда не видна.
  const [msg, setMsg] = useState<{ tone: "ok" | "warn" | "bad"; text: string } | null>(null);
  const notify = (tone: "ok" | "warn" | "bad", text: string) => {
    setMsg({ tone, text });
  };

  const change = async (next: boolean) => {
    let why = "";
    if (!next) {
      const r = await ask({ title: t("wtTrackingOffTitle"), hint: t("wtTrackingOffHint"), required: true });
      if (r === null) return;
      why = r;
    }
    setBusy(true);
    try {
      await setTracking(employeeId, next, why);
      notify("ok", t(next ? "wtTrackingOnDone" : "wtTrackingOffDone"));
      refresh();
    } catch (e) {
      notify("bad", tError(errorCode(e) ?? "error"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      <h2 className="text-base font-semibold">{t("wtTrackingTitle")}</h2>
      <p className="mt-1 text-sm">
        {tracking
          ? t("wtTrackingOnState")
          : tf("wtTrackingOffWithReason", { reason: reason ?? t("wtTrackingOffNoReason") })}
      </p>
      {msg ? (
        <p role="status" className={`text-xs font-medium ${msg.tone === "bad" ? "text-danger" : msg.tone === "warn" ? "text-warning" : "text-success"}`}>
          {msg.text}
        </p>
      ) : null}
      {canEdit ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => void change(!tracking)}
          className="mt-2 min-h-9 rounded-lg border border-border px-2.5 text-xs font-medium hover:bg-muted disabled:opacity-50"
        >
          {tracking ? t("wtTrackingTurnOff") : t("wtTrackingTurnOn")}
        </button>
      ) : null}
    </section>
  );
}
