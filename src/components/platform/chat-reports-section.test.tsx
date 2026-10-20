// Кабинет платформы: жалобы на сообщения чата (274, спек § 8 «Кабинет»).
// Пусто → «Жалоб нет»; неразобранные сверху; сообщение уже стёрто — кнопки
// удаления нет; автор стёрт по ст. 17 — так и сказано; «Открыть чат» только при
// открытом доступе поддержки; подтверждение перед удалением.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import type { ChatReport } from "@/types/database";

const deleteReportedMessage = vi.fn(async () => ({ ok: true as const, alreadyDeleted: false }));
const markChatReportHandled = vi.fn(async () => {});
vi.mock("@/lib/actions/platform", () => ({
  deleteReportedMessage: (...a: unknown[]) => deleteReportedMessage(...(a as [])),
  markChatReportHandled: (...a: unknown[]) => markChatReportHandled(...(a as [])),
  setActiveOrg: vi.fn(async () => ({ ok: true })),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

const { ChatReportsSection } = await import("./chat-reports-section");
const ru = messagesFor("ru");

type Row = ChatReport & { messageAlive: boolean };
const report = (over: Partial<Row> = {}): Row => ({
  id: "r1",
  organization_id: "org-1",
  message_id: "m1",
  reporter_id: "u-rep",
  reporter_name: "Иван Репортёр",
  author_id: "u-auth",
  author_name: "Пётр Автор",
  reason: "abuse",
  comment: null,
  body_snapshot: "плохое сообщение",
  attachment_count: 0,
  hidden: true,
  handled_at: null,
  handled_by: null,
  created_at: "2026-10-20T10:00:00.000Z",
  messageAlive: true,
  ...over,
});

function show(props: Partial<Parameters<typeof ChatReportsSection>[0]> = {}) {
  return render(
    <I18nProvider locale="ru" messages={ru}>
      <ChatReportsSection
        reports={[]}
        orgNames={{ "org-1": "Falsche GmbH" }}
        emails={{ "u-rep": "rep@example.com", "u-auth": "auth@example.com" }}
        supportOpen={{}}
        demoOrgIds={[]}
        timezone="Europe/Berlin"
        {...props}
      />
    </I18nProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("ChatReportsSection", () => {
  it("пустой список — «Жалоб нет»", () => {
    show();
    expect(screen.getByText(ru.chatReportsEmpty)).toBeTruthy();
  });

  it("неразобранная жалоба идёт раньше разобранной", () => {
    show({
      reports: [
        report({ id: "done", body_snapshot: "разобранное", handled_at: "2026-10-20T12:00:00.000Z" }),
        report({ id: "open", body_snapshot: "свежее" }),
      ],
    });
    const items = screen.getAllByRole("listitem");
    expect(items[0].textContent).toContain("свежее");
    expect(items[1].textContent).toContain("разобранное");
    expect(within(items[1]).getByRole("button", { name: ru.chatReportUnhandle })).toBeTruthy();
    expect(within(items[0]).getByRole("button", { name: ru.markHandled })).toBeTruthy();
  });

  it("сообщение уже стёрто — нет кнопки удаления, видно «уже удалено»", () => {
    show({ reports: [report({ messageAlive: false, message_id: null })] });
    expect(screen.queryByRole("button", { name: ru.chatReportDelete })).toBeNull();
    expect(screen.getByText(ru.chatReportMessageGone)).toBeTruthy();
    expect(screen.queryByText(ru.chatReportMessageAlive)).toBeNull();
  });

  it("сообщение живо — «В чате»", () => {
    show({ reports: [report()] });
    expect(screen.getByText(ru.chatReportMessageAlive)).toBeTruthy();
    expect(screen.queryByText(ru.chatReportMessageGone)).toBeNull();
  });

  it("отмена подтверждения — сообщение не удаляется", async () => {
    show({ reports: [report()] });
    fireEvent.click(screen.getByRole("button", { name: ru.chatReportDelete }));
    expect(screen.getByText(ru.chatReportDeleteConfirm)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: ru.cancel }));
    await waitFor(() => expect(screen.queryByText(ru.chatReportDeleteConfirm)).toBeNull());
    expect(deleteReportedMessage).not.toHaveBeenCalled();
  });

  it("время — поясом фирмы жалобы", () => {
    show({
      reports: [report({ created_at: "2026-10-20T10:00:00.000Z" })],
      timezoneByOrg: { "org-1": "America/New_York" },
      timezone: "Europe/Berlin",
    });
    expect(screen.getByRole("listitem").textContent).toContain("06:00");
    expect(screen.getByRole("listitem").textContent).not.toContain("12:00");
  });

  it("автор стёрт по ст. 17 — «Автор стёрт», почты нет", () => {
    show({ reports: [report({ author_id: null, author_name: null })] });
    expect(screen.getByText(ru.chatReportAuthorErased)).toBeTruthy();
    expect(screen.queryByText(/auth@example.com/)).toBeNull();
    expect(screen.getByText(/rep@example.com/)).toBeTruthy();
  });

  it("удаление — только после подтверждения", async () => {
    show({ reports: [report()] });
    fireEvent.click(screen.getByRole("button", { name: ru.chatReportDelete }));
    expect(screen.getByText(ru.chatReportDeleteConfirm)).toBeTruthy();
    expect(deleteReportedMessage).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: ru.confirm }));
    await waitFor(() => expect(deleteReportedMessage).toHaveBeenCalledWith("r1"));
  });

  it("«Разобрано» вызывает действие с обратным флагом", async () => {
    show({ reports: [report()] });
    fireEvent.click(screen.getByRole("button", { name: ru.markHandled }));
    await waitFor(() => expect(markChatReportHandled).toHaveBeenCalledWith("r1", true));
  });

  it("«Вернуть» у разобранной — снимает отметку", async () => {
    show({ reports: [report({ handled_at: "2026-10-20T12:00:00.000Z" })] });
    fireEvent.click(screen.getByRole("button", { name: ru.chatReportUnhandle }));
    await waitFor(() => expect(markChatReportHandled).toHaveBeenCalledWith("r1", false));
  });

  it("«Открыть чат фирмы» — только при открытом доступе поддержки", () => {
    show({ reports: [report()] });
    expect(screen.queryByRole("button", { name: ru.chatReportOpenChat })).toBeNull();
    cleanup();
    show({ reports: [report()], supportOpen: { "org-1": true } });
    expect(screen.getByRole("button", { name: ru.chatReportOpenChat })).toBeTruthy();
  });

  it("демо-фирма — «Письмо не отправлялось»; причина и вложения видны", () => {
    show({ reports: [report({ attachment_count: 2, reason: "spam" })], demoOrgIds: ["org-1"] });
    expect(screen.getByText(ru.chatReportNoEmail)).toBeTruthy();
    expect(screen.getByText(ru.chatReportReasonSpam)).toBeTruthy();
    expect(screen.getByText(ru.chatReportAttachments.replace("{n}", "2"))).toBeTruthy();
  });
});
