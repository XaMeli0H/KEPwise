// «Пропала» / «Нашлась» вручную (спек 6.2): деловая дата и заметка — где
// искали, где нашли. Пропавшая остаётся в реестре со статусом «Пропала»;
// списать её — отдельное решение человека.
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { localToday } from "@/lib/i18n/local-date";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { setMissing } from "@/lib/actions/inventory";
import { SheetSubmit, sheetField, sheetLabel } from "@/components/inventory/sheet-parts";
import { DateField } from "@/components/ui/date-field";

export function MissingDialog({
  itemId,
  basePath,
  missing,
}: {
  itemId: string;
  basePath: string;
  /** true — отметить «Пропала»; false — «Нашлась». */
  missing: boolean;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const [day, setDay] = useState(localToday);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    start(async () => {
      try {
        await setMissing(itemId, missing, note.trim() || null, day || null);
        router.replace(basePath, { scroll: false });
        router.refresh();
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <p className="text-sm text-muted-foreground">{t(missing ? "invMissingHint" : "invFoundHint")}</p>
      <label className={sheetLabel}>
        {t("invOccurredOn")}
        <DateField value={day} max={localToday()} onChange={(e) => setDay(e.target.value)} className={sheetField} />
      </label>
      <label className={sheetLabel}>
        {t("note")}
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} className={sheetField} />
      </label>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <SheetSubmit
        pending={pending}
        label={t(missing ? "invActMarkMissing" : "invActMarkFound")}
        tone={missing ? "danger" : "accent"}
      />
    </form>
  );
}
