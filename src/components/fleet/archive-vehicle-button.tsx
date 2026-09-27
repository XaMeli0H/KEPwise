"use client";

// «Вывести из парка»: архивация авто необратима одним тапом (водитель снимается,
// авто уходит из списка), поэтому спрашиваем подтверждение — как и при удалении
// сотрудника. pending защищает от двойного сабмита.

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { archiveVehicle } from "@/lib/actions/fleet";
import { useI18n } from "@/lib/i18n/context";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";

export function ArchiveVehicleButton({
  vehicleId,
  driverName = null,
}: {
  vehicleId: string;
  /** Закреплённый водитель: подтверждение называет цену — он снимается (F-U2, 27.09). */
  driverName?: string | null;
}) {
  const { t, tf } = useI18n();
  const router = useRouter();
  const [pending, start] = useTransition();
  const { confirm, dialog } = useConfirm();

  return (
    <>
      <Button
        type="button"
        variant="danger"
        className="w-full"
        loading={pending}
        disabled={pending}
        onClick={async () => {
          // Цену называем до нажатия (F-U2): водитель снимается, и возврат машины в
          // парк его не вернёт — закрепить снова можно только в карточке сотрудника.
          const question = driverName
            ? tf("archiveVehicleConfirmDriver", { name: driverName })
            : t("archiveVehicleConfirm");
          if (!(await confirm(question))) return;
          start(async () => {
            await archiveVehicle(vehicleId);
            router.refresh();
          });
        }}
      >
        {t("archive")}
      </Button>
      {dialog}
    </>
  );
}
