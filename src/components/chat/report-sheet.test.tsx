// Шторка жалобы на сообщение (274; спек § 8): пять причин одним нажатием,
// необязательный комментарий до 1000 знаков, «Отправить» только с причиной.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/lib/actions/chat-moderation", () => ({
  reportChatMessage: vi.fn(async () => ({ ok: true })),
  muteChatUser: vi.fn(),
}));

import { ReportSheet } from "./report-sheet";
import { reportChatMessage } from "@/lib/actions/chat-moderation";
import { REPORT_COMMENT_MAX, REPORT_REASON_KEYS } from "@/lib/chat/moderation";
import type { ChatFeedMessage } from "@/lib/chat/feed";

const msg = {
  id: "m1",
  author_id: "b",
  body: "Грубость\nвторая строка",
  created_at: "2026-10-20T08:00:00Z",
  deleted_at: null,
} as unknown as ChatFeedMessage;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("ReportSheet", () => {
  it("рисует пять причин и не отправляет без выбора", () => {
    render(<ReportSheet message={msg} onClose={() => {}} onSent={() => {}} />);
    for (const key of Object.values(REPORT_REASON_KEYS)) expect(screen.getByText(key)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "chatReportSend" })).toBeDisabled();
  });

  it("с причиной и комментарием зовёт действие и onSent", async () => {
    const onSent = vi.fn();
    render(<ReportSheet message={msg} onClose={() => {}} onSent={onSent} />);
    fireEvent.click(screen.getByText("chatReportReasonSpam"));
    fireEvent.change(screen.getByPlaceholderText("chatReportCommentPlaceholder"), { target: { value: "реклама" } });
    const send = screen.getByRole("button", { name: "chatReportSend" });
    expect(send).not.toBeDisabled();
    await act(async () => {
      fireEvent.click(send);
    });
    expect(reportChatMessage).toHaveBeenCalledWith({ messageId: "m1", reason: "spam", comment: "реклама" });
    expect(onSent).toHaveBeenCalled();
  });

  it("комментарий длиннее 1000 режется, счётчик показывает предел", () => {
    render(<ReportSheet message={msg} onClose={() => {}} onSent={() => {}} />);
    const box = screen.getByPlaceholderText("chatReportCommentPlaceholder") as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "x".repeat(REPORT_COMMENT_MAX + 50) } });
    expect(box.value.length).toBe(REPORT_COMMENT_MAX);
    expect(screen.getByText(`${REPORT_COMMENT_MAX}/${REPORT_COMMENT_MAX}`)).toBeInTheDocument();
  });

  it("отказ действия остаётся в шторке текстом, onSent не зовётся", async () => {
    vi.mocked(reportChatMessage).mockRejectedValueOnce(Object.assign(new Error("x"), { digest: "chatReportLimit" }));
    const onSent = vi.fn();
    render(<ReportSheet message={msg} onClose={() => {}} onSent={onSent} />);
    fireEvent.click(screen.getByText("chatReportReasonAbuse"));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "chatReportSend" }));
    });
    expect(onSent).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });
});
