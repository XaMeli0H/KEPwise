"use client";
// Карточка «вот что запишу»: единственный путь записи ассистента.
// Клик «Записать» вызывает существующий server action — гарды прав,
// авторство и revalidate работают как при ручном вводе.
import { useState, useTransition } from "react";
import Link from "next/link";
import { errorCode } from "@/lib/i18n/action-errors";
import { ActionError } from "@/lib/actions/action-error";
import { AppIcon } from "@/components/ui/app-icon";
import { useI18n } from "@/lib/i18n/context";
import { addInspection } from "@/lib/actions/inspection";
import { recordOdometer, createVehicle } from "@/lib/actions/fleet";
import {
  createVehicleTask,
  completeVehicleTask,
  reopenVehicleTask,
} from "@/lib/actions/vehicle-tasks";
import { createRepair, recordDoneWork, setRepairStage } from "@/lib/actions/repairs";
import { addComplaint, closeComplaint, markAnswered, reopenComplaint } from "@/lib/actions/complaints";
import { addWarenschaden } from "@/lib/actions/warenschaden";
import { addLeave, setLeaveStatus, createTour } from "@/lib/actions/scheduling";
import { createEmployee } from "@/lib/actions/employees";
import { addSickLeave, endSickLeave, addEmployeeDocument } from "@/lib/actions/personnel";
import { addVehicleDocument } from "@/lib/actions/vehicle-documents";
import type { AssistantProposal } from "@/lib/assistant/chat-types";
import { legacyPayloadKeys } from "@/lib/org/client-legacy";
import { notRevertedKey } from "@/lib/workshop/labels";

// Payload собран и проверен сервером в execute.ts под сигнатуру каждого action.
/* eslint-disable @typescript-eslint/no-explicit-any */
const ACTIONS: Record<AssistantProposal["action"], (p: any) => Promise<unknown>> = {
  add_inspection: (p) => addInspection(p),
  record_odometer: (p) => recordOdometer(p.vehicleId, p.odometer, p.comment ?? ""),
  create_vehicle_task: (p) => createVehicleTask(p),
  add_repair: (p) => createRepair(p),
  record_done_work: (p) => recordDoneWork(p),
  add_complaint: (p) => addComplaint(legacyPayloadKeys(p)),
  // Бумага Auftraggeber из чата: тот же addWarenschaden, что у формы и «Из файлов» (дополняет ожидаемое).
  add_warenschaden: (p) => addWarenschaden(legacyPayloadKeys(p)),
  add_leave: (p) => addLeave(p),
  // createVehicle возвращает {ok,error} вместо throw — приводим к общему контракту.
  add_vehicle: async (p) => {
    const r = await createVehicle(p);
    if (!r.ok) throw new Error(r.error ?? "failed");
  },
  // Тонкий псевдоним add_repair: один createRepair, без второго шага.
  report_breakdown: (p) => createRepair(p),
  start_repair: (p) => setRepairStage({ id: p.id, stage: "in_progress" }),
  complete_repair: (p) => setRepairStage({ id: p.id, stage: "done", completion: p.completion }),
  set_task_status: (p) =>
    p.status === "done" ? completeVehicleTask(p.id, p.vehicleId) : reopenVehicleTask(p.id, p.vehicleId),
  // Тот же набор действий, что на экране жалобы: ответ дан / закрыть с итогом / вернуть в работу.
  // Каждое действие названо явно: старая карточка из sessionStorage с другим payload
  // не должна молча «вернуть в работу».
  update_complaint_status: async (p) => {
    if (p.action === "answered") return markAnswered(p.id);
    if (p.action === "close") return closeComplaint(p.id, p.resolution);
    if (p.action === "reopen") return reopenComplaint(p.id, {});
    throw new ActionError("invalid_payload");
  },
  add_employee: (p) => createEmployee(p),
  add_sick_leave: (p) => addSickLeave(p),
  end_sick_leave: (p) => endSickLeave(p),
  set_leave_status: (p) => setLeaveStatus(p),
  create_tour: (p) => createTour(p),
  add_vehicle_document: (p) => addVehicleDocument(p),
  add_employee_document: (p) => addEmployeeDocument(p),
};
/* eslint-enable @typescript-eslint/no-explicit-any */

// Пункты регламента, которые шаг не откатил: человек должен увидеть, а не поверить «Записано».

type NotRevertedLine = { why: string; title: string };

/** Что вернул server action: у шагов ремонта это `{ notReverted: [...] }`. */
export function notRevertedOf(result: unknown): NotRevertedLine[] {
  const list = (result as { notReverted?: unknown } | null | undefined)?.notReverted;
  return Array.isArray(list) ? (list as NotRevertedLine[]) : [];
}

export type ProposalOutcome = "saved" | "cancelled" | "failed";

export function ProposalCard({
  proposal,
  onDone,
}: {
  proposal: AssistantProposal;
  /** Исход уходит в разговор — ассистент видит, что случилось. */
  onDone: (outcome: ProposalOutcome) => void;
}) {
  const { t, tf, tError } = useI18n();
  const [pending, start] = useTransition();
  const [state, setState] = useState<"idle" | ProposalOutcome>("idle");
  const [reason, setReason] = useState<string | null>(null);
  /** Запись отказала «задача уже есть» — ссылка на ту жалобу. */
  const [existingHref, setExistingHref] = useState<string | null>(null);
  const [notReverted, setNotReverted] = useState<NotRevertedLine[]>([]);

  function save() {
    start(async () => {
      try {
        const result = await ACTIONS[proposal.action](proposal.payload);
        setNotReverted(notRevertedOf(result));
        setState("saved");
        onDone("saved");
      } catch (e) {
        // Объект ошибки раньше выбрасывался целиком, и переведённое объяснение
        // (например, про ст. 9 DSGVO у провайдера) превращалось в «Ошибка».
        const code = errorCode(e) ?? "";
        if (code.startsWith("complaint_task_exists:")) setExistingHref(`/complaints/${code.split(":")[1]}`);
        setReason(tError(code));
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
      {(proposal.link || existingHref) && (
        <p className="mb-3 text-xs">
          <Link prefetch={false} href={existingHref ?? proposal.link!.href} className="font-medium text-accent underline">
            {proposal.link?.label ?? t("cbatchOpenExisting")}
          </Link>
        </p>
      )}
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
      {notReverted.length > 0 && (
        <div role="status" className="mt-2 space-y-1 rounded-lg border border-warning/50 p-2 text-xs">
          <p className="font-medium">{t("repairNotRevertedTitle")}</p>
          <ul className="list-disc space-y-0.5 pl-4">
            {notReverted.map((n, i) => (
              <li key={i}>
                {tf(notRevertedKey(n.why), {
                  title: n.why === "counter_changed" || !n.title ? t("repairResetCounter") : n.title,
                })}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
