// «Выдать все права» / «Снять все» и стартовый ИИ в приглашении (QA 28.09):
//  дефект 4 — у существующего члена каждое изменение сохраняется сразу, поэтому
//    кнопки разом сначала спрашивают, после сохранения дают «Отменить» с прежними
//    уровнями, а ключ ИИ-ассистента не трогают вовсе;
//  дефект 9 — выдающий без ИИ приглашает с «ИИ-ассистент: выключен», иначе
//    сервер гарантированно отказывал.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import type { ModuleAccess, OrganizationMember } from "@/types/database";

const updateMemberAccess = vi.fn(async (...a: unknown[]) => void a);
vi.mock("@/lib/actions/team", () => ({
  updateMemberAccess: (...a: unknown[]) => updateMemberAccess(...a),
  setMemberActive: vi.fn(),
  resendMemberInvite: vi.fn(),
  resetMemberTwoFa: vi.fn(),
  changeMemberEmail: vi.fn(),
  deleteMember: vi.fn(),
  grantEmployeeAccess: vi.fn(),
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/settings/team", useRouter: () => ({ refresh: () => {} }) }));

const { MemberAccessForm } = await import("./member-access-form");
const { AddAccountForm } = await import("./add-account-form");
const ru = messagesFor("ru");
const wrap = (node: React.ReactNode) => render(<I18nProvider locale="ru" messages={ru}>{node}</I18nProvider>);

const before: ModuleAccess = { fleet: "view", hr: "edit", ai: "none" };
const member = (access: ModuleAccess): OrganizationMember => ({
  id: "m1",
  organization_id: "o1",
  user_id: "u1",
  is_owner: false,
  module_access: access,
  ai_model: null,
  is_active: true,
  created_at: "2026-09-01",
});

// «Отменить» появляется в конце сохранения, пока переход ещё идёт (кнопка
// выключена) — жмём, когда она доступна.
async function undoWhenReady() {
  const btn = await screen.findByRole("button", { name: ru.accessBulkUndo });
  await waitFor(() => expect(btn).toBeEnabled());
  return btn;
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("дефект 4: кнопки разом у существующего члена", () => {
  it("«Выдать все права» без подтверждения ничего не сохраняет", async () => {
    wrap(<MemberAccessForm member={member(before)} viewerIsOwner={false} inviteAccepted />);
    fireEvent.click(screen.getByRole("button", { name: ru.accessGrantAll }));
    expect(await screen.findByText(ru.accessGrantAllConfirm)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: ru.cancel }));
    await waitFor(() => expect(screen.queryByText(ru.accessGrantAllConfirm)).not.toBeInTheDocument());
    expect(updateMemberAccess).not.toHaveBeenCalled();
  });

  it("после подтверждения — сохраняет, ИИ не трогает, «Отменить» возвращает прежний набор", async () => {
    wrap(<MemberAccessForm member={member(before)} viewerIsOwner={false} inviteAccepted />);
    fireEvent.click(screen.getByRole("button", { name: ru.accessGrantAll }));
    fireEvent.click(await screen.findByRole("button", { name: ru.confirm }));
    await waitFor(() => expect(updateMemberAccess).toHaveBeenCalledTimes(1));
    const saved = updateMemberAccess.mock.calls[0][1] as ModuleAccess;
    expect(saved.ai).toBe("none");
    expect(saved.fleet).toBe("edit");
    // Решение владельца 30.09: «все права» — это и Marktzugang.
    expect(saved.marktzugang).toBe("edit");

    fireEvent.click(await undoWhenReady());
    await waitFor(() => expect(updateMemberAccess).toHaveBeenCalledTimes(2));
    expect(updateMemberAccess.mock.calls[1][1]).toEqual(before);
    await waitFor(() => expect(screen.queryByRole("button", { name: ru.accessBulkUndo })).not.toBeInTheDocument());
  });

  it("«Снять все» тоже спрашивает и тоже отменяется", async () => {
    wrap(<MemberAccessForm member={member(before)} viewerIsOwner={false} inviteAccepted />);
    fireEvent.click(screen.getByRole("button", { name: ru.accessClearAll }));
    expect(await screen.findByText(ru.accessClearAllConfirm)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: ru.confirm }));
    await waitFor(() => expect(updateMemberAccess).toHaveBeenCalledTimes(1));
    expect(updateMemberAccess.mock.calls[0][1]).toEqual({ ai: "none" });
    fireEvent.click(await undoWhenReady());
    await waitFor(() => expect(updateMemberAccess.mock.calls[1][1]).toEqual(before));
  });

  it("отказ сервера — «Отменить» не появляется", async () => {
    updateMemberAccess.mockRejectedValueOnce(new Error("errGrantTooMuch"));
    wrap(<MemberAccessForm member={member(before)} viewerIsOwner={false} inviteAccepted />);
    fireEvent.click(screen.getByRole("button", { name: ru.accessGrantAll }));
    fireEvent.click(await screen.findByRole("button", { name: ru.confirm }));
    expect(await screen.findByText(ru.errGrantTooMuch)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: ru.accessBulkUndo })).not.toBeInTheDocument();
  });

  it("у включённого ИИ «Выдать все права» не выключает и не добавляет ключ ai", async () => {
    wrap(<MemberAccessForm member={member({ fleet: "view" })} viewerIsOwner={false} inviteAccepted />);
    fireEvent.click(screen.getByRole("button", { name: ru.accessGrantAll }));
    fireEvent.click(await screen.findByRole("button", { name: ru.confirm }));
    await waitFor(() => expect(updateMemberAccess).toHaveBeenCalledTimes(1));
    expect("ai" in (updateMemberAccess.mock.calls[0][1] as ModuleAccess)).toBe(false);
  });
});

describe("приглашение: без подтверждения, ИИ по потолку выдающего", () => {
  const open = () => fireEvent.click(screen.getByRole("button", { name: `＋ ${ru.addAccount}` }));

  it("у выдающего ИИ выключен — новый человек стартует с «выключен»", () => {
    wrap(<AddAccountForm viewerIsOwner={false} grantCeiling={{ fleet: "edit", team: "edit", ai: "none" }} />);
    open();
    const ai = screen.getByRole("radiogroup", { name: ru.aiAccessLabel });
    expect(within(ai).getByRole("radio", { checked: true })).toHaveTextContent(ru.aiAccessOff);
  });

  it("у админа — ИИ включён, как раньше", () => {
    wrap(<AddAccountForm viewerIsOwner={false} grantCeiling={null} />);
    open();
    const ai = screen.getByRole("radiogroup", { name: ru.aiAccessLabel });
    expect(within(ai).getByRole("radio", { checked: true })).toHaveTextContent(ru.aiAccessOn);
  });

  it("«Выдать все права» в приглашении не спрашивает подтверждения", () => {
    wrap(<AddAccountForm viewerIsOwner={false} grantCeiling={null} />);
    open();
    fireEvent.click(screen.getByRole("button", { name: ru.accessGrantAll }));
    expect(screen.queryByText(ru.accessGrantAllConfirm)).not.toBeInTheDocument();
  });
});
