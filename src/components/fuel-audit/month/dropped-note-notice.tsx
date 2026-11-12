"use client";

// «Примечание не сохранено»: коллега закрыл месяц (или собрал итог) раньше. Стоит ПОД блоком
// «Итог месяца» — текст плашки отсылает к итогу «выше» — и показывает набранное, чтобы человек
// мог его скопировать: вписать примечание в уже закрытый месяц можно, только открыв его снова.
// Откуда берётся и почему не в форме — `dropped-note-store.ts`.
import { useSyncExternalStore } from "react";
import { useI18n } from "@/lib/i18n/context";
import { Button } from "@/components/ui/button";
import { droppedNoteSnapshot, forgetDroppedNote, subscribeDroppedNote } from "./dropped-note-store";

export function DroppedNoteNotice({ month }: { month: string }) {
  const { t } = useI18n();
  const note = useSyncExternalStore(subscribeDroppedNote, droppedNoteSnapshot, () => null);
  if (!note || note.month !== month) return null;

  return (
    <section role="status" className="space-y-2 rounded-2xl bg-warning/15 p-4">
      <p className="text-sm leading-snug">{t(note.mode === "close" ? "fuelSumNoteDropped" : "fuelSumNoteDroppedCollect")}</p>
      <p className="text-xs leading-snug text-muted-foreground">{t("fuelSumNoteDroppedYours")}</p>
      <p className="whitespace-pre-wrap break-words rounded-xl border border-border bg-background px-3 py-2 text-sm leading-snug">{note.text}</p>
      <Button type="button" variant="secondary" onClick={forgetDroppedNote} className="px-4 text-sm">
        {t("gotIt")}
      </Button>
    </section>
  );
}
