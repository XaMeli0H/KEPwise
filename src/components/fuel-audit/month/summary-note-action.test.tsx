import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messages } from "@/lib/i18n/messages";

const actions = vi.hoisted(() => ({ closeMonth: vi.fn(), collectMonthSummary: vi.fn() }));
const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("@/lib/actions/fuel-month", () => actions);
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: nav.refresh, push: vi.fn() }) }));

import { DroppedNoteNotice } from "./dropped-note-notice";
import { droppedNoteSnapshot, forgetDroppedNote } from "./dropped-note-store";
import { SummaryNoteAction } from "./summary-note-action";

afterEach(() => {
  cleanup();
  forgetDroppedNote();
});
beforeEach(() => vi.clearAllMocks());

const wrap = (ui: React.ReactNode) =>
  render(
    <I18nProvider locale="ru" messages={messages.ru}>
      {ui}
    </I18nProvider>,
  );

const DROPPED = "Месяц уже закрыт — примечание не сохранено.";

/** Открыть форму, набрать примечание и подтвердить. */
async function submit(label: string, text: string) {
  fireEvent.click(screen.getByRole("button", { name: label }));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: label }));
  await waitFor(() => expect(nav.refresh).toHaveBeenCalled());
}

describe("SummaryNoteAction — примечание, которое не сохранилось", () => {
  it("коллега закрыл раньше: текст уходит в память страницы, действие получает набранное", async () => {
    actions.closeMonth.mockResolvedValue({ ok: true, noteDropped: true });
    wrap(<SummaryNoteAction mode="close" month="2026-05" label="Закрыть месяц" submitLabel="Закрыть месяц" />);
    await submit("Закрыть месяц", "Примечание Б");
    expect(actions.closeMonth).toHaveBeenCalledWith("2026-05", "Примечание Б");
    expect(droppedNoteSnapshot()).toEqual({ month: "2026-05", mode: "close", text: "Примечание Б" });
  });

  it("плашка переживает исчезновение формы: страница пришла с закрытым месяцем, а текст и объяснение на месте", async () => {
    actions.closeMonth.mockResolvedValue({ ok: true, noteDropped: true });
    const Page = ({ closed }: { closed: boolean }) => (
      <I18nProvider locale="ru" messages={messages.ru}>
        <DroppedNoteNotice month="2026-05" />
        {!closed && <SummaryNoteAction mode="close" month="2026-05" label="Закрыть месяц" submitLabel="Закрыть месяц" />}
      </I18nProvider>
    );
    const { rerender, container } = render(<Page closed={false} />);
    await submit("Закрыть месяц", "Примечание Б");
    // Так ведёт себя настоящая страница: после ответа месяц закрыт и формы на ней уже нет.
    rerender(<Page closed />);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(container.textContent).toContain(DROPPED);
    expect(container.textContent).toContain("Примечание Б");
    expect(container.textContent).toContain("Твой текст");
  });

  it("«Собрать итог»: свой текст плашки", async () => {
    actions.collectMonthSummary.mockResolvedValue({ ok: true, noteDropped: true });
    const { container } = wrap(
      <>
        <DroppedNoteNotice month="2026-10" />
        <SummaryNoteAction mode="collect" month="2026-10" label="Собрать итог" submitLabel="Собрать итог" />
      </>,
    );
    await submit("Собрать итог", "К октябрю");
    expect(container.textContent).toContain("Итог уже собран — примечание не сохранено.");
    expect(container.textContent).toContain("К октябрю");
  });

  it("обычное закрытие в память ничего не кладёт", async () => {
    actions.closeMonth.mockResolvedValue({ ok: true, summary: "stored" });
    wrap(<SummaryNoteAction mode="close" month="2026-05" label="Закрыть месяц" submitLabel="Закрыть месяц" />);
    await submit("Закрыть месяц", "Всё в порядке");
    expect(droppedNoteSnapshot()).toBeNull();
  });

  it("отказ: форма остаётся с текстом, память пуста", async () => {
    actions.closeMonth.mockResolvedValue({ ok: false, error: "fuelMonthNotReady" });
    wrap(<SummaryNoteAction mode="close" month="2026-05" label="Закрыть месяц" submitLabel="Закрыть месяц" />);
    await submit("Закрыть месяц", "Набранное");
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("Набранное");
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(droppedNoteSnapshot()).toBeNull();
  });
});

describe("DroppedNoteNotice", () => {
  it("чужой месяц плашку не показывает; «Понятно» убирает её", async () => {
    actions.closeMonth.mockResolvedValue({ ok: true, noteDropped: true });
    const { container } = wrap(
      <>
        <div data-testid="other">
          <DroppedNoteNotice month="2026-06" />
        </div>
        <DroppedNoteNotice month="2026-05" />
        <SummaryNoteAction mode="close" month="2026-05" label="Закрыть месяц" submitLabel="Закрыть месяц" />
      </>,
    );
    await submit("Закрыть месяц", "Примечание Б");
    expect(screen.getByTestId("other").textContent).toBe("");
    expect(container.textContent).toContain(DROPPED);
    fireEvent.click(screen.getByRole("button", { name: "Понятно" }));
    expect(container.textContent).not.toContain(DROPPED);
    expect(droppedNoteSnapshot()).toBeNull();
  });
});
