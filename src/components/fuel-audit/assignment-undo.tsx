"use client";

// Строка «Машина указана: KW BL 400 · заправок: 4 · Отменить» (решение прогулки 4, спек
// 2026-10-06). Обратный путь у «Указать машину» обязателен: выбрали не ту машину — это
// чинится одним нажатием, а не обходом четырёх карточек заправок.
//
// Признаки пачки (автор, момент, заметка, машина) приходят с сервера как есть и уходят в
// отмену как есть — по ним сервер находит строки сам, id строк отсюда не отправляются.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { undoFindingAssignment } from "@/lib/actions/fuel-audit";
import { Button } from "@/components/ui/button";

export function AssignmentUndo({
  findingId,
  batch,
  canEdit,
}: {
  findingId: string;
  batch: { by: string; at: string; note: string; vehicleId: string; plate: string; count: number };
  /** Без права записи строка остаётся, а кнопки нет: отмена, которая откажет, — пустое обещание. */
  canEdit: boolean;
}) {
  const { t, tf, tError } = useI18n();
  const router = useRouter();
  const [pending, run] = useGuardedSubmit();
  const [error, setError] = useState<string | null>(null);

  const undo = () =>
    run(async () => {
      setError(null);
      try {
        const r = await undoFindingAssignment(findingId, {
          by: batch.by,
          at: batch.at,
          note: batch.note,
          vehicleId: batch.vehicleId,
        });
        if (!r.ok) {
          setError(tError(r.error));
          // Отказ часто значит, что экран устарел (отменили в другой вкладке, месяц закрыли).
          router.refresh();
          return;
        }
        router.refresh();
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });

  return (
    <div className="mt-2 rounded-xl bg-muted/60 px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="tabular-nums">
          {tf("auditAssignedLine", { plate: batch.plate || "—", n: batch.count })}
        </span>
        {canEdit && (
          <Button
            type="button"
            variant="ghost"
            onClick={undo}
            loading={pending}
            disabled={pending}
            className="min-h-8 px-2.5 py-1 text-xs"
          >
            {t("auditAssignUndo")}
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="mt-1 text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
