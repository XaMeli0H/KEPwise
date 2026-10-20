// Профиль → «Чат: скрытое»: пусто / вернуть человека / сообщение с датой.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const list = vi.fn();
const unmute = vi.fn();
const unhide = vi.fn();
vi.mock("@/lib/actions/chat-moderation", () => ({
  listChatModeration: () => list(),
  unmuteChatUser: (id: string) => unmute(id),
  unhideReportedMessage: (id: string) => unhide(id),
}));

import { ChatModerationSection } from "./chat-moderation-section";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("ChatModerationSection", () => {
  it("пустой ответ — текст пустого состояния", async () => {
    list.mockResolvedValue({ muted: [], hidden: [] });
    render(<ChatModerationSection timezone="Europe/Berlin" />);
    expect(await screen.findByText("chatModerationEmpty")).toBeInTheDocument();
  });

  it("«Показать снова» зовёт unmuteChatUser и убирает строку", async () => {
    list.mockResolvedValue({ muted: [{ userId: "b", name: "Боб" }], hidden: [] });
    unmute.mockResolvedValue({ ok: true });
    render(<ChatModerationSection timezone="Europe/Berlin" />);
    expect(await screen.findByText("Боб")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "chatShowAgain" }));
    await waitFor(() => expect(unmute).toHaveBeenCalledWith("b"));
    await waitFor(() => expect(screen.queryByText("Боб")).not.toBeInTheDocument());
  });

  it("скрытое сообщение: выдержка и дата; возврат зовёт unhideReportedMessage", async () => {
    list.mockResolvedValue({
      muted: [],
      hidden: [{ messageId: "m1", authorName: "", createdAt: "2026-10-15T10:00:00Z", excerpt: "Привет всем" }],
    });
    unhide.mockResolvedValue({ ok: true });
    render(<ChatModerationSection timezone="Europe/Berlin" />);
    expect(await screen.findByText(/Привет всем/)).toBeInTheDocument();
    expect(screen.getByText(/15\.10\.2026|2026/)).toBeInTheDocument();
    expect(screen.getByText(/chatFormerMember/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "chatShowAgain" }));
    await waitFor(() => expect(unhide).toHaveBeenCalledWith("m1"));
    await waitFor(() => expect(screen.queryByText(/Привет всем/)).not.toBeInTheDocument());
  });

  it("строки уже нет (errRecordGone) — строка убирается без ошибки", async () => {
    const { ActionError } = await import("@/lib/actions/action-error");
    list.mockResolvedValue({ muted: [{ userId: "b", name: "Боб" }], hidden: [] });
    unmute.mockRejectedValue(new ActionError("errRecordGone"));
    render(<ChatModerationSection timezone="Europe/Berlin" />);
    expect(await screen.findByText("Боб")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "chatShowAgain" }));
    await waitFor(() => expect(screen.queryByText("Боб")).not.toBeInTheDocument());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("другая ошибка — строка остаётся, причина показана", async () => {
    const { ActionError } = await import("@/lib/actions/action-error");
    list.mockResolvedValue({ muted: [{ userId: "b", name: "Боб" }], hidden: [] });
    unmute.mockRejectedValue(new ActionError("errNoRightsHere"));
    render(<ChatModerationSection timezone="Europe/Berlin" />);
    fireEvent.click(await screen.findByRole("button", { name: "chatShowAgain" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByText("Боб")).toBeInTheDocument();
  });

  it("пустая выдержка не рисует пустую строку", async () => {
    list.mockResolvedValue({
      muted: [],
      hidden: [{ messageId: "m1", authorName: "Пётр", createdAt: "2026-10-15T10:00:00Z", excerpt: "" }],
    });
    const { container } = render(<ChatModerationSection timezone="Europe/Berlin" />);
    expect(await screen.findByText(/Пётр/)).toBeInTheDocument();
    expect(container.querySelectorAll("li > span > span")).toHaveLength(1);
  });
});
