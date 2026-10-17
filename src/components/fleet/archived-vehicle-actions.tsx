"use client";

// Действия над машиной в архиве: вернуть в парк / удалить навсегда.
// Удаление — только для админа, с двойным предупреждением о необратимости.

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useLeave } from "@/components/layout/use-leave";
import { restoreVehicle, deleteVehiclePermanently } from "@/lib/actions/fleet";
import { useI18n } from "@/lib/i18n/context";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";

export function ArchivedVehicleActions({
  vehicleId,
  plate,
  canDelete,
  canRestore,
  afterDeleteHref,
  returnsWithoutDriver = false,
}: {
  vehicleId: string;
  plate: string;
  /** Только админ организации может удалять безвозвратно. */
  canDelete: boolean;
  /** Запись в автопарк при полной подписке: иначе возврат только отказал бы. */
  canRestore: boolean;
  /** Куда уйти после удаления: с карточки самой машины — в список (иначе 404). */
  afterDeleteHref?: string;
  /** Водителя у машины уже нет: возврат вернёт её без него (F-U2, 27.09). */
  returnsWithoutDriver?: boolean;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const leave = useLeave();
  const [pending, start] = useTransition();
  const { confirm, dialog } = useConfirm();
  const [error, setError] = useState<string | null>(null);

  if (!canRestore && !canDelete) return null;

  return (
    <div className="flex shrink-0 flex-col items-end gap-1">
    <div className="flex items-center gap-2">
      {canRestore && (
        <Button
          type="button"
          variant="secondary"
          disabled={pending}
          onClick={() =>
            start(async () => {
              setError(null);
              // Отказ показываем словами (M4): раньше необработанный throw ронял экран.
              const r = await restoreVehicle(vehicleId);
              if (!r.ok) setError(tError(r.error));
              else router.refresh();
            })
          }
        >
          {t("restoreToFleet")}
        </Button>
      )}
      {canDelete && (
        <button
          type="button"
          disabled={pending}
          onClick={async () => {
            if (!(await confirm(t("deleteVehicleForeverConfirm").replace("{plate}", plate)))) return;
            start(async () => {
              const r = await deleteVehiclePermanently(vehicleId);
              // Сервер отдаёт причину («у машины подписанные акты — архивируй»);
              // голое «Ошибка» заставляло жать кнопку снова.
              if (!r.ok) setError(tError(r.error));
              // Карточки больше нет — шаг назад к списку, откуда её открыли (17.10).
              else if (afterDeleteHref) leave.back(afterDeleteHref, { refresh: true });
              else router.refresh();
            });
          }}
          className="min-h-9 rounded-lg px-2 text-xs text-danger hover:underline disabled:opacity-50"
        >
          {t("deleteVehicleForever")}
        </button>
      )}
    </div>
      {canRestore && returnsWithoutDriver && (
        <p className="max-w-64 text-right text-xs text-muted-foreground">{t("restoreVehicleNoDriverHint")}</p>
      )}
      {error && (
        <p role="alert" className="max-w-56 text-right text-xs text-danger">
          {error}
        </p>
      )}
      {dialog}
    </div>
  );
}
