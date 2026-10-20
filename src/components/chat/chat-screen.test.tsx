// Экран чата и модерация (274; спек § 8): меню открывается и в read_only фирме,
// если на сообщение можно пожаловаться; скрытые автор и сообщения не попадают в
// ленту с первой же страницы.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("@/lib/actions/chat", () => ({
  deleteChatMessage: vi.fn(),
  discardChatUpload: vi.fn(),
  editChatMessage: vi.fn(),
  eraseChatUser: vi.fn(),
  sendChatMessage: vi.fn(),
  toggleChatReaction: vi.fn(),
}));
vi.mock("@/lib/actions/chat-moderation", () => ({ reportChatMessage: vi.fn(), muteChatUser: vi.fn() }));
const PRESENCE = { online: [], seen: {} };
vi.mock("@/lib/chat/live-client", () => ({
  chatClient: vi.fn(async () => ({ rpc: vi.fn(async () => ({ data: [], error: null })) })),
  clearUnread: vi.fn(),
  presenceSnapshot: () => PRESENCE,
  subscribeChat: () => () => {},
  subscribePresence: () => () => {},
}));
vi.mock("./chat-push", () => ({
  ChatPushCard: () => null,
  ChatSwitchedBanner: () => null,
  useChatViewingPulse: () => {},
}));

import { ChatScreen, menuEnabled } from "./chat-screen";
import type { ChatFeedMessage } from "@/lib/chat/feed";

beforeAll(() => {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  Element.prototype.scrollTo = () => {};
  Element.prototype.scrollIntoView = () => {};
});

afterEach(cleanup);

function msg(id: string, author: string, body: string): ChatFeedMessage {
  return {
    id,
    organization_id: "c1",
    author_id: author,
    body,
    created_at: `2026-10-20T08:0${id.length}:00Z`,
    edited_at: null,
    deleted_at: null,
    deleted_by: null,
    client_id: null,
    posted_from_org_id: null,
    company_chat_attachments: [],
    company_chat_reactions: [],
  } as unknown as ChatFeedMessage;
}

describe("menuEnabled", () => {
  const now = Date.parse("2026-10-20T09:00:00Z");
  const m = msg("m1", "b", "x");
  it("read_only: меню есть, если можно пожаловаться", () => {
    expect(menuEnabled(m, { canWrite: false, userId: "me", isAdmin: false, now, canReport: true })).toBe(true);
  });
  it("read_only и жаловаться нельзя — меню нет", () => {
    expect(menuEnabled(m, { canWrite: false, userId: "me", isAdmin: false, now, canReport: false })).toBe(false);
  });
  it("с правом записи — как раньше", () => {
    expect(menuEnabled(m, { canWrite: true, userId: "me", isAdmin: false, now, canReport: false })).toBe(true);
  });
});

describe("ChatScreen модерация первой страницы", () => {
  it("сообщения скрытого автора и скрытые жалобой не показаны", () => {
    render(
      <ChatScreen
        companyId="c1"
        companyName="Firma"
        userId="me"
        isAdmin={false}
        canWrite
        timezone="Europe/Berlin"
        initial={[msg("m1", "a", "видно всем"), msg("m22", "b", "текст скрытого"), msg("m333", "a", "спрятано жалобой")]}
        hasMore={false}
        imageUrls={{}}
        directory={{ members: [{ id: "a", name: "Anna", orgs: [], role: null }, { id: "b", name: "Bob", orgs: [], role: null }], locations: [] }}
        lastReadAt={null}
        horizon={null}
        noAccountCount={null}
        moderation={{ mutedAuthors: ["b"], hiddenMessages: ["m333"] }}
        isDemo={false}
      />,
    );
    expect(screen.getByText("видно всем")).toBeInTheDocument();
    expect(screen.queryByText("текст скрытого")).toBeNull();
    expect(screen.queryByText("спрятано жалобой")).toBeNull();
  });
});
