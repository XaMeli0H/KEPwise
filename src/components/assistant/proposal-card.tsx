"use client";
// Карточка «вот что запишу»: единственный путь записи ассистента.
// Клик «Записать» вызывает существующий server action — гарды прав,
// авторство и revalidate работают как при ручном вводе.
import { useState, useTransition } from "react";
import { errorCode } from "@/lib/i18n/action-errors";
import { AppIcon } from "@/components/ui/app-icon";
import { useI18n } from "@/lib/i18n/context";
import { addInspection } from "@/lib/actions/inspection";
import { addFuelEntry } from "@/lib/actions/fuel";
import {
  recordOdometer,
  createVehicle,
  reportBreakdown,
} from "@/lib/actions/fleet";
import {
  createVehicleTask,
  completeVehicleTask,
  reopenVehicleTask,
} from "@/lib/actions/vehicle-tasks";
import { addRepair, startRepairWork, completeRepair } from "@/lib/actions/maintenance";
import { addComplaint, updateComplaint } from "@/lib/actions/complaints";
import { addLeave, setLeaveStatus, createTour, assignVehicleTour } from "@/lib/actions/scheduling";
import { createEmployee } from "@/lib/actions/employees";
import { addSickLeave, endSickLeave, addEmployeeDocument } from "@/lib/actions/personnel";
import { addVehicleDocument } from "@/lib/actions/vehicle-documents";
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
  report_breakdown: (p) => reportBreakdown(p),
  start_repair: (p) => startRepairWork({ id: p.id }),
  complete_repair: (p) => completeRepair({ id: p.id, laborCost: p.laborCost ?? undefined }),
  set_task_status: (p) =>
    p.status === "done" ? completeVehicleTask(p.id, p.vehicleId) : reopenVehicleTask(p.id, p.vehicleId),
  update_complaint_status: (p) => updateComplaint(p),
  add_employee: (p) => createEmployee(p),
  add_sick_leave: (p) => addSickLeave(p),
  end_sick_leave: (p) => endSickLeave(p),
  set_leave_status: (p) => setLeaveStatus(p),
  create_tour: (p) => createTour(p),
  assign_tour: (p) => assignVehicleTour(p),
  add_vehicle_document: (p) => addVehicleDocument(p),
  add_employee_document: (p) => addEmployeeDocument(p),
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
  const { t, tError } = useI18n();
  const [pending, start] = useTransition();
  const [state, setState] = useState<"idle" | ProposalOutcome>("idle");
  const [reason, setReason] = useState<string | null>(null);

  function save() {
    start(async () => {
      try {
        await ACTIONS[proposal.action](proposal.payload);
        setState("saved");
        onDone("saved");
      } catch (e) {
        // Объект ошибки раньше выбрасывался целиком, и переведённое объяснение
        // (например, про ст. 9 DSGVO у провайдера) превращалось в «Ошибка».
        setReason(tError(errorCode(e)));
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
              ? (reason ?? t("error"))
              : t("assistCancelled")}
        </p>
      )}
    </div>
  );
}
