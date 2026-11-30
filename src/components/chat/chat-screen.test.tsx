// Экран чата и модерация (274; спек § 8): меню открывается и в read_only фирме,
// если на сообщение можно пожаловаться; скрытые автор и сообщения не попадают в
// ленту с первой же страницы.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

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
const dl = vi.hoisted(() => ({
  openSigned: vi.fn(async () => true),
  openSignedAfter: vi.fn(async () => true),
}));
vi.mock("@/lib/download/client", () => ({ ...dl, gestureStart: () => 7 }));

import { ChatScreen, menuEnabled } from "./chat-screen";
import { chatClient } from "@/lib/chat/live-client";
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

describe("ChatScreen подпись файла", () => {
  const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";
  const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36";

  function withFile(): ChatFeedMessage {
    return {
      ...msg("m1", "a", "см. файл"),
      company_chat_attachments: [
        { id: "a1", message_id: "m1", kind: "file", storage_path: "c1/x.pdf", file_name: "Rechnung.pdf", size_bytes: 1200, width: null, height: null },
      ],
    } as unknown as ChatFeedMessage;
  }

  function show() {
    render(
      <ChatScreen
        companyId="c1"
        companyName="Firma"
        userId="me"
        isAdmin={false}
        canWrite
        timezone="Europe/Berlin"
        initial={[withFile()]}
        hasMore={false}
        imageUrls={{}}
        directory={{ members: [{ id: "a", name: "Anna", orgs: [], role: null }], locations: [] }}
        lastReadAt={null}
        horizon={null}
        noAccountCount={null}
        moderation={{ mutedAuthors: [], hiddenMessages: [] }}
        isDemo={false}
      />,
    );
  }

  // Не unstubAllGlobals: он снял бы и заглушку IntersectionObserver из beforeAll.
  const realNavigator = globalThis.navigator;
  afterEach(() => vi.stubGlobal("navigator", realNavigator));

  it("на ПК — прежняя «Скачать»", () => {
    vi.stubGlobal("navigator", { userAgent: WINDOWS, maxTouchPoints: 0 });
    show();
    expect(screen.getByText(/chatDownload/)).toBeInTheDocument();
    expect(screen.queryByText(/docOpenFile/)).toBeNull();
  });

  it("на телефоне — «Открыть»", () => {
    vi.stubGlobal("navigator", { userAgent: IPHONE, maxTouchPoints: 5 });
    show();
    expect(screen.getByText(/docOpenFile/)).toBeInTheDocument();
    expect(screen.queryByText(/chatDownload/)).toBeNull();
  });

  /** Хранилище чата: подпись ссылки ждёт, пока тест не скажет. */
  function storage() {
    let sign!: (url: string | null) => void;
    const createSignedUrl = vi.fn(
      () => new Promise<{ data: { signedUrl: string } | null }>((r) => (sign = (url) => r({ data: url ? { signedUrl: url } : null }))),
    );
    vi.mocked(chatClient).mockImplementation(async () =>
      ({
        rpc: vi.fn(async () => ({ data: [], error: null })),
        storage: { from: () => ({ createSignedUrl, createSignedUrls: vi.fn(async () => ({ data: [] })) }) },
      }) as never,
    );
    return { createSignedUrl, sign: (url: string | null) => sign(url) };
  }

  it("телефон: нажатие сразу открывает просмотр, ссылку подписываем уже в нём (QA U1)", async () => {
    vi.stubGlobal("navigator", { userAgent: IPHONE, maxTouchPoints: 5 });
    dl.openSignedAfter.mockClear();
    dl.openSigned.mockClear();
    const s = storage();
    show();
    fireEvent.click(screen.getByRole("button", { name: /Rechnung\.pdf/ }));
    // В том же нажатии, до подписи ссылки
    expect(dl.openSignedAfter).toHaveBeenCalledTimes(1);
    expect(dl.openSignedAfter).toHaveBeenCalledWith("Rechnung.pdf", 7, expect.any(Function));
    const getUrl = (dl.openSignedAfter.mock.calls[0] as unknown[])[2] as () => Promise<unknown>;
    const link = getUrl();
    await waitFor(() => expect(s.createSignedUrl).toHaveBeenCalledWith("c1/x.pdf", 60, { download: "Rechnung.pdf" }));
    s.sign("https://x.supabase.co/storage/v1/object/sign/chat/c1/x.pdf?token=1");
    await expect(link).resolves.toEqual({ url: "https://x.supabase.co/storage/v1/object/sign/chat/c1/x.pdf?token=1", name: "Rechnung.pdf" });
    expect(dl.openSigned).not.toHaveBeenCalled();
  });

  it("ПК: как было — подпись ссылки, затем загрузка (openSigned = downloadSigned)", async () => {
    vi.stubGlobal("navigator", { userAgent: WINDOWS, maxTouchPoints: 0 });
    dl.openSignedAfter.mockClear();
    dl.openSigned.mockClear();
    const s = storage();
    show();
    fireEvent.click(screen.getByRole("button", { name: /Rechnung\.pdf/ }));
    await waitFor(() => expect(s.createSignedUrl).toHaveBeenCalledWith("c1/x.pdf", 60, { download: "Rechnung.pdf" }));
    s.sign("https://x.supabase.co/storage/v1/object/sign/chat/c1/x.pdf?token=1");
    await waitFor(() =>
      expect(dl.openSigned).toHaveBeenCalledWith("https://x.supabase.co/storage/v1/object/sign/chat/c1/x.pdf?token=1", "Rechnung.pdf"),
    );
    expect(dl.openSignedAfter).not.toHaveBeenCalled();
  });
});
