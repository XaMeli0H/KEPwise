// Форма увольнения (/qa 28.09):
//  R2    — отказ «владелец / последний админ» виден ЗАРАНЕЕ, кнопки увольнения нет;
//          не-админ получает совет «попроси админа»; скан, загруженный до отказа,
//          убирается;
//  SEC1a — «вход закроет только админ» — до нажатия;
//  T5    — «сегодня» берётся с часов устройства при раскрытии шага, а не с сервера.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import { ActionError } from "@/lib/actions/action-error";

const archiveEmployee = vi.fn<(...a: unknown[]) => Promise<unknown>>();
const discardUploadedEmployeeFile = vi.fn<(...a: unknown[]) => Promise<{ ok: boolean }>>(async () => ({ ok: true }));
vi.mock("@/lib/actions/personnel", () => ({
  archiveEmployee: (...a: unknown[]) => archiveEmployee(...a),
  discardUploadedEmployeeFile: (...a: unknown[]) => discardUploadedEmployeeFile(...a),
}));
vi.mock("@/lib/personnel/document-upload", () => ({
  uploadEmployeeDocumentFile: async () => "org-1/employee-docs/emp-1/1-scan.pdf",
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }) }));

const { EmployeeDismissal, dismissalAccessText } = await import("./employee-dismissal");
const ru = messagesFor("ru");
const wrap = (node: React.ReactNode) => render(<I18nProvider locale="ru" messages={ru}>{node}</I18nProvider>);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe("dismissalAccessText", () => {
  it("владелец и последний админ — блокируют; текст по роли увольняющего", () => {
    expect(dismissalAccessText("owner", true)).toEqual({ key: "errDismissOwnerAccount", blocks: true });
    expect(dismissalAccessText("owner", false)).toEqual({ key: "errDismissOwnerAccountAsk", blocks: true });
    expect(dismissalAccessText("last_admin", false)).toEqual({ key: "errDismissLastAdminAsk", blocks: true });
  });
  it("вход закроет только админ — предупреждение, не блок; обычный случай — ничего", () => {
    expect(dismissalAccessText("held", false)).toEqual({ key: "dismissalAccessWillStayOpen", blocks: false });
    expect(dismissalAccessText(null, false)).toBeNull();
  });
});

describe("EmployeeDismissal", () => {
  const open = () => fireEvent.click(screen.getByRole("button", { name: ru.dismissEmployee }));

  it("владелец: причина заранее, кнопки увольнения нет в работе", () => {
    wrap(<EmployeeDismissal orgId="org-1" employeeId="emp-1" presetDate={null} accessNotice="owner" />);
    open();
    expect(screen.getByRole("alert")).toHaveTextContent(ru.errDismissOwnerAccountAsk);
    fireEvent.click(screen.getAllByRole("radio")[0]);
    expect(screen.getByRole("button", { name: ru.terminateEmployee })).toBeDisabled();
  });

  it("вход останется открытым — сказано до нажатия вместо обычной подсказки", () => {
    wrap(<EmployeeDismissal orgId="org-1" employeeId="emp-1" presetDate={null} accessNotice="held" />);
    open();
    expect(screen.getByText(ru.dismissalAccessWillStayOpen)).toBeInTheDocument();
    expect(screen.queryByText(ru.terminateAccessHint)).toBeNull();
  });

  it("«сегодня» — с часов устройства в момент раскрытия (карточку открыли до полуночи)", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 8, 28, 0, 30));
    wrap(<EmployeeDismissal orgId="org-1" employeeId="emp-1" presetDate={null} />);
    open();
    // Видимое поле — текст на языке приложения; в форму уходит ISO из поля даты под ним.
    expect(screen.getByLabelText(ru.employedUntil)).toHaveValue("28.09.2026");
    expect(screen.getByLabelText(ru.employedUntil).parentElement!.querySelector('input[type="date"]')).toHaveValue("2026-09-28");
  });

  it("отказ сервера — скан, загруженный в форме, убирается", async () => {
    archiveEmployee.mockRejectedValueOnce(new ActionError("errDismissOwnerAccountAsk"));
    wrap(<EmployeeDismissal orgId="org-1" employeeId="emp-1" presetDate="2025-01-31" />);
    open();
    fireEvent.click(screen.getAllByRole("radio")[0]);
    const file = new File(["x"], "scan.pdf", { type: "application/pdf" });
    fireEvent.change(screen.getByLabelText(ru.dismissalScan), { target: { files: [file] } });
    await screen.findByText(ru.docFileUploaded);
    fireEvent.click(screen.getByRole("button", { name: ru.terminateEmployee }));
    await waitFor(() => expect(discardUploadedEmployeeFile).toHaveBeenCalledWith("org-1/employee-docs/emp-1/1-scan.pdf"));
  });
});

