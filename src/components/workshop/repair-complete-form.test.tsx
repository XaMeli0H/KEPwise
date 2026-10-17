// Форма завершения ремонта (Task 8): «Общее ТО» первой строкой, подсказка без регламента,
// отмеченные пункты уходят в resetItemIds (reset_item_ids в базе), ошибка читается через errorCode.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import type { ResetChoiceRow } from "@/lib/workshop/repair-ui";

const setRepairStage = vi.fn<(input: unknown) => Promise<{ notReverted: unknown[] }>>(async () => ({ notReverted: [] }));
const updateRepair = vi.fn<(input: unknown) => Promise<{ notReverted: unknown[] }>>(async () => ({ notReverted: [] }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }),
}));
vi.mock("@/lib/actions/repairs", () => ({
  setRepairStage: (i: unknown) => setRepairStage(i),
  updateRepair: (i: unknown) => updateRepair(i),
}));

const { RepairCompleteForm } = await import("./repair-complete-form");
const ru = messagesFor("ru");

const wrap = (node: React.ReactNode) => (
  <I18nProvider locale="ru" messages={ru}>
    {node}
  </I18nProvider>
);

const oil: ResetChoiceRow = {
  itemId: "11111111-1111-4111-8111-111111111111",
  title: "Масло",
  state: "due",
  severity: "red",
  kmLeft: -1200,
  daysLeft: null,
};
const belt: ResetChoiceRow = {
  itemId: "22222222-2222-4222-8222-222222222222",
  title: "Ремень",
  state: "due",
  severity: "green",
  kmLeft: 300,
  daysLeft: null,
};

beforeEach(() => {
  setRepairStage.mockClear();
  updateRepair.mockClear();
});
afterEach(cleanup);

