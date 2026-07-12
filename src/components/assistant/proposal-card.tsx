"use client";
// Карточка «вот что запишу»: единственный путь записи ассистента.
// Клик «Записать» вызывает существующий server action — гарды прав,
// авторство и revalidate работают как при ручном вводе.
import { useState, useTransition } from "react";
import { AppIcon } from "@/components/ui/app-icon";
import { useI18n } from "@/lib/i18n/context";
import { addInspection } from "@/lib/actions/inspection";
import { addFuelEntry } from "@/lib/actions/fuel";
import { recordOdometer, createVehicle } from "@/lib/actions/fleet";
import { createVehicleTask } from "@/lib/actions/vehicle-tasks";
import { addRepair } from "@/lib/actions/maintenance";
import { addComplaint } from "@/lib/actions/complaints";
import { addLeave } from "@/lib/actions/scheduling";
import type { AssistantProposal } from "@/lib/assistant/chat-types";

// Payload собран и проверен сервером в execute.ts под сигнатуру каждого action.
/* eslint-disable @typescript-eslint/no-explicit-any */
const ACTIONS: Record<AssistantProposal["action"], (p: any) => Promise<unknown>> = {
  add_inspection: (p) => addInspection(p),
  add_fuel_entry: (p) => addFuelEntry(p),
  record_odometer: (p) => recordOdometer(p.vehicleId, p.odometer, p.comment ?? ""),
  create_vehicle_task: (p) => createVehicleTask(p),
  add_repair: (p) => addRepair(p),
  add_complaint: (p) => addComplaint(p),
  add_leave: (p) => addLeave(p),
  // createVehicle возвращает {ok,error} вместо throw — приводим к общему контракту.
  add_vehicle: async (p) => {
    const r = await createVehicle(p);
    if (!r.ok) throw new Error(r.error ?? "failed");
  },
};
/* eslint-enable @typescript-eslint/no-explicit-any */

export type ProposalOutcome = "saved" | "cancelled" | "failed";

export function ProposalCard({
  proposal,
  onDone,
}: {
  proposal: AssistantProposal;
  /** Исход уходит в разговор — ассистент видит, что случилось. */
  onDone: (outcome: ProposalOutcome) => void;
}) {
  const { t } = useI18n();
  const [pending, start] = useTransition();
  const [state, setState] = useState<"idle" | ProposalOutcome>("idle");

  function save() {
    start(async () => {
      try {
        await ACTIONS[proposal.action](proposal.payload);
        setState("saved");
        onDone("saved");
      } catch {
        setState("failed");
        onDone("failed");
      }
    });
  }

  return (
    <div className="rounded-xl border border-accent/40 bg-card p-3 text-sm shadow-sm">
      <p className="mb-2 font-semibold"><AppIcon name="pencil" className="inline size-4 -translate-y-px" /> {t(`assistAction_${proposal.action}`)}</p>
      <dl className="mb-3 space-y-1">
        {proposal.fields.map((f) => (
          <div key={f.label} className="flex justify-between gap-3 text-xs">
            <dt className="shrink-0 text-muted-foreground">{f.label}</dt>
            <dd className="text-right font-medium">{f.value}</dd>
          </div>
        ))}
      </dl>
      {state === "idle" ? (
        <div className="flex gap-2">
          <button
            type="button"
            disabled={pending}
            onClick={save}
            className="min-h-10 flex-1 rounded-full bg-accent text-sm font-medium text-accent-foreground disabled:opacity-50"
          >
            {pending ? "…" : t("assistSave")}
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => {
              setState("cancelled");
              onDone("cancelled");
            }}
            className="min-h-10 flex-1 rounded-full bg-muted text-sm font-medium text-muted-foreground"
          >
            {t("cancel")}
          </button>
        </div>
      ) : (
        <p
          className={`text-xs font-medium ${
            state === "saved"
              ? "text-success"
              : state === "failed"
                ? "text-danger"
                : "text-muted-foreground"
          }`}
        >
          {state === "saved"
            ? `✓ ${t("assistSaved")}`
            : state === "failed"
              ? t("error")
              : t("assistCancelled")}
        </p>
      )}
    </div>
  );
}
