// Жалоба на сообщение и «скрыть человека» (274) — второй слой: гард, проверки,
// лимиты, письмо владельцу, удаление платформой. База — подставная.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Res = { data?: unknown; error?: { message: string; code?: string } | null; count?: number | null };
interface Chain {
  client: "user" | "admin";
  table: string;
  ops: [string, ...unknown[]][];
}
type Responder = (c: Chain) => Res | undefined;

const calls: Chain[] = [];
const rpcCalls: { client: "user" | "admin"; name: string; args: unknown }[] = [];
let respond: Responder;
let rpcRespond: (client: "user" | "admin", name: string, args: Record<string, unknown>) => Res;
let session: unknown;
const sendEmail = vi.fn();
const removed: string[][] = [];
const pending: Promise<unknown>[] = [];

function has(c: Chain, op: string, ...args: unknown[]): boolean {
  return c.ops.some(([o, ...a]) => o === op && args.every((v, i) => JSON.stringify(a[i]) === JSON.stringify(v)));
}

function builder(client: "user" | "admin", table: string) {
  const chain: Chain = { client, table, ops: [] };
  calls.push(chain);
  const settle = () => Promise.resolve({ data: null, error: null, count: null, ...(respond(chain) ?? {}) });
  const b: Record<string, unknown> = {};
  for (const op of ["select", "insert", "update", "delete", "eq", "neq", "gt", "gte", "in", "not", "is", "order", "range", "limit"]) {
    b[op] = (...a: unknown[]) => (chain.ops.push([op, ...a]), b);
  }
  b.maybeSingle = () => (chain.ops.push(["maybeSingle"]), settle());
  b.single = () => (chain.ops.push(["single"]), settle());
  b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => settle().then(res, rej);
  return b;
}

function rpcBuilder(client: "user" | "admin", name: string, args: Record<string, unknown>) {
  rpcCalls.push({ client, name, args });
  const settle = () => Promise.resolve({ data: null, error: null, ...rpcRespond(client, name, args) });
  const b: Record<string, unknown> = {
    order: () => b,
    range: () => b,
    then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => settle().then(res, rej),
  };
  return b;
}

vi.mock("next/server", () => ({ after: (fn: () => unknown) => void pending.push(Promise.resolve().then(fn)) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "admin.kepwise.de" }), cookies: async () => ({}) }));
vi.mock("@/lib/auth/session", async () => {
  const guard = await import("@/lib/demo/guard");
  return {
    getSessionContext: async () => session,
    assertNotDemo: guard.assertNotDemo,
    isDemoSession: guard.isDemoSession,
    canWrite: () => true,
  };
});
vi.mock("@/lib/auth/platform-guard", () => ({
  requirePlatform: async () => session,
  requirePlatformRole: async () => session,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (t: string) => builder("user", t),
    rpc: (n: string, a: Record<string, unknown>) => rpcBuilder("user", n, a),
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (t: string) => builder("admin", t),
    rpc: (n: string, a: Record<string, unknown>) => rpcBuilder("admin", n, a),
    auth: {
      admin: {
        getUserById: async (id: string) => ({ data: { user: { id, email: `${id}@firma.de`, confirmed_at: "x" } }, error: null }),
      },
    },
    storage: { from: () => ({ remove: async (p: string[]) => (removed.push(p), { error: null }) }) },
  }),
}));
vi.mock("@/lib/email/send", () => ({ sendEmail: (...a: unknown[]) => sendEmail(...a) }));

import {
  listChatModeration,
  muteChatUser,
  reportChatMessage,
  unhideReportedMessage,
  unmuteChatUser,
} from "@/lib/actions/chat-moderation";
import { deleteReportedMessage, markChatReportHandled } from "@/lib/actions/platform";
import { readChatModeration } from "@/lib/chat/moderation-server";
import { errorCode } from "@/lib/i18n/action-errors";

const COMPANY = "c1";
const U1 = "00000000-0000-4000-8000-000000000001";
const U2 = "00000000-0000-4000-8000-000000000002";
const BOSS = "00000000-0000-4000-8000-00000000000b";
const ADM = "00000000-0000-4000-8000-00000000000a";
const HOST = "00000000-0000-4000-8000-00000000000c";
const GONE = "00000000-0000-4000-8000-00000000000d";
const NOBODY = "00000000-0000-4000-8000-00000000000e";
const M1 = "11111111-1111-4111-8111-111111111111";
const member = {
  userId: U1,
  email: "u1@firma.de",
  profile: { locale: "ru" },
  organization: { id: COMPANY, is_demo: false, timezone: "Europe/Berlin" },
  company: { id: COMPANY, name: "Spedition Müller" },
  membership: { user_id: U1 },
  observerMode: false,
  supportMode: false,
};
const directory = {
  members: [
    { id: U1, name: "Иван", role: null },
    { id: U2, name: "Пётр", role: null },
    { id: BOSS, name: "Шеф", role: "owner" },
    { id: ADM, name: "Админ", role: "admin" },
  ],
  locations: [],
};

