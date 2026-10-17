// «Добавить аккаунт» только из сотрудников (решение владельца 17.10): имени и
// почты «из головы» нет — выбирается карточка без аккаунта, почта подставляется
// из неё и правится, аккаунт сразу привязан к карточке.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import type { AccessCandidate } from "@/lib/team/access-candidates";

const grantEmployeeAccess = vi.fn(async (...a: unknown[]) => (void a, { ok: true, invited: true }));
vi.mock("@/lib/actions/team", () => ({
  grantEmployeeAccess: (...a: unknown[]) => grantEmployeeAccess(...a),
  addLinkedTeamMember: vi.fn(),
}));

const { AddAccountForm } = await import("./add-account-form");
const ru = messagesFor("ru");
const wrap = (node: React.ReactNode) => render(<I18nProvider locale="ru" messages={ru}>{node}</I18nProvider>);
const open = () => fireEvent.click(screen.getByRole("button", { name: `＋ ${ru.addAccount}` }));
const submitBtn = () => screen.getByRole("button", { name: ru.addAccount });

const ana: AccessCandidate = { id: "e1", name: "Ana Pop", email: "ana@example.test", employeeCode: "17", organizationId: "d2" };
const depots = [
  { id: "d1", name: "Köln", isHead: true, federal_state: null },
  { id: "d2", name: "Bonn", isHead: false, federal_state: null },
];

afterEach(() => {
  cleanup();
  grantEmployeeAccess.mockClear();
});

describe("AddAccountForm: только из сотрудников", () => {
  it("полей «Имя» и свободной почты нет; ссылка завести карточку есть", () => {
    wrap(<AddAccountForm viewerIsOwner={false} employeeCandidates={[ana]} />);
    open();
    expect(screen.queryByPlaceholderText(ru.accountName)).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: ru.accountEmail })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: ru.teamPickEmployeeCreateCard })).toHaveAttribute("href", "/employees/new");
    expect(submitBtn()).toBeDisabled();
  });

  it("пусто — текст «все с доступом», кнопка выключена", () => {
    wrap(<AddAccountForm viewerIsOwner={false} employeeCandidates={[]} />);
    open();
    expect(screen.getByText(ru.teamPickEmployeeEmpty)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: ru.teamPickEmployeeCreateCard })).toBeInTheDocument();
    expect(submitBtn()).toBeDisabled();
  });

  it("нет права видеть сотрудников — так и сказано, без «все с доступом» и без ссылки завести карточку", () => {
    wrap(<AddAccountForm viewerIsOwner={false} employeeCandidates={[]} employeesHidden />);
    open();
    expect(screen.getByText(ru.teamPickEmployeeNoRight)).toBeInTheDocument();
    expect(screen.queryByText(ru.teamPickEmployeeEmpty)).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: ru.teamPickEmployeeCreateCard })).not.toBeInTheDocument();
    expect(submitBtn()).toBeDisabled();
  });

  it("список не прочитался — так и сказано, а не «все с доступом»", () => {
    wrap(<AddAccountForm viewerIsOwner={false} employeeCandidates={null} />);
    open();
    expect(screen.getByText(ru.teamPickEmployeeFailed)).toBeInTheDocument();
    expect(screen.queryByText(ru.teamPickEmployeeEmpty)).not.toBeInTheDocument();
  });

  it("выбор сотрудника подставляет почту и депо карточки; уходит employeeId", async () => {
    wrap(<AddAccountForm viewerIsOwner={false} employeeCandidates={[ana]} depots={depots} currentDepotId="d1" />);
    open();
    fireEvent.focus(screen.getByPlaceholderText(ru.teamPickEmployee));
    fireEvent.click(screen.getByRole("button", { name: /Ana Pop/ }));
    const email = screen.getByRole("textbox", { name: ru.accountEmail });
    expect(email).toHaveValue("ana@example.test");
    fireEvent.change(email, { target: { value: "ana.private@example.test" } });
    expect(submitBtn()).toBeEnabled();
    fireEvent.click(submitBtn());
    await waitFor(() => expect(grantEmployeeAccess).toHaveBeenCalledTimes(1));
    expect(grantEmployeeAccess.mock.calls[0][0]).toMatchObject({
      employeeId: "e1",
      email: "ana.private@example.test",
      depotIds: ["d2"],
    });
    expect(await screen.findByText(ru.inviteSent.replace("{email}", "ana.private@example.test"))).toBeInTheDocument();
  });
});
