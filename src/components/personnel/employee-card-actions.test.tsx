// Карточка сотрудника: кнопки, которые обещают только то, что действие даст
// (ночной аудит 27.09).
//  LM7/14 — «Удалить безвозвратно» только админу с правом записи; выгрузка по
//           ст. 15 говорит об отказе, а не молчит;
//  S2-M3  — аккаунт переехавшего в другой локации: где он и «Отвязать», а не
//           «Создать аккаунт», падавший «уже привязан»;
//  M3     — даты больничного уходят на сервер, когда фокус ушёл с пары дат, а
//           при отказе возвращаются к сохранённым.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import { ActionError } from "@/lib/actions/action-error";
import { ACTION_ERROR_ALIASES } from "@/lib/i18n/action-errors";

const exportEmployeeData = vi.fn<(...a: unknown[]) => Promise<{ ok: boolean; error?: string; data?: Record<string, unknown>; notIncludedReason?: "provider" | "right" | null }>>(async () => ({ ok: false, error: "forbidden" }));
const downloadBlob = vi.fn<(...a: unknown[]) => Promise<void>>(async () => undefined);
vi.mock("@/lib/download/client", () => ({ downloadBlob: (...a: unknown[]) => downloadBlob(...a) }));
const deleteEmployeeData = vi.fn<(...a: unknown[]) => Promise<{ ok: boolean }>>(async () => ({ ok: true }));
const unlinkEmployeeAccess = vi.fn<(...a: unknown[]) => Promise<{ ok: boolean }>>(async () => ({ ok: true }));
const setSickLeaveDates = vi.fn<(...a: unknown[]) => Promise<void>>(async () => {
  throw new ActionError("sickLeaveOverlap");
});
vi.mock("@/lib/actions/employee-data", () => ({
  exportEmployeeData: (...a: unknown[]) => exportEmployeeData(...a),
  deleteEmployeeData: (...a: unknown[]) => deleteEmployeeData(...a),
  employeeErasurePreview: async () => ({ ok: true, access: "none" }),
}));
vi.mock("@/lib/actions/team", () => ({
  grantEmployeeAccess: vi.fn(),
  linkEmployeeAccount: vi.fn(),
  unlinkEmployeeAccess: (...a: unknown[]) => unlinkEmployeeAccess(...a),
}));
vi.mock("@/lib/actions/personnel", () => ({
  setSickLeaveDates: (...a: unknown[]) => setSickLeaveDates(...a),
  deleteSickLeave: vi.fn(),
  endSickLeave: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }) }));

const { EmployeeDataActions } = await import("./employee-data-actions");
const { EmployeeAccessSection } = await import("./employee-access-section");
const { SickLeaveRowActions } = await import("./sick-leave-row-actions");
const ru = messagesFor("ru");
const wrap = (node: React.ReactNode) => render(<I18nProvider locale="ru" messages={ru}>{node}</I18nProvider>);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("EmployeeDataActions", () => {
  it("без права стирания кнопки «Удалить безвозвратно» нет", () => {
    wrap(<EmployeeDataActions employeeId="e1" canExport canErase={false} />);
    expect(screen.queryByText(ru.deletePermanently)).toBeNull();
    expect(screen.getByText(ru.exportData)).toBeTruthy();
  });

  it("отказ выгрузки показан словами", async () => {
    wrap(<EmployeeDataActions employeeId="e1" canExport canErase />);
    fireEvent.click(screen.getByText(ru.exportData));
    const text = ru[ACTION_ERROR_ALIASES.forbidden ?? "forbidden"];
    expect(text).toBeTruthy();
    await waitFor(() => expect(screen.getByText(text)).toBeTruthy());
  });

  it("в файл вошло не всё — экран говорит, чего нет, словами разделов", async () => {
    exportEmployeeData.mockResolvedValueOnce({
      ok: true,
      data: { employee: { id: "e1" }, courierDays: null, notIncluded: ["worktimeDays", "payTerms", "courierDays"] },
    });
    wrap(<EmployeeDataActions employeeId="e1" canExport canErase />);
    fireEvent.click(screen.getByText(ru.exportData));
    // Каждый раздел — вместе с правом, которое его открывает: иначе непонятно, кого просить.
    const part = (label: string, module: string) => ru.empExportPartWithRight.replace("{part}", label).replace("{module}", module);
    const line = ru.empExportNotIncluded.replace("{list}", `${part(ru.worktime, ru.worktime)}, ${part(ru.empExportPartCourierDays, ru.scheduling)}`);
    await waitFor(() => expect(screen.getByText(line)).toBeTruthy());
    expect(downloadBlob).toHaveBeenCalledTimes(1);
  });

  it("аккаунт провайдера: причина — тип аккаунта, а не «нет права»", async () => {
    exportEmployeeData.mockResolvedValueOnce({
      ok: true,
      notIncludedReason: "provider",
      data: { notIncluded: ["worktimeDays", "courierDays", "severe_disability"], notIncludedReason: "provider" },
    });
    wrap(<EmployeeDataActions employeeId="e1" canExport canErase />);
    fireEvent.click(screen.getByText(ru.exportData));
    const line = ru.empExportNotIncludedProvider.replace("{list}", `${ru.worktime}, ${ru.empExportPartCourierDays}, ${ru.severeDisability}`);
    await waitFor(() => expect(screen.getByText(line)).toBeTruthy());
    expect(screen.queryByText(/право «/)).toBeNull();
  });

  it("крупная кнопка (карточка рядом с «Уволить») говорит то же", async () => {
    exportEmployeeData.mockResolvedValueOnce({ ok: true, data: { notIncluded: ["courierDays"] } });
    wrap(<EmployeeDataActions employeeId="e1" canExport wide />);
    fireEvent.click(screen.getByText(ru.exportData));
    const list = ru.empExportPartWithRight.replace("{part}", ru.empExportPartCourierDays).replace("{module}", ru.scheduling);
    await waitFor(() => expect(screen.getByText(ru.empExportNotIncluded.replace("{list}", list))).toBeTruthy());
  });

  it("вошло всё — строки нет; после отказа следующей выгрузки прежняя строка не висит", async () => {
    exportEmployeeData.mockResolvedValueOnce({ ok: true, data: { notIncluded: [] } });
    wrap(<EmployeeDataActions employeeId="e1" canExport canErase />);
    fireEvent.click(screen.getByText(ru.exportData));
    await waitFor(() => expect(downloadBlob).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/В файл не вошли/)).toBeNull();

    exportEmployeeData.mockResolvedValueOnce({ ok: true, data: { notIncluded: ["courierDays"] } });
    fireEvent.click(screen.getByText(ru.exportData));
    await waitFor(() => expect(screen.getByText(/В файл не вошли/)).toBeTruthy());
    // Следующая попытка отказала: «не вошли» про прошлый файл рядом с ошибкой путало бы.
    fireEvent.click(screen.getByText(ru.exportData));
    await waitFor(() => expect(screen.queryByText(/В файл не вошли/)).toBeNull());
  });
});

