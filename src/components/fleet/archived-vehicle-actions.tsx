"use client";

// Действия над машиной в архиве: вернуть в парк / удалить навсегда.
// Удаление — только для админа, с двойным предупреждением о необратимости.

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { restoreVehicle, deleteVehiclePermanently } from "@/lib/actions/fleet";
import { useI18n } from "@/lib/i18n/context";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";

export function ArchivedVehicleActions({
  vehicleId,
  plate,
  canDelete,
}: {
  vehicleId: string;
  plate: string;
  /** Только админ организации может удалять безвозвратно. */
  canDelete: boolean;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useTransition();
  const { confirm, dialog } = useConfirm();

  return (
    <div className="flex shrink-0 items-center gap-2">
      <Button
        type="button"
        variant="secondary"
        disabled={pending}
        onClick={() =>
          start(async () => {
            await restoreVehicle(vehicleId);
            router.refresh();
          })
        }
      >
        {t("restoreToFleet")}
      </Button>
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
              if (!r.ok) alert(tError(r.error));
              else router.refresh();
            });
          }}
          className="min-h-9 rounded-lg px-2 text-xs text-danger hover:underline disabled:opacity-50"
        >
          {t("deleteVehicleForever")}
        </button>
      )}
      {dialog}
    </div>
  );
}