describe("RepairCompleteForm", () => {
  it("модель без регламента: «Общее ТО» и подсказка со ссылкой на вкладку «Регламент»", () => {
    render(
      wrap(
        <RepairCompleteForm orgToday="2026-10-11" repairId="r1" mode="complete" odometer={120000} choices={[]} planState="no_plan" onClose={() => {}} />,
      ),
    );
    expect(screen.getByText(ru.repairResetCounter)).toBeInTheDocument();
    expect(screen.getByText(ru.repairResetNoPlan, { exact: false })).toBeInTheDocument();
    const link = screen.getByRole("link", { name: new RegExp(ru.repairResetNoPlanLink) });
    expect(link).toHaveAttribute("href", "/workshop/repairs?tab=plan");
  });

  it("просроченные подписаны, отмеченные пункты и «Общее ТО» уходят в завершение", async () => {
    render(
      wrap(
        <RepairCompleteForm
          orgToday="2026-10-11"
          repairId="r1"
          mode="complete"
          odometer={120000}
          choices={[oil, belt]}
          planState="ok"
          onClose={() => {}}
        />,
      ),
    );
    expect(screen.getByText(/просрочено на 1.200 км|просрочено на 1\s?200 км/)).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(new RegExp(ru.repairResetCounter)));
    fireEvent.click(screen.getByLabelText(/Масло/));
    fireEvent.click(screen.getByRole("button", { name: ru.repairCompleteSubmit }));
    await waitFor(() => expect(setRepairStage).toHaveBeenCalledTimes(1));
    const arg = setRepairStage.mock.calls[0][0] as {
      id: string;
      stage: string;
      completion: { resetItemIds: string[]; resetCounter: boolean; finishedOdometer: number };
    };
    expect(arg.id).toBe("r1");
    expect(arg.stage).toBe("done");
    expect(arg.completion.resetItemIds).toEqual([oil.itemId]);
    expect(arg.completion.resetCounter).toBe(true);
    expect(arg.completion.finishedOdometer).toBe(120000);
  });

  it("ничего не отмечено — списки пустые, а не пропущены", async () => {
    render(
      wrap(
        <RepairCompleteForm orgToday="2026-10-11" repairId="r1" mode="complete" odometer={5} choices={[belt]} planState="ok" onClose={() => {}} />,
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: ru.repairCompleteSubmit }));
    await waitFor(() => expect(setRepairStage).toHaveBeenCalled());
    const arg = setRepairStage.mock.calls[0][0] as { completion: { resetItemIds: string[]; resetCounter: boolean } };
    expect(arg.completion.resetItemIds).toEqual([]);
    expect(arg.completion.resetCounter).toBe(false);
  });

  it("правка завершённого зовёт updateRepair, итогового пробега в ней нет", async () => {
    render(
      wrap(
        <RepairCompleteForm
          orgToday="2026-10-11"
          repairId="r1"
          mode="edit"
          description="Ölwechsel"
          odometer={5}
          initial={{ occurredOn: "2026-10-01", resetItemIds: [belt.itemId] }}
          choices={[belt]}
          planState="ok"
          onClose={() => {}}
        />,
      ),
    );
    expect(screen.queryByLabelText(ru.repairFinishedOdometer)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: ru.save }));
    await waitFor(() => expect(updateRepair).toHaveBeenCalled());
    const arg = updateRepair.mock.calls[0][0] as { resetItemIds: string[]; occurredOn: string };
    expect(arg.resetItemIds).toEqual([belt.itemId]);
    expect(arg.occurredOn).toBe("2026-10-01");
    expect((arg as unknown as { description: string }).description).toBe("Ölwechsel");
    expect(setRepairStage).not.toHaveBeenCalled();
  });

  it("правка денег у закрытого ремонта: только сервис, счёт и гарантия — ни даты, ни галочек, ни стоимости работы", async () => {
    updateRepair.mockClear();
    render(
      wrap(
        <RepairCompleteForm
          orgToday="2026-10-11"
          repairId="r1"
          mode="money"
          odometer={5}
          initial={{ occurredOn: "2026-09-01", resetItemIds: [belt.itemId] }}
          choices={[belt]}
          planState="ok"
          onClose={() => {}}
        />,
      ),
    );
    // Дата работы, итоговый пробег и список регламента — содержание работы: их здесь нет.
    expect(screen.queryByLabelText(ru.repairWorkDate)).toBeNull();
    expect(screen.queryByLabelText(ru.repairFinishedOdometer)).toBeNull();
    expect(screen.queryByText(belt.title)).toBeNull();
    // Поля «Работа» нет (16.10): записанная раньше стоимость работы не уходит в базу и не затирается.
    expect(screen.queryByLabelText(ru.repairLabor)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: ru.save }));
    await waitFor(() => expect(updateRepair).toHaveBeenCalled());
    const arg = updateRepair.mock.calls[0][0] as Record<string, unknown>;
    expect(Object.keys(arg).sort()).toEqual(
      ["id", "invoiceNumber", "isExternal", "serviceName", "underWarranty", "workWarrantyUntil"].sort(),
    );
  });

  it("повторное завершение: неизвестный пробег — пустое поле, устаревшие пункты названы и не отмечены", () => {
    render(
      wrap(
        <RepairCompleteForm
          orgToday="2026-10-11"
          repairId="r1"
          mode="complete"
          odometer={0}
          initial={{ occurredOn: "2026-09-01", resetItemIds: [] }}
          staleTitles={["Ölwechsel"]}
          choices={[belt]}
          planState="ok"
          onClose={() => {}}
        />,
      ),
    );
    expect(screen.getByLabelText(new RegExp(ru.repairFinishedOdometer))).toHaveValue(null);
    expect(screen.getByText(/Ölwechsel/)).toBeInTheDocument();
  });

  it("отказ сервера показан переводом, форма остаётся открытой", async () => {
    setRepairStage.mockRejectedValueOnce(new Error("repair_wrong_stage"));
    const onClose = vi.fn();
    render(
      wrap(<RepairCompleteForm orgToday="2026-10-11" repairId="r1" mode="complete" odometer={5} choices={[]} planState="no_plan" onClose={onClose} />),
    );
    fireEvent.click(screen.getByRole("button", { name: ru.repairCompleteSubmit }));
    await waitFor(() => expect(setRepairStage).toHaveBeenCalled());
    expect(await screen.findByText(ru.repairErrWrongStage)).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});