// Решение владельца 17.10: машина уходит от водителя только актом возврата.
describe("EmployeeDismissal: машина за человеком", () => {
  const open = () => fireEvent.click(screen.getByRole("button", { name: ru.dismissEmployee }));
  const fmt = (key: string, plate: string) => ru[key].replace("{plate}", plate);
  const RETURN_HREF = "/fleet/handover?mode=return&employee=emp-1&back=%2Femployees%2Femp-1";

  it("свёрнутая форма не дублирует блок машины карточки (17.10): плашки нет, пока увольнение не начато", () => {
    wrap(<EmployeeDismissal orgId="org-1" employeeId="emp-1" presetDate={null} heldPlates={["B-KW 101"]} canReturnVehicle />);
    expect(screen.queryByText(/B-KW 101/)).toBeNull();
    expect(screen.queryByRole("link", { name: new RegExp(ru.handoverReturn) })).toBeNull();
  });

  it("увольнение «сегодня» — причина в форме и кнопка не в работе", () => {
    wrap(<EmployeeDismissal orgId="org-1" employeeId="emp-1" presetDate={null} heldPlates={["B-KW 101"]} canReturnVehicle />);
    open();
    fireEvent.click(screen.getAllByRole("radio")[0]);
    expect(screen.getByRole("alert")).toHaveTextContent(fmt("dismissVehicleBlocksToday", "B-KW 101"));
    expect(screen.getByRole("button", { name: ru.terminateEmployee })).toBeDisabled();
    expect(screen.getByRole("link", { name: new RegExp(ru.handoverReturn) })).toHaveAttribute("href", RETURN_HREF);
  });

  it("будущая дата — назначить можно, с пометкой «принять машину до этого дня»", () => {
    wrap(<EmployeeDismissal orgId="org-1" employeeId="emp-1" presetDate="2099-12-31" heldPlates={["B-KW 101"]} canReturnVehicle />);
    open();
    fireEvent.click(screen.getAllByRole("radio")[0]);
    expect(screen.getByText(fmt("dismissVehicleScheduledNote", "B-KW 101"))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: ru.dismissSchedule })).toBeEnabled();
  });

  it("без права на автопарк — не ссылка, а кого просить", () => {
    wrap(<EmployeeDismissal orgId="org-1" employeeId="emp-1" presetDate={null} heldPlates={["B-KW 101"]} />);
    open();
    fireEvent.click(screen.getAllByRole("radio")[0]);
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByText(ru.dismissVehicleAskFleet)).toBeInTheDocument();
  });

  it("машины нет — ни подсказки, ни блока", () => {
    wrap(<EmployeeDismissal orgId="org-1" employeeId="emp-1" presetDate={null} />);
    expect(screen.queryByText(/B-KW/)).toBeNull();
    open();
    fireEvent.click(screen.getAllByRole("radio")[0]);
    expect(screen.getByRole("button", { name: ru.terminateEmployee })).toBeEnabled();
  });
});

// T4 (/qa 28.09): дата прошла, ночной архив впереди — карточка не молчит.
describe("карточка сотрудника между датой ухода и ночным архивом", () => {
  const page = readFileSync("src/app/(app)/employees/[id]/page.tsx", "utf8");
  it("есть своё состояние с отменой увольнения", () => {
    expect(page).toMatch(/const dueTonight = dueForArchive\(e, today\)/);
    const branch = page.slice(page.indexOf(") : dueTonight ? ("), page.indexOf(") : leaving ? ("));
    expect(branch).toMatch(/empDismissalInEffect/);
    expect(branch).toMatch(/cancelScheduledDismissal\(\{ id \}\)/);
  });
  it("форма не получает «сегодня» с сервера", () => {
    const form = page.slice(page.indexOf("<EmployeeDismissal"), page.indexOf("/>", page.indexOf("<EmployeeDismissal")));
    expect(form).not.toMatch(/today=/);
  });
});
