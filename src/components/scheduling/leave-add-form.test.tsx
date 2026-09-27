// «Добавить отсутствие» (ночной аудит 27.09, S1-M4): отказ действия — строкой
// под кнопкой, ввод остаётся; «по» не раньше «с». До этого серверная форма
// уводила на экран ошибки, и введённое пропадало.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import { LeaveAddForm } from "./leave-add-form";

const ru = messagesFor("ru");

afterEach(() => cleanup());

function renderForm(action: (fd: FormData) => Promise<{ error?: string } | void>) {
  return render(
    <I18nProvider locale="ru" messages={ru}>
      <LeaveAddForm action={action} submitLabel="Сохранить">
        <input name="starts_on" type="date" aria-label="c" defaultValue="" />
        <input name="ends_on" type="date" aria-label="по" defaultValue="" />
      </LeaveAddForm>
    </I18nProvider>,
  );
}

describe("LeaveAddForm", () => {
  it("отказ с кодом — текстом под кнопкой, поля не сброшены", async () => {
    const action = vi.fn(async () => ({ error: "leaveOverlap" }));
    renderForm(action);
    const starts = screen.getByLabelText("c") as HTMLInputElement;
    fireEvent.change(starts, { target: { value: "2026-10-05" } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(ru.leaveOverlap));
    expect(starts.value).toBe("2026-10-05");
    expect(action).toHaveBeenCalledTimes(1);
  });

  it("«по» не раньше «с»", () => {
    renderForm(async () => {});
    const starts = screen.getByLabelText("c") as HTMLInputElement;
    const ends = screen.getByLabelText("по") as HTMLInputElement;
    fireEvent.change(starts, { target: { value: "2026-10-05" } });
    expect(ends.min).toBe("2026-10-05");
  });

  it("конец раньше начала — объяснение, а не «Ошибка»", async () => {
    renderForm(async () => ({ error: "invalid_date_range" }));
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(ru.errDatesConflict));
  });
});
