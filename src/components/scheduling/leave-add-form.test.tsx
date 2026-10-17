// «Добавить отсутствие» (ночной аудит 27.09, S1-M4): отказ действия — строкой
// под кнопкой, ввод остаётся; «по» не раньше «с». До этого серверная форма
// уводила на экран ошибки, и введённое пропадало.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import { LeaveAddForm } from "./leave-add-form";

const addSickLeave = vi.fn();
vi.mock("@/lib/actions/personnel", () => ({
  addSickLeave: (input: unknown) => addSickLeave(input),
  discardUploadedEmployeeFile: vi.fn(),
}));
const push = vi.fn();
const replace = vi.fn();
const back = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace, back, refresh: vi.fn() }) }));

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

  // Больничный пунктом в списке «Вид» (13.10).
  function renderSick(action = vi.fn(async () => {})) {
    render(
      <I18nProvider locale="ru" messages={ru}>
        <LeaveAddForm
          action={action}
          submitLabel="Сохранить"
          sick={{ orgId: "o1", initialEmployeeId: "e1", returnTo: "/scheduling", cardAccess: false, withoutScan: { e1: [{ id: "s1", label: "01.10.2026" }] } }}
        >
          <select name="employee_id" aria-label="кто" defaultValue="e1">
            <option value="e1">Анна</option>
            <option value="e2">Борис</option>
          </select>
          <select name="leave_type" aria-label="вид" defaultValue="vacation">
            <option value="vacation">Отпуск</option>
            <option value="sick">Больничный</option>
          </select>
          <input name="starts_on" type="date" aria-label="c" defaultValue="" />
          <input name="ends_on" type="date" aria-label="по" defaultValue="" />
        </LeaveAddForm>
      </I18nProvider>,
    );
    return action;
  }

  it("больничный: «по» необязательно, появляются скан и заметка, запись — addSickLeave", async () => {
    addSickLeave.mockReset().mockResolvedValue(undefined);
    const action = renderSick();
    expect(screen.queryByLabelText(ru.sickCert)).toBeNull();
    fireEvent.change(screen.getByLabelText("вид"), { target: { value: "sick" } });
    expect(screen.getByLabelText(ru.sickCert)).toBeTruthy();
    // Недавний больничный без скана у выбранного человека — виден сразу; без
    // доступа к карточке ссылка ведёт к записи под календарём, а не в тупик.
    expect(screen.getByRole("status").textContent).toContain("01.10.2026");
    expect(screen.getByRole("status").querySelector("a")?.getAttribute("href")).toBe("/scheduling#sick-s1");
    fireEvent.change(screen.getByLabelText("c"), { target: { value: "2026-10-13" } });
    fireEvent.change(screen.getByLabelText(ru.note), { target: { value: " звонил утром " } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(addSickLeave).toHaveBeenCalledTimes(1));
    expect(addSickLeave).toHaveBeenCalledWith({
      employee_id: "e1",
      starts_on: "2026-10-13",
      ends_on: null,
      note: "звонил утром",
      certificate_path: null,
    });
    expect(action).not.toHaveBeenCalled();
    // Форма закрывается, а не кладёт экран под ней в историю ещё раз (17.10): в jsdom истории
    // нет (одна запись) — замена адреса; с историей был бы шаг назад.
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/scheduling"));
    expect(push).not.toHaveBeenCalled();
  });

  it("больничный: у другого сотрудника строки «без скана» нет; назад к отпуску — пустое «по» отбито", async () => {
    addSickLeave.mockReset();
    const action = renderSick();
    fireEvent.change(screen.getByLabelText("вид"), { target: { value: "sick" } });
    fireEvent.change(screen.getByLabelText("кто"), { target: { value: "e2" } });
    expect(screen.queryByRole("status")).toBeNull();
    fireEvent.change(screen.getByLabelText("вид"), { target: { value: "vacation" } });
    expect(screen.queryByLabelText(ru.sickCert)).toBeNull();
    fireEvent.change(screen.getByLabelText("c"), { target: { value: "2026-10-13" } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(ru.errFieldMissing));
    expect(action).not.toHaveBeenCalled();
    expect(addSickLeave).not.toHaveBeenCalled();
  });

  it("больничный: отказ «на эти дни уже есть» — словами, ввод остаётся", async () => {
    addSickLeave.mockReset().mockRejectedValue(Object.assign(new Error("x"), { digest: "sickLeaveOverlap" }));
    renderSick();
    fireEvent.change(screen.getByLabelText("вид"), { target: { value: "sick" } });
    fireEvent.change(screen.getByLabelText("c"), { target: { value: "2026-10-13" } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(ru.sickLeaveOverlap));
    expect((screen.getByLabelText("c") as HTMLInputElement).value).toBe("2026-10-13");
  });
});
