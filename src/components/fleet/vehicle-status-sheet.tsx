"use client";

// Смена статуса машины из меню «⋯» (решение владельца 14.09.2026). Адрес
// `?status=1`, панель снизу через портал — как «Переместить в…». Только
// статус: поломка и ремонт идут через «Машина сломалась» и мастерскую,
// потому что там же создаётся запись о ремонте.
import { useBackdropDismiss } from "@/lib/hooks/use-backdrop-dismiss";
import { useEffect, useState, useSyncExternalStore, useTransition } from "react";
import { useLeave } from "@/components/layout/use-leave";
import { createPortal } from "react-dom";
import { setVehicleStatus } from "@/lib/actions/fleet";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { VEHICLE_STATUSES, type VehicleStatus } from "@/types/database";

const STATUS_KEY: Record<VehicleStatus, string> = {
  active: "active",
  at_base: "atBase",
  in_maintenance: "inMaintenance",
  out_of_service: "outOfService",
  reserved: "reserved",
};

const subscribeNoop = () => () => {};

export function VehicleStatusSheet({
  vehicleId,
  current,
  basePath,
  statusHeld = false,
  statusUnknown = false,
}: {
  vehicleId: string;
  current: VehicleStatus;
  /** Куда вернуться после закрытия — карточка без `?status=1`. */
  basePath: string;
  /** Открытый ремонт держит статус (триггер 248): выбор и «Сохранить» выключены, причина названа. */
  statusHeld?: boolean;
  /** Ремонты не загрузились: статус считаем удержанным и говорим об этом, а не молча даём менять. */
  statusUnknown?: boolean;
}) {
  const { t, tError } = useI18n();
  const [status, setStatus] = useState<VehicleStatus>(current);
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const leave = useLeave();
  // Шторку открыли переходом из меню «⋯» — закрывает её шаг назад, а не replace: тот клал
  // карточку в историю второй раз, и первое «Назад» с неё стояло на месте (17.10).
  const close = () => leave.back(basePath);
  // Портал в document.body на сервере не отрисовать: без этой защиты страница
  // с открытой панелью в адресе отдаёт React #419 и дорисовывается уже клиентом.
  const mounted = useSyncExternalStore(subscribeNoop, () => true, () => false);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  function submit() {
    setError(null);
    start(async () => {
      try {
        await setVehicleStatus({ vehicleId, status, comment });
        leave.back(basePath, { refresh: true });
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  }

  const backdrop = useBackdropDismiss(close);
  if (!mounted) return null;
  return createPortal(
    <div className="fixed inset-0 h-[100dvh] z-[70] flex items-end justify-center bg-black/60" {...backdrop} role="dialog" aria-modal="true">
      <div
        className="w-full max-w-lg rounded-t-3xl border border-border p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-[0_-12px_40px_rgba(0,0,0,.6)]"
        style={{ background: "var(--card)" }}
      >
        <div className="mx-auto mb-2 h-1 w-9 rounded-full bg-border" />
        <p className="text-base font-semibold">{t("changeStatus")}</p>
        <p className="mt-1 text-xs text-muted-foreground">{t("statusChangeHint")}</p>

        <div className="mt-3">
          <Label htmlFor="vehicle_status">{t("status")}</Label>
          <Select
            id="vehicle_status"
            name="status"
            value={status}
            onChange={(e) => setStatus(e.target.value as VehicleStatus)}
            disabled={statusHeld}
          >
            {VEHICLE_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(STATUS_KEY[s])}
              </option>
            ))}
          </Select>
        </div>
        {statusHeld && <p role="status" className="mt-2 text-sm text-muted-foreground">{t(statusUnknown ? "repairOpenLoadFailed" : "repairStatusHeld")}</p>}
        <div className="mt-3">
          <Label htmlFor="vehicle_status_comment">{t("comment")}</Label>
          <Input
            id="vehicle_status_comment"
            name="comment"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            maxLength={200}
            disabled={statusHeld}
          />
        </div>
        {error && <p className="mt-2 text-sm text-danger">{error}</p>}
        <div className="mt-4 flex gap-2">
          <Button type="button" variant="secondary" className="flex-1" onClick={close} disabled={pending}>
            {t("cancel")}
          </Button>
          <Button type="button" className="flex-1" onClick={submit} loading={pending} disabled={statusHeld}>
            {t("save")}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
