// Почта входа сотрудника в «Команде и правах» (решение владельца 13.11.2026): админ фирмы
// меняет её только тому, кто ещё ни разу не входил. Экран не должен обещать поле, на
// котором сервер откажет, — и должен сказать, что делать вместо этого.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import type { OrganizationMember } from "@/types/database";

const changeMemberEmail = vi.fn<(...a: unknown[]) => Promise<{ ok: boolean; error?: string; invited?: boolean }>>();
vi.mock("@/lib/actions/team", () => ({
  updateMemberAccess: vi.fn(),
  setMemberActive: vi.fn(),
  resendMemberInvite: vi.fn(),
  resetMemberTwoFa: vi.fn(),
  changeMemberEmail: (...a: unknown[]) => changeMemberEmail(...a),
  deleteMember: vi.fn(),
  grantEmployeeAccess: vi.fn(),
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/settings/team", useRouter: () => ({ refresh: () => {} }) }));

const { MemberAccessForm } = await import("./member-access-form");
const ru = messagesFor("ru");
const wrap = (node: React.ReactNode) => render(<I18nProvider locale="ru" messages={ru}>{node}</I18nProvider>);

const member: OrganizationMember = {
  id: "m1",
  organization_id: "o1",
  user_id: "u1",
  is_owner: false,
  module_access: { fleet: "view" },
  ai_model: null,
  is_active: true,
  created_at: "2026-09-01",
};

const emailInput = () => screen.queryByDisplayValue("ana@firma.de");

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("почта входа сотрудника: поле только для того, кто ещё не входил", () => {
  it("человек уже входил — поля нет, адрес виден, под ним сказано, что делать", () => {
    wrap(
      <MemberAccessForm member={member} viewerIsOwner={false} viewerIsAdmin email="ana@firma.de" inviteAccepted emailState="self" />,
    );
    expect(emailInput()).toBeNull();
    expect(screen.getByText(/ana@firma\.de/)).toBeTruthy();
    expect(screen.getByText(ru.memberEmailSelfHint)).toBeTruthy();
  });

  it("Auth не ответил — поля нет, и экран НЕ утверждает, что человек уже входил", () => {
    wrap(<MemberAccessForm member={member} viewerIsOwner={false} viewerIsAdmin email="ana@firma.de" inviteAccepted />);
    expect(emailInput()).toBeNull();
    expect(screen.queryByText(ru.memberEmailSelfHint)).toBeNull();
  });

  it("не входил ни разу — админ видит поле, строки «меняет сам» нет", () => {
    wrap(
      <MemberAccessForm
        member={member}
        viewerIsOwner={false}
        viewerIsAdmin
        email="ana@firma.de"
        inviteAccepted={false}
        emailState="editable"
      />,
    );
    expect(emailInput()).toBeTruthy();
    expect(screen.queryByText(ru.memberEmailSelfHint)).toBeNull();
  });

  it("не админ поля не видит и при непринятом приглашении; строки для админа тоже нет", () => {
    wrap(
      <MemberAccessForm member={member} viewerIsOwner={false} email="ana@firma.de" inviteAccepted={false} emailState="editable" />,
    );
    expect(emailInput()).toBeNull();
    expect(screen.queryByText(ru.memberEmailSelfHint)).toBeNull();
  });

  it("после смены адреса непринятого приглашения экран говорит, что письмо ушло на новый адрес", async () => {
    changeMemberEmail.mockResolvedValue({ ok: true, invited: true });
    wrap(
      <MemberAccessForm
        member={member}
        viewerIsOwner={false}
        viewerIsAdmin
        email="ana@firma.de"
        inviteAccepted={false}
        emailState="editable"
      />,
    );
    fireEvent.change(emailInput()!, { target: { value: "anna@firma.de" } });
    fireEvent.click(screen.getByRole("button", { name: ru.save }));
    const line = await screen.findByText(ru.memberEmailInviteSent);
    expect(line.className).toContain("text-success");
    expect(changeMemberEmail).toHaveBeenCalledWith("m1", "anna@firma.de");
  });

  it("письмо не ушло — экран не молчит, а называет кнопку повтора", async () => {
    changeMemberEmail.mockResolvedValue({ ok: true, invited: false });
    wrap(
      <MemberAccessForm
        member={member}
        viewerIsOwner={false}
        viewerIsAdmin
        email="ana@firma.de"
        inviteAccepted={false}
        emailState="editable"
      />,
    );
    fireEvent.change(emailInput()!, { target: { value: "anna@firma.de" } });
    fireEvent.click(screen.getByRole("button", { name: ru.save }));
    const line = await screen.findByText(ru.memberEmailInviteFailed);
    // Адрес сменён, письмо не ушло: это не успех — строка не зелёная.
    expect(line.className).toContain("text-warning");
    expect(line.className).not.toContain("text-success");
  });

  it("сервер отказал (человек успел войти) — причина показана словами", async () => {
    changeMemberEmail.mockResolvedValue({ ok: false, error: "errMemberEmailSelfOnly" });
    wrap(
      <MemberAccessForm
        member={member}
        viewerIsOwner={false}
        viewerIsAdmin
        email="ana@firma.de"
        inviteAccepted={false}
        emailState="editable"
      />,
    );
    fireEvent.change(emailInput()!, { target: { value: "anna@firma.de" } });
    fireEvent.click(screen.getByRole("button", { name: ru.save }));
    await waitFor(() => expect(screen.getByText(ru.errMemberEmailSelfOnly)).toBeTruthy());
  });
});
