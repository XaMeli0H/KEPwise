// «Записать проверку» UVV/TÜV для единицы оборудования (append-only журнал).
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { addEquipmentCheck, setEquipmentStatus } from "@/lib/actions/workshop";
import { Spinner } from "@/components/ui/spinner";
import type { WorkshopCheckResult } from "@/types/database";
import { DateField } from "@/components/ui/date-field";

/** `orgToday` — «сегодня» в поясе организации (считает сервер): по нему же сервер отвергает будущие даты. */
export function EquipmentCheckForm({ equipmentId, orgToday }: { equipmentId: string; orgToday: string }) {
  const { t, tf, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const [checkedOn, setCheckedOn] = useState(orgToday);
  const [result, setResult] = useState<WorkshopCheckResult>("passed");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!checkedOn) return;
    if (checkedOn > orgToday) {
      setError(tf("wsDateFuture", { date: orgToday }));
      return;
    }
    setError(null);
    start(async () => {
      // Гард и проверка ввода на сервере бросают ActionError — без catch это общий экран ошибки.
      try {
        const r = await addEquipmentCheck({ equipmentId, checkedOn, result, note });
        if (!r.ok) {
          setError(tError(r.error));
          return;
        }
        setNote("");
        router.refresh();
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  const field = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";

  return (
    <form onSubmit={submit} className="space-y-2">
      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1 text-xs text-muted-foreground">
          {t("repairDate")}
          <DateField
            value={checkedOn}
            max={orgToday}
            onChange={(e) => setCheckedOn(e.target.value)}
            className={field}
            required
          />
        </label>
        <label className="space-y-1 text-xs text-muted-foreground">
          {t("wsCheckResult")}
          <select value={result} onChange={(e) => setResult(e.target.value as WorkshopCheckResult)} className={field}>
            <option value="passed">{t("wsCheckPassed")}</option>
            <option value="issues">{t("wsCheckIssues")}</option>
          </select>
        </label>
      </div>
      <label className="block space-y-1 text-xs text-muted-foreground">
        {t("note")}
        <input value={note} onChange={(e) => setNote(e.target.value)} className={field} />
      </label>
      {error && <p className="text-sm text-danger">{error}</p>}
      <button
        type="submit"
        disabled={pending}
        aria-busy={pending || undefined}
        className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-accent px-3 text-sm font-medium text-accent-foreground transition-transform duration-100 active:scale-[0.98] disabled:opacity-50"
      >
        {pending && <Spinner />}
        {t("wsRecordCheck")}
      </button>
    </form>
  );
}

export function RetireEquipmentButton({
  equipmentId,
  retired,
}: {
  equipmentId: string;
  retired: boolean;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();

  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => {
        if (!retired && !window.confirm(t("wsRetireConfirm"))) return;
        start(async () => {
          try {
            const r = await setEquipmentStatus(equipmentId, retired ? "active" : "retired");
            if (r.ok) router.refresh();
            // Отказ — словами, а не тишиной (L, 27.09).
            else window.alert(tError(r.error));
          } catch (err) {
            window.alert(tError(errorCode(err)));
          }
        });
      }}
      className="min-h-9 w-full rounded-xl border border-border px-3 text-sm text-muted-foreground disabled:opacity-50"
    >
      {retired ? t("restoreEmployee") : t("wsRetire")}
    </button>
  );
}
