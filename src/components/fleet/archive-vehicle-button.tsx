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

export function ArchiveVehicleButton({ vehicleId }: { vehicleId: string }) {
  const { t } = useI18n();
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
          if (!(await confirm(t("archiveVehicleConfirm")))) return;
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