describe("EmployeeAccessSection: аккаунт в другой локации", () => {
  it("говорит, где аккаунт, и даёт «Отвязать» вместо «Создать»", async () => {
    wrap(
      <EmployeeAccessSection
        employeeId="e1"
        employeeName="Anna"
        employeeEmail=""
        linked={null}
        linkedElsewhere={{ email: "anna@example.de", location: "Köln" }}
        unlinkedMembers={[]}
        canManage
      />,
    );
    expect(screen.getByText(ru.accountOtherLocation.replace("{location}", "Köln"))).toBeTruthy();
    expect(screen.queryByText(ru.createAccountBtn ?? "\u0000")).toBeNull();
    fireEvent.click(screen.getByText(ru.unlinkAccountBtn));
    await waitFor(() => expect(unlinkEmployeeAccess).toHaveBeenCalledWith("e1"));
  });
});

describe("EmployeeAccessSection: человек сам удалил аккаунт (273)", () => {
  it("строка с датой видна, «Создать аккаунт» на месте", () => {
    wrap(
      <EmployeeAccessSection
        employeeId="e1"
        employeeName="Anna"
        employeeEmail="anna@example.de"
        linked={null}
        unlinkedMembers={[]}
        canManage
        selfDeletedAt="20.10.2026"
      />,
    );
    expect(screen.getByText(ru.accountSelfDeletedAt.replace("{date}", "20.10.2026"))).toBeTruthy();
    expect(screen.getByText(`＋ ${ru.createAccountBtn}`)).toBeTruthy();
  });

  it("аккаунт привязан заново — строки нет", () => {
    wrap(
      <EmployeeAccessSection
        employeeId="e1"
        employeeName="Anna"
        employeeEmail=""
        linked={{ email: "anna@example.de", isActive: true, accessSummary: "" }}
        unlinkedMembers={[]}
        canManage
        selfDeletedAt="20.10.2026"
      />,
    );
    expect(screen.queryByText(ru.accountSelfDeletedAt.replace("{date}", "20.10.2026"))).toBeNull();
  });
});

describe("SickLeaveRowActions: даты сохраняются по уходу с поля", () => {
  const leave = { id: "s1", starts_on: "2026-09-20", ends_on: "2026-09-25" };

  it("смена даты сама по себе запрос не шлёт; уход с пары — шлёт; отказ возвращает даты", async () => {
    const { container } = wrap(<SickLeaveRowActions leave={leave} employeeId="e1" />);
    const [start] = Array.from(container.querySelectorAll('input[type="date"]')) as HTMLInputElement[];
    fireEvent.change(start, { target: { value: "2026-09-18" } });
    expect(setSickLeaveDates).not.toHaveBeenCalled();
    fireEvent.blur(start, { relatedTarget: null });
    await waitFor(() => expect(setSickLeaveDates).toHaveBeenCalledTimes(1));
    expect(setSickLeaveDates.mock.calls[0][0]).toMatchObject({ starts_on: "2026-09-18", ends_on: "2026-09-25" });
    await waitFor(() => expect(screen.getByText(ru.sickLeaveOverlap)).toBeTruthy());
    expect(start.value).toBe("2026-09-20");
  });
});
