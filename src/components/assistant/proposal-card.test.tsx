import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messages } from "@/lib/i18n/messages";
import { ActionError } from "@/lib/actions/action-error";
import type { AssistantProposal } from "@/lib/assistant/chat-types";

const repairs = vi.hoisted(() => ({
  createRepair: vi.fn(),
  recordDoneWork: vi.fn(),
  setRepairStage: vi.fn(),
}));
vi.mock("@/lib/actions/repairs", () => repairs);
// Остальные действия карточки к этому тесту не относятся.
vi.mock("@/lib/actions/inspection", () => ({ addInspection: vi.fn() }));
vi.mock("@/lib/actions/fuel", () => ({ addFuelEntry: vi.fn() }));
vi.mock("@/lib/actions/fleet", () => ({ recordOdometer: vi.fn(), createVehicle: vi.fn() }));
vi.mock("@/lib/actions/vehicle-tasks", () => ({
  createVehicleTask: vi.fn(),
  completeVehicleTask: vi.fn(),
  reopenVehicleTask: vi.fn(),
}));
vi.mock("@/lib/actions/complaints", () => ({ addComplaint: vi.fn(), markAnswered: vi.fn(), closeComplaint: vi.fn(), reopenComplaint: vi.fn() }));
vi.mock("@/lib/actions/scheduling", () => ({ addLeave: vi.fn(), setLeaveStatus: vi.fn(), createTour: vi.fn() }));
vi.mock("@/lib/actions/warenschaden", () => ({ addWarenschaden: vi.fn() }));
vi.mock("@/lib/actions/employees", () => ({ createEmployee: vi.fn() }));
vi.mock("@/lib/actions/personnel", () => ({
  addSickLeave: vi.fn(),
  endSickLeave: vi.fn(),
  addEmployeeDocument: vi.fn(),
}));
vi.mock("@/lib/actions/vehicle-documents", () => ({ addVehicleDocument: vi.fn() }));

import { ProposalCard, notRevertedOf } from "./proposal-card";

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  repairs.createRepair.mockResolvedValue({ id: "r-new" });
  repairs.recordDoneWork.mockResolvedValue({ id: "r-done" });
  repairs.setRepairStage.mockResolvedValue({ notReverted: [] });
});

function card(action: AssistantProposal["action"], payload: Record<string, unknown>) {
  const onDone = vi.fn();
  render(
    <I18nProvider locale="ru" messages={messages.ru}>
      <ProposalCard proposal={{ id: "p1", action, fields: [{ label: "A", value: "B" }], payload }} onDone={onDone} />
    </I18nProvider>,
  );
  return onDone;
}
const save = async () => {
  fireEvent.click(screen.getAllByRole("button")[0]);
};

describe("карточка ремонта: что вызывается по клику", () => {
  it("add_repair → createRepair с payload как есть", async () => {
    const payload = { vehicleId: "v", odometer: 5, description: "d", cause: "breakdown" };
    const onDone = card("add_repair", payload);
    await save();
    await waitFor(() => expect(onDone).toHaveBeenCalledWith("saved"));
    expect(repairs.createRepair).toHaveBeenCalledTimes(1);
    expect(repairs.createRepair).toHaveBeenCalledWith(payload);
  });

  it("report_breakdown → ровно один createRepair, второго шага нет", async () => {
    const payload = { vehicleId: "v", odometer: 5, description: "Поломка", cause: "breakdown" };
    const onDone = card("report_breakdown", payload);
    await save();
    await waitFor(() => expect(onDone).toHaveBeenCalledWith("saved"));
    expect(repairs.createRepair).toHaveBeenCalledTimes(1);
    expect(repairs.createRepair).toHaveBeenCalledWith(payload);
    expect(repairs.setRepairStage).not.toHaveBeenCalled();
  });

  it("record_done_work → recordDoneWork", async () => {
    const payload = { vehicleId: "v", occurredOn: "2026-09-30", odometer: 1, description: "d", laborCost: 0, parts: [] };
    const onDone = card("record_done_work", payload);
    await save();
    await waitFor(() => expect(onDone).toHaveBeenCalledWith("saved"));
    expect(repairs.recordDoneWork).toHaveBeenCalledWith(payload);
  });

  it("start_repair → setRepairStage in_progress", async () => {
    const onDone = card("start_repair", { id: "r1", stage: "in_progress" });
    await save();
    await waitFor(() => expect(onDone).toHaveBeenCalledWith("saved"));
    expect(repairs.setRepairStage).toHaveBeenCalledWith({ id: "r1", stage: "in_progress" });
  });

  it("complete_repair → setRepairStage done с completion", async () => {
    const completion = { laborCost: 10, finishedOdometer: 99 };
    const onDone = card("complete_repair", { id: "r1", stage: "done", completion });
    await save();
    await waitFor(() => expect(onDone).toHaveBeenCalledWith("saved"));
    expect(repairs.setRepairStage).toHaveBeenCalledWith({ id: "r1", stage: "done", completion });
  });
});

