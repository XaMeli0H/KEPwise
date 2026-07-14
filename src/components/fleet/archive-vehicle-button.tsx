"use client";

// «Вывести из парка»: архивация авто необратима одним тапом (водитель снимается,
// авто уходит из списка), поэтому спрашиваем подтверждение — как и при удалении
// сотрудника. pending защищает от двойного сабмита.

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { archiveVehicle } from "@/lib/actions/fleet";
import { useI18n } from "@/lib/i18n/context";
import { Button } from "@/components/ui/button";

export function ArchiveVehicleButton({ vehicleId }: { vehicleId: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, start] = useTransition();

  return (
    <Button
      type="button"
      variant="danger"
      className="w-full"
      loading={pending}
      disabled={pending}
      onClick={() => {
        if (!confirm(t("archiveVehicleConfirm"))) return;
        start(async () => {
          await archiveVehicle(vehicleId);
          router.refresh();
        });
      }}
    >
      {t("archive")}
    </Button>
  );
}