let message: Record<string, unknown> | null;
let reportsToday: number;
let reportsLastHour: number;
let companyRow: Record<string, unknown>;
let insertError: { message: string; code?: string } | null;
let authorNames: { id: string; full_name: string; is_support: boolean }[];

async function codeOf(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    return errorCode(e);
  }
  return null;
}

async function flush() {
  while (pending.length) await pending.shift();
}

beforeEach(() => {
  calls.length = 0;
  rpcCalls.length = 0;
  removed.length = 0;
  pending.length = 0;
  sendEmail.mockReset();
  sendEmail.mockResolvedValue(true);
  session = member;
  message = { id: M1, author_id: U2, deleted_at: null };
  reportsToday = 0;
  reportsLastHour = 0;
  companyRow = { name: "Spedition Müller", is_demo: false, timezone: "Europe/Berlin" };
  insertError = null;
  authorNames = [];
  rpcRespond = (_client, name) => {
    if (name === "chat_directory") return { data: directory };
    if (name === "chat_author_names") return { data: authorNames };
    return { data: null };
  };
  respond = (c) => {
    if (c.table === "company_chat_messages") return { data: message };
    if (c.table === "organizations") return { data: companyRow };
    if (c.table === "company_chat_reports") {
      if (has(c, "insert")) return insertError ? { error: insertError } : { data: [{ id: "r1" }] };
      if (has(c, "update")) return { data: [{ id: "r1" }] };
      if (has(c, "select", "id", { count: "exact", head: true })) {
        return { count: c.client === "admin" ? reportsLastHour : reportsToday };
      }
      if (c.client === "admin" && has(c, "maybeSingle")) {
        return {
          data: {
            id: "r1",
            organization_id: COMPANY,
            message_id: M1,
            author_id: U2,
            author_name: "Пётр",
            reporter_name: "Иван",
            body_snapshot: "Плохое сообщение",
            reason: "abuse",
            comment: null,
            created_at: "2026-10-20T10:00:00Z",
          },
        };
      }
    }
    return undefined;
  };
});