describe("ошибки и notReverted", () => {
  it("ActionError с кодом показывается переведённым текстом, а не «Ошибка»", async () => {
    repairs.createRepair.mockRejectedValue(new ActionError("repair_odometer_below_current"));
    const onDone = card("add_repair", { vehicleId: "v", odometer: 1, description: "d", cause: "breakdown" });
    await save();
    await waitFor(() => expect(onDone).toHaveBeenCalledWith("failed"));
    const text = document.querySelector("p.text-danger")?.textContent;
    expect(text).toBe(messages.ru.repairErrOdometerBelow);
  });

  it("notReverted из ответа действия показывается списком", async () => {
    repairs.setRepairStage.mockResolvedValue({
      notReverted: [{ itemId: "i1", kind: "plan_item", title: "Ölwechsel", why: "moved_by_other" }],
    });
    const onDone = card("complete_repair", { id: "r1", stage: "done", completion: {} });
    await save();
    await waitFor(() => expect(onDone).toHaveBeenCalledWith("saved"));
    expect(await screen.findByRole("status")).toHaveTextContent("Ölwechsel");
  });

  it("notRevertedOf: чужие формы ответа дают пустой список", () => {
    expect(notRevertedOf(undefined)).toEqual([]);
    expect(notRevertedOf({ id: "x" })).toEqual([]);
    expect(notRevertedOf({ notReverted: "нет" })).toEqual([]);
    expect(notRevertedOf({ notReverted: [{ why: "x", title: "t" }] })).toHaveLength(1);
  });
});

// Финальное ревью 14.10, п. 10 и п. 5: статус жалобы — только названными действиями;
// «задача уже есть» — ссылка на ту жалобу.
describe("карточки жалоб", () => {
  it("reopen вызывает reopenComplaint только явным действием", async () => {
    const { reopenComplaint } = await import("@/lib/actions/complaints");
    const onDone = card("update_complaint_status", { id: "c1", action: "reopen" });
    await save();
    await waitFor(() => expect(onDone).toHaveBeenCalledWith("saved"));
    expect(reopenComplaint).toHaveBeenCalledWith("c1", {});
  });

  it("старый payload без известного действия — отказ, а не «вернуть в работу»", async () => {
    const actions = await import("@/lib/actions/complaints");
    const onDone = card("update_complaint_status", { id: "c1", status: "open" });
    await save();
    await waitFor(() => expect(onDone).toHaveBeenCalledWith("failed"));
    expect(actions.reopenComplaint).not.toHaveBeenCalled();
    expect(actions.markAnswered).not.toHaveBeenCalled();
    expect(actions.closeComplaint).not.toHaveBeenCalled();
  });

  it("запись отказала «задача уже есть» — ссылка на существующую жалобу", async () => {
    const { addComplaint } = await import("@/lib/actions/complaints");
    vi.mocked(addComplaint).mockRejectedValue(new ActionError("complaint_task_exists:c-old"));
    const onDone = card("add_complaint", { parcelNumber: "1" });
    await save();
    await waitFor(() => expect(onDone).toHaveBeenCalledWith("failed"));
    expect(screen.getByRole("link")).toHaveAttribute("href", "/complaints/c-old");
  });

  it("старая карточка: glsTaskNo и др. доходят до addComplaint как clientTaskNo и др.", async () => {
    const { addComplaint } = await import("@/lib/actions/complaints");
    vi.mocked(addComplaint).mockResolvedValue(undefined as never);
    const onDone = card("add_complaint", {
      parcelNumber: "1", glsTaskNo: "TSK1", glsTourNo: "6402", glsVehicleNo: "V1", glsDriverName: "Ivan",
      glsFlags: { a: true }, glsTaskStatus: "open", clientTourNo: "NEW",
    });
    await save();
    await waitFor(() => expect(onDone).toHaveBeenCalledWith("saved"));
    expect(addComplaint).toHaveBeenCalledWith({
      parcelNumber: "1", clientTaskNo: "TSK1", clientTourNo: "NEW", clientVehicleNo: "V1",
      clientDriverName: "Ivan", clientTaskStatus: "open", clientFlags: { a: true },
    });
  });

  it("старая карточка Warenschaden: glsClaimNo → clientClaimNo", async () => {
    const { addWarenschaden } = await import("@/lib/actions/warenschaden");
    const onDone = card("add_warenschaden", { glsClaimNo: "DE1", glsTourNo: "7" });
    await save();
    await waitFor(() => expect(onDone).toHaveBeenCalledWith("saved"));
    expect(addWarenschaden).toHaveBeenCalledWith({ clientClaimNo: "DE1", clientTourNo: "7" });
  });
});
