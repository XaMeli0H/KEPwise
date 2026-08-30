"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { AppIcon } from "@/components/ui/app-icon";
import { Input, Label, Select } from "@/components/ui/input";
import { useI18n } from "@/lib/i18n/context";
import { reportBreakdown } from "@/lib/actions/fleet";
import type { FreeVehicle } from "@/lib/fleet/replacement";

export function BreakdownDialog({
  vehicleId,
  freeVehicles,
  hasDriver,
  driverId,
}: {
  vehicleId: string;
  freeVehicles: FreeVehicle[];
  hasDriver: boolean;
  /** Нужен, только если hasDriver — чтобы после поломки открыть передачу замены. */
  driverId?: string | null;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [status, setStatus] = useState<"out_of_service" | "in_maintenance">("out_of_service");
  const [reason, setReason] = useState<"breakdown" | "accident" | "scheduled">("breakdown");
  const [replacement, setReplacement] = useState("");
  const [comment, setComment] = useState("");
  const [startNow, setStartNow] = useState(false);

  function submit() {
    startTransition(async () => {
      await reportBreakdown({
        vehicleId,
        targetStatus: status,
        reason,
        comment: comment.trim() || undefined,
        startNow,
      });
      // Пересадка водителя на замену — отдельный обязательный шаг через передачу
      // (осмотр повреждений + подписи), не прямая мутация из этого экрана.
      if (replacement && driverId) {
        router.push(`/fleet/replace?employee=${driverId}&vehicle=${replacement}&reason=${reason}`);
        return;
      }
      setOpen(false);
      setReplacement("");
      setComment("");
    });
  }

  if (!open) {
    return (
      <Button type="button" variant="danger" className="w-full" onClick={() => setOpen(true)}>
        <AppIcon name="warn" className="inline size-4 -translate-y-px" /> {t("breakdownReport")}
      </Button>
    );
  }

  return (
    <div className="space-y-3 rounded-2xl border border-danger/40 bg-card p-4">
      <p className="text-sm font-semibold">{t("breakdownReport")}</p>
      <div>
        <Label htmlFor="bd_reason">{t("reasonLabel")}</Label>
        <Select
          id="bd_reason"
          value={reason}
          onChange={(e) => setReason(e.target.value as typeof reason)}
        >
          <option value="breakdown">{t("reasonBreakdown")}</option>
          <option value="accident">{t("reasonAccident")}</option>
          <option value="scheduled">{t("reasonScheduled")}</option>
        </Select>
      </div>
      <div>
        <Label htmlFor="bd_status">{t("status")}</Label>
        <Select
          id="bd_status"
          value={status}
          onChange={(e) => setStatus(e.target.value as typeof status)}
        >
          <option value="out_of_service">{t("vehicleStageBroken")}</option>
          <option value="in_maintenance">{t("vehicleStageInRepair")}</option>
        </Select>
      </div>
      {hasDriver && (
        <div>
          <Label htmlFor="bd_replacement">{t("breakdownReplacement")}</Label>
          <Select
            id="bd_replacement"
            value={replacement}
            onChange={(e) => setReplacement(e.target.value)}
          >
            <option value="">{t("breakdownNoReplacement")}</option>
            {freeVehicles.map((v) => (
              <option key={v.id} value={v.id}>
                {v.plate_number} · {v.make} {v.model}
              </option>
            ))}
          </Select>
          {freeVehicles.length === 0 && (
            <p className="mt-1 text-xs text-muted-foreground">{t("breakdownNoFree")}</p>
          )}
        </div>
      )}
      <div>
        <Label htmlFor="bd_comment">{t("comment")}</Label>
        <Input id="bd_comment" value={comment} onChange={(e) => setComment(e.target.value)} />
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={startNow} onChange={(e) => setStartNow(e.target.checked)} className="size-4" />
        {t("startRepairNow")}
      </label>
      <div className="flex gap-2">
        <Button type="button" variant="secondary" className="flex-1" onClick={() => setOpen(false)}>
          {t("cancel")}
        </Button>
        <Button type="button" variant="danger" className="flex-1" loading={pending} onClick={submit}>
          {t("confirm")}
        </Button>
      </div>
    </div>
  );
}