describe("reportChatMessage", () => {
  it("успех: вставка пяти колонок, письмо владельцу", async () => {
    expect(await reportChatMessage({ messageId: M1, reason: "abuse", comment: "  грубо  " })).toEqual({ ok: true });
    await flush();
    const ins = calls.find((c) => c.table === "company_chat_reports" && has(c, "insert"))!;
    expect(ins.client).toBe("user");
    const row = ins.ops.find(([o]) => o === "insert")![1] as Record<string, unknown>;
    expect(Object.keys(row).sort()).toEqual(["comment", "message_id", "organization_id", "reason", "reporter_id"]);
    expect(row).toMatchObject({ organization_id: COMPANY, reporter_id: U1, comment: "грубо" });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const [to, subject, html] = sendEmail.mock.calls[0];
    expect(to).toBe(process.env.PLATFORM_ALERT_EMAIL ?? "admin@kepwise.de");
    expect(subject).toContain("Spedition Müller");
    expect(html).toContain(`${U2}@firma.de`);
    expect(html).toContain(`${U1}@firma.de`);
    expect(html).toContain("Плохое сообщение");
  });

  it("своё сообщение — errNoRightsHere", async () => {
    message = { id: M1, author_id: U1, deleted_at: null };
    expect(await codeOf(reportChatMessage({ messageId: M1, reason: "abuse" }))).toBe("errNoRightsHere");
    expect(calls.some((c) => has(c, "insert"))).toBe(false);
  });

  it("сообщения нет — errRecordGone; удалённое — errNoRightsHere", async () => {
    message = null;
    expect(await codeOf(reportChatMessage({ messageId: M1, reason: "abuse" }))).toBe("errRecordGone");
    message = { id: M1, author_id: U2, deleted_at: "2026-10-20T10:00:00Z" };
    expect(await codeOf(reportChatMessage({ messageId: M1, reason: "abuse" }))).toBe("errNoRightsHere");
  });

  it("автор — хост поддержки KEPwise — errNoRightsHere", async () => {
    message = { id: M1, author_id: HOST, deleted_at: null };
    authorNames = [{ id: HOST, full_name: "Support", is_support: true }];
    expect(await codeOf(reportChatMessage({ messageId: M1, reason: "abuse" }))).toBe("errNoRightsHere");
  });

  it("бывший участник — жаловаться можно", async () => {
    message = { id: M1, author_id: GONE, deleted_at: null };
    authorNames = [{ id: GONE, full_name: "Ушёл", is_support: false }];
    expect(await reportChatMessage({ messageId: M1, reason: "spam" })).toEqual({ ok: true });
  });

  it("сессия поддержки — errNoRightsHere", async () => {
    session = { ...member, membership: null, observerMode: true, supportMode: true };
    expect(await codeOf(reportChatMessage({ messageId: M1, reason: "abuse" }))).toBe("errNoRightsHere");
  });

  it("демо — errDemoRestricted", async () => {
    session = { ...member, organization: { ...member.organization, is_demo: true } };
    expect(await codeOf(reportChatMessage({ messageId: M1, reason: "abuse" }))).toBe("errDemoRestricted");
  });

  it("неизвестная причина и длинный комментарий — errValueUnsupported", async () => {
    expect(await codeOf(reportChatMessage({ messageId: M1, reason: "boring" as never }))).toBe("errValueUnsupported");
    expect(await codeOf(reportChatMessage({ messageId: M1, reason: "other", comment: "x".repeat(1001) }))).toBe(
      "errValueUnsupported",
    );
  });

  it("повтор по тому же сообщению: hidden=true, письма нет", async () => {
    insertError = { message: "duplicate key value", code: "23505" };
    expect(await reportChatMessage({ messageId: M1, reason: "abuse" })).toEqual({ ok: true });
    await flush();
    const upd = calls.find((c) => c.table === "company_chat_reports" && has(c, "update"))!;
    expect(has(upd, "update", { hidden: true })).toBe(true);
    expect(has(upd, "eq", "message_id", M1)).toBe(true);
    expect(has(upd, "eq", "reporter_id", U1)).toBe(true);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("отказ базы forbidden → errNoRightsHere, not_found → errRecordGone", async () => {
    insertError = { message: "forbidden", code: "42501" };
    expect(await codeOf(reportChatMessage({ messageId: M1, reason: "abuse" }))).toBe("errNoRightsHere");
    insertError = { message: "not_found", code: "P0002" };
    expect(await codeOf(reportChatMessage({ messageId: M1, reason: "abuse" }))).toBe("errRecordGone");
  });

  it("21-я жалоба за сутки — chatReportLimit", async () => {
    reportsToday = 20;
    expect(await codeOf(reportChatMessage({ messageId: M1, reason: "abuse" }))).toBe("chatReportLimit");
    expect(calls.some((c) => has(c, "insert"))).toBe(false);
    const cnt = calls.find((c) => c.client === "user" && c.table === "company_chat_reports")!;
    expect(has(cnt, "eq", "reporter_id", U1)).toBe(true);
  });

  it("письмо не уходит из is_demo фирмы и после 10 писем за час", async () => {
    companyRow = { ...companyRow, is_demo: true };
    await reportChatMessage({ messageId: M1, reason: "abuse" });
    await flush();
    expect(sendEmail).not.toHaveBeenCalled();

    companyRow = { ...companyRow, is_demo: false };
    reportsLastHour = 10;
    await reportChatMessage({ messageId: M1, reason: "abuse" });
    await flush();
    expect(sendEmail).not.toHaveBeenCalled();

    reportsLastHour = 9;
    await reportChatMessage({ messageId: M1, reason: "abuse" });
    await flush();
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it("отказ почты действие не роняет", async () => {
    sendEmail.mockRejectedValue(new Error("smtp down"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await reportChatMessage({ messageId: M1, reason: "abuse" })).toEqual({ ok: true });
    await flush();
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});

describe("unhideReportedMessage", () => {
  it("своя строка — hidden=false", async () => {
    expect(await unhideReportedMessage(M1)).toEqual({ ok: true });
    const upd = calls.find((c) => has(c, "update"))!;
    expect(has(upd, "update", { hidden: false })).toBe(true);
    expect(has(upd, "eq", "reporter_id", U1)).toBe(true);
  });
  it("строки нет — errRecordGone", async () => {
    respond = () => ({ data: [] });
    expect(await codeOf(unhideReportedMessage(M1))).toBe("errRecordGone");
  });
});

describe("muteChatUser / unmuteChatUser", () => {
  it("мьют коллеги — строка с именем", async () => {
    expect(await muteChatUser(U2)).toEqual({ ok: true });
    const ins = calls.find((c) => c.table === "company_chat_mutes" && has(c, "insert"))!;
    expect(ins.ops.find(([o]) => o === "insert")![1]).toEqual({
      organization_id: COMPANY,
      user_id: U1,
      muted_user_id: U2,
      muted_name: "Пётр",
    });
  });
  it("мьют владельца — errNoRightsHere", async () => {
    expect(await codeOf(muteChatUser(BOSS))).toBe("errNoRightsHere");
    expect(await codeOf(muteChatUser(ADM))).toBe("errNoRightsHere");
    expect(calls.some((c) => has(c, "insert"))).toBe(false);
  });
  it("мьют себя и хоста поддержки — errNoRightsHere", async () => {
    expect(await codeOf(muteChatUser(U1))).toBe("errNoRightsHere");
    authorNames = [{ id: HOST, full_name: "Support", is_support: true }];
    expect(await codeOf(muteChatUser(HOST))).toBe("errNoRightsHere");
  });
  it("неизвестный человек — errRecordGone", async () => {
    expect(await codeOf(muteChatUser(NOBODY))).toBe("errRecordGone");
  });
  it("повторный мьют — не ошибка", async () => {
    respond = (c) => (has(c, "insert") ? { error: { message: "duplicate", code: "23505" } } : undefined);
    expect(await muteChatUser(U2)).toEqual({ ok: true });
  });
  it("unmute проверяет, что строка удалена", async () => {
    respond = () => ({ data: [] });
    expect(await codeOf(unmuteChatUser(U2))).toBe("errRecordGone");
    respond = () => ({ data: [{ muted_user_id: U2 }] });
    expect(await unmuteChatUser(U2)).toEqual({ ok: true });
    const del = calls.find((c) => has(c, "delete"))!;
    expect(has(del, "eq", "user_id", U1)).toBe(true);
    expect(has(del, "eq", "muted_user_id", U2)).toBe(true);
  });
});

describe("listChatModeration / readChatModeration", () => {
  it("скрытые — функцией chat_my_hidden_reports, не чтением снимка", async () => {
    respond = (c) => (c.table === "company_chat_mutes" ? { data: [{ muted_user_id: U2, muted_name: "Пётр" }] } : undefined);
    rpcRespond = (_c, name) =>
      name === "chat_my_hidden_reports"
        ? { data: [{ message_id: M1, author_name: null, created_at: "2026-10-20T10:00:00Z", excerpt: null }] }
        : { data: null };
    expect(await listChatModeration()).toEqual({
      muted: [{ userId: U2, name: "Пётр" }],
      hidden: [{ messageId: M1, authorName: "", createdAt: "2026-10-20T10:00:00Z", excerpt: "" }],
    });
    expect(rpcCalls.find((r) => r.name === "chat_my_hidden_reports")?.args).toEqual({ p_company: COMPANY });
    expect(calls.some((c) => c.table === "company_chat_reports")).toBe(false);
  });

  it("лента: id скрытых авторов и сообщений", async () => {
    respond = (c) =>
      c.table === "company_chat_mutes"
        ? { data: [{ muted_user_id: U2 }] }
        : c.table === "company_chat_reports"
          ? { data: [{ message_id: M1 }] }
          : undefined;
    const sb = (await (await import("@/lib/supabase/server")).createClient()) as never;
    expect(await readChatModeration(sb, COMPANY, U1)).toEqual({ mutedAuthors: [U2], hiddenMessages: [M1] });
    const rep = calls.find((c) => c.table === "company_chat_reports")!;
    expect(has(rep, "select", "message_id")).toBe(true);
    expect(has(rep, "eq", "hidden", true)).toBe(true);
  });
});

describe("платформа: разбор жалобы", () => {
  const platform = { userId: "p1", email: "p@kepwise.de", isPlatformAdmin: true };

  it("markChatReportHandled — функцией базы и в журнал с фирмой жалобы", async () => {
    session = platform;
    await markChatReportHandled("r1", true);
    expect(rpcCalls.find((r) => r.name === "chat_report_set_handled")).toMatchObject({
      client: "admin",
      args: { p_id: "r1", p_admin: "p1", p_handled: true },
    });
    const log = calls.find((c) => c.table === "platform_access_log")!;
    expect(log.ops.find(([o]) => o === "insert")![1]).toMatchObject({
      admin_user_id: "p1",
      organization_id: COMPANY,
      action: "chat_report_handled",
    });
  });

  it("deleteReportedMessage — функция, файлы из бакета, журнал", async () => {
    session = platform;
    rpcRespond = (_c, name) => (name === "chat_platform_delete_message" ? { data: ["c1/u2/a.jpg"] } : { data: null });
    expect(await deleteReportedMessage("r1")).toEqual({ ok: true, alreadyDeleted: false });
    expect(rpcCalls.find((r) => r.name === "chat_platform_delete_message")?.args).toEqual({ p_report: "r1" });
    expect(removed).toEqual([["c1/u2/a.jpg"]]);
    const log = calls.find((c) => c.table === "platform_access_log")!;
    expect(log.ops.find(([o]) => o === "insert")![1]).toMatchObject({ organization_id: COMPANY, action: "chat_report_delete" });
  });

  it("deleteReportedMessage — уже удалено: alreadyDeleted, журнал не пишется", async () => {
    session = platform;
    message = { id: M1, author_id: U2, deleted_at: "2026-10-20T11:00:00Z" };
    expect(await deleteReportedMessage("r1")).toEqual({ ok: true, alreadyDeleted: true });
    expect(rpcCalls.some((r) => r.name === "chat_platform_delete_message")).toBe(false);
  });

  it("жалобы нет — errRecordGone", async () => {
    session = platform;
    respond = () => ({ data: null });
    expect(await codeOf(deleteReportedMessage("r1"))).toBe("errRecordGone");
    expect(await codeOf(markChatReportHandled("r1", true))).toBe("errRecordGone");
  });
});

describe("после записи — лента и профиль обновляются", () => {
  async function paths(): Promise<string[]> {
    const { revalidatePath } = await import("next/cache");
    return (revalidatePath as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0] as string);
  }
  beforeEach(async () => {
    const { revalidatePath } = await import("next/cache");
    (revalidatePath as unknown as ReturnType<typeof vi.fn>).mockClear();
  });

  it("reportChatMessage — /platform, /chat, /settings/profile", async () => {
    await reportChatMessage({ messageId: M1, reason: "abuse" });
    expect(await paths()).toEqual(expect.arrayContaining(["/platform", "/chat", "/settings/profile"]));
  });
  it("reportChatMessage повтором — /chat, /settings/profile", async () => {
    insertError = { message: "duplicate key value", code: "23505" };
    await reportChatMessage({ messageId: M1, reason: "abuse" });
    expect(await paths()).toEqual(expect.arrayContaining(["/chat", "/settings/profile"]));
  });
  it("unhideReportedMessage, muteChatUser, unmuteChatUser — /chat, /settings/profile", async () => {
    await unhideReportedMessage(M1);
    expect(await paths()).toEqual(["/chat", "/settings/profile"]);
    const { revalidatePath } = await import("next/cache");
    (revalidatePath as unknown as ReturnType<typeof vi.fn>).mockClear();
    await muteChatUser(U2);
    expect(await paths()).toEqual(["/chat", "/settings/profile"]);
    (revalidatePath as unknown as ReturnType<typeof vi.fn>).mockClear();
    respond = () => ({ data: [{ muted_user_id: U2 }] });
    await unmuteChatUser(U2);
    expect(await paths()).toEqual(["/chat", "/settings/profile"]);
  });
  it("отказ — без обновления", async () => {
    respond = () => ({ data: [] });
    await codeOf(unmuteChatUser(U2));
    expect(await paths()).toEqual([]);
  });
});

describe("входные id и имя", () => {
  it("не-UUID — errValueUnsupported, база не трогается", async () => {
    expect(await codeOf(reportChatMessage({ messageId: "m1", reason: "abuse" }))).toBe("errValueUnsupported");
    expect(await codeOf(unhideReportedMessage("x".repeat(36)))).toBe("errValueUnsupported");
    expect(await codeOf(muteChatUser("u2"))).toBe("errValueUnsupported");
    expect(await codeOf(unmuteChatUser(""))).toBe("errValueUnsupported");
    expect(calls).toEqual([]);
  });
  it("muted_name — не длиннее 200 знаков", async () => {
    const long = "Я".repeat(150) + "😀".repeat(100);
    rpcRespond = (_c, name) =>
      name === "chat_directory" ? { data: { members: [{ id: U2, name: long, role: null }], locations: [] } } : { data: null };
    await muteChatUser(U2);
    const ins = calls.find((c) => c.table === "company_chat_mutes" && has(c, "insert"))!;
    const name = (ins.ops.find(([o]) => o === "insert")![1] as { muted_name: string }).muted_name;
    expect(Array.from(name)).toHaveLength(200);
    expect(name).toBe("Я".repeat(150) + "😀".repeat(50));
  });
});
