"use client";

// Кнопки статуса жалобы (спек «Статусы и действия»): «Ответ дан в GLS», «Закрыть» с итогом,
// «Вернуть в работу» с новым сроком. Набор кнопок — из allowedActions(status); комментарий
// и файл необязательны и ложатся в ленту. Рисуется только при canEditModule("claims").
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { closeComplaint, discardComplaintUploads, markAnswered, reopenComplaint } from "@/lib/actions/complaints";
import { allowedActions, type ComplaintAction } from "@/lib/complaints/status";
import { uploadComplaintFiles } from "@/lib/complaints/photo";
import { DateField } from "@/components/ui/date-field";
import { FileField } from "@/components/ui/file-field";
import type { ComplaintStatus } from "@/types/database";

export function CloseActions({ id, orgId, status }: { id: string; orgId: string; status: ComplaintStatus }) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, run] = useGuardedSubmit();
  const [open, setOpen] = useState<ComplaintAction | null>(null);
  const [note, setNote] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [resolution, setResolution] = useState<"signature" | "lost" | "">("");
  const [dueOn, setDueOn] = useState("");
  const [fromDoc, setFromDoc] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // FileField помнит выбранные имена сам — после успеха пересоздаём его ключом.
  const [fileKey, setFileKey] = useState(0);

  const actions = allowedActions(status);
  const field = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";
  const label = "space-y-1 text-xs text-muted-foreground";
  const LABEL: Record<ComplaintAction, string> = {
    answered: "cactAnswered",
    close: "cactClose",
    reopen: "cformReopen",
  };

  const toggle = (a: ComplaintAction) => {
    setError(null);
    setOpen((cur) => (cur === a ? null : a));
  };

  const submit = () => {
    if (!open) return;
    if (open === "close" && !resolution) return;
    setError(null);
    run(async () => {
      const paths: string[] = [];
      try {
        if (open === "reopen") {
          await reopenComplaint(id, dueOn ? (fromDoc ? { documentDueAt: dueOn } : { dueOn }) : {});
        } else {
          if (files.length) await uploadComplaintFiles(orgId, files, paths);
          if (open === "answered") await markAnswered(id, note, paths);
          else await closeComplaint(id, resolution as "signature" | "lost", note, paths);
        }
        setOpen(null);
        setNote("");
        setFiles([]);
        setFileKey((k) => k + 1);
        setResolution("");
        setDueOn("");
        setFromDoc(false);
        router.refresh();
      } catch (e) {
        setError(tError(errorCode(e)));
        // Действие отказано — загруженные файлы никуда не попали; убираем их (без шума).
        if (paths.length) void discardComplaintUploads(paths).catch(() => {});
      }
    });
  };

  return (
    <section className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
      <div className="flex flex-wrap gap-2">
        {actions.map((a) => (
          <button
            key={a}
            type="button"
            onClick={() => toggle(a)}
            aria-expanded={open === a}
            className={`min-h-11 flex-1 rounded-full px-4 text-sm font-medium ${
              open === a ? "bg-accent text-accent-foreground" : "border border-border bg-card"
            }`}
          >
            {t(LABEL[a])}
          </button>
        ))}
      </div>

      {open && (
        <div className="space-y-3">
          {open === "answered" && <p className="text-xs text-muted-foreground">{t("cactAnsweredHint")}</p>}

          {open === "close" && (
            <fieldset className="space-y-2">
              <legend className="mb-1 text-xs text-muted-foreground">{t("cactOutcome")}</legend>
              {(["signature", "lost"] as const).map((r) => (
                <label key={r} className="flex min-h-11 items-center gap-2 rounded-xl border border-border px-3 text-sm">
                  <input
                    type="radio"
                    name={`res-${id}`}
                    checked={resolution === r}
                    onChange={() => setResolution(r)}
                  />
                  {t(`cres_${r}`)}
                </label>
              ))}
            </fieldset>
          )}

          {open === "reopen" ? (
            <>
              <label className={label}>
                {t("cformReopenDue")}
                <DateField value={dueOn} onChange={(e) => setDueOn(e.target.value)} className={field} />
              </label>
              {dueOn && (
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={fromDoc} onChange={(e) => setFromDoc(e.target.checked)} />
                  {t("cactReopenDocDue")}
                </label>
              )}
            </>
          ) : (
            <>
              <label className={label}>
                {t("cactNote")}
                <textarea
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  rows={2}
                  maxLength={4000}
                  className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm"
                />
              </label>
              <FileField
                key={fileKey}
                multiple
                accept="image/*,application/pdf"
                onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
              />
            </>
          )}

          <button
            type="button"
            onClick={submit}
            disabled={pending || (open === "close" && !resolution)}
            className="min-h-11 w-full rounded-full bg-accent px-3 text-sm font-medium text-accent-foreground disabled:opacity-50"
          >
            {t(LABEL[open])}
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
    </section>
  );
}
