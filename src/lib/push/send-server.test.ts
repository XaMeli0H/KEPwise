// Общая доставка push (web + APNs) на подставной базе: напоминания через
// `sendPushToUsers` и прямой `deliverPush`.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
interface Call {
  table: string;
  op: "select" | "update" | "delete";
  values?: Row;
  filters: [string, string, unknown][];
}

const state = {
  rows: [] as Row[],
  calls: [] as Call[],
  rpc: [] as { name: string; args: Row }[],
  badge: {} as Record<string, number>,
  rpcThrows: false,
};

function builder(table: string) {
  const call: Call = { table, op: "select", filters: [] };
  const run = () => {
    state.calls.push(call);
    const rows = state.rows.filter((r) =>
      call.filters.every(([k, c, v]) => (k === "eq" ? r[c] === v : k === "in" ? (v as unknown[]).includes(r[c]) : true)),
    );
    return { data: rows, error: null };
  };
  const b: Record<string, unknown> = {
    select: () => b,
    update: (values: Row) => ((call.op = "update"), (call.values = values), b),
    delete: () => ((call.op = "delete"), b),
    eq: (c: string, v: unknown) => (call.filters.push(["eq", c, v]), b),
    in: (c: string, v: unknown) => (call.filters.push(["in", c, v]), b),
    limit: () => b,
    then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej),
  };
  return b;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (t: string) => builder(t),
    rpc: (name: string, args: Row) => {
      state.rpc.push({ name, args });
      if (state.rpcThrows) return Promise.reject(new Error("connection reset"));
      return Promise.resolve({ data: state.badge[String(args.p_user)] ?? 0, error: null });
    },
  }),
}));

const sent: { endpoint: string; options: Row }[] = [];
vi.mock("web-push", () => ({
  default: {
    sendNotification: (sub: { endpoint: string }, _payload: string, options: Row) => {
      sent.push({ endpoint: sub.endpoint, options });
      return Promise.resolve({ statusCode: 201 });
    },
  },
}));

type ApnsReply = { status: number | null; reason: string | null };
const apns = {
  on: true,
  calls: [] as { token: string; env: string; body: Record<string, unknown>; opts: Row }[],
  reply: ((): ApnsReply => ({ status: 200, reason: null })) as (token: string, env: string) => ApnsReply,
};
vi.mock("./apns-server", () => ({
  apnsConfig: () => (apns.on ? { keyId: "K", teamId: "T", key: {} } : null),
  sendApns: (token: string, env: string, body: Record<string, unknown>, opts: Row) => {
    apns.calls.push({ token, env, body, opts });
    return Promise.resolve(apns.reply(token, env));
  },
}));

const TOKEN = "c".repeat(64);
const WEB = "https://fcm.googleapis.com/fcm/send/anna";

function seed() {
  state.rows = [
    { id: "w-anna", user_id: "anna", kind: "web", endpoint: WEB, p256dh: "k", auth: "a", device_token: null, token_env: null, failure_count: 0 },
    { id: "a-anna", user_id: "anna", kind: "apns", endpoint: null, p256dh: null, auth: null, device_token: TOKEN, token_env: "production", failure_count: 2 },
  ];
}

const payload = (userId: string) => ({ title: "KEPwise · Muster", body: `2 Fristen für ${userId}`, tag: "ma:org1", url: "/marktzugang?company=org1", companyId: "org1" });

beforeEach(() => {
  vi.resetModules();
  state.calls = [];
  state.rpc = [];
  state.badge = {};
  state.rpcThrows = false;
  sent.length = 0;
  apns.on = true;
  apns.calls = [];
  apns.reply = () => ({ status: 200, reason: null });
  process.env.WEB_PUSH_VAPID_PUBLIC_KEY = "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U";
  process.env.WEB_PUSH_VAPID_PRIVATE_KEY = "UUxI4O8-FbRouAevSmBQ6o18hgE4nSG3qwvJTfKc-ls";
  seed();
});

describe("sendPushToUsers (напоминания)", () => {
  it("iPhone: приоритет 5, сутки жизни, collapse по tag, значок; web — прежний TTL", async () => {
    state.badge = { anna: 4 };
    const { sendPushToUsers } = await import("./send-server");
    const delivered = await sendPushToUsers(["anna"], payload, { topic: "morg1" });
    expect([...delivered]).toEqual(["anna"]);
    expect(apns.calls).toHaveLength(1);
    expect(apns.calls[0].opts).toEqual({ collapseId: "ma:org1", priority: 5, ttlSeconds: 24 * 60 * 60 });
    expect(apns.calls[0].body).toMatchObject({ aps: { badge: 4, sound: "default", "thread-id": "ma:org1" }, url: "/marktzugang?company=org1", companyId: "org1" });
    expect(sent).toHaveLength(1);
    expect(sent[0].options).toMatchObject({ TTL: 24 * 60 * 60, urgency: "normal", topic: "morg1" });
    const ok = state.calls.find((c) => c.op === "update" && c.values?.failure_count === 0);
    expect(ok?.filters).toContainEqual(["in", "id", ["w-anna", "a-anna"]]);
  });

  it("без VAPID, но с APNs — iPhone получает, web-строка не трогается", async () => {
    delete process.env.WEB_PUSH_VAPID_PRIVATE_KEY;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { sendPushToUsers } = await import("./send-server");
    const delivered = await sendPushToUsers(["anna"], payload, { topic: "morg1" });
    warn.mockRestore();
    expect(delivered.has("anna")).toBe(true);
    expect(sent).toHaveLength(0);
    const writes = state.calls.filter((c) => c.op !== "select");
    expect(writes.flatMap((c) => c.filters.map((f) => f[2])).flat()).not.toContain("w-anna");
  });

  it("ни VAPID, ни APNs — в базу не ходим", async () => {
    delete process.env.WEB_PUSH_VAPID_PRIVATE_KEY;
    apns.on = false;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { sendPushToUsers } = await import("./send-server");
    const delivered = await sendPushToUsers(["anna"], payload, { topic: "morg1" });
    warn.mockRestore();
    expect(delivered.size).toBe(0);
    expect(state.calls).toHaveLength(0);
  });
});

describe("deliverPush — ответы Apple", () => {
  async function run() {
    const { deliverPush } = await import("./send-server");
    return deliverPush(state.rows as never, payload, { topic: "t", urgency: "normal", ttlSeconds: 60, priority: 5 });
  }

  it("BadDeviceToken на обоих окружениях — строка удаляется", async () => {
    apns.reply = () => ({ status: 400, reason: "BadDeviceToken" });
    const delivered = await run();
    expect(apns.calls.map((c) => c.env)).toEqual(["production", "sandbox"]);
    expect(state.calls.find((c) => c.op === "delete")?.filters).toContainEqual(["in", "id", ["a-anna"]]);
    // web дошёл — человек всё равно получил
    expect(delivered.has("anna")).toBe(true);
  });

  it.each([
    [400, "BadExpirationDate"],
    [400, "TopicDisallowed"],
    [400, "BadTopic"],
    [413, "PayloadTooLarge"],
    [403, "InvalidProviderToken"],
    [404, "BadPath"],
    [400, "НовыйКодApple"],
  ])("наша ошибка или неизвестный ответ (%s %s) — строку не трогаем, только лог", async (status, reason) => {
    apns.reply = () => ({ status, reason });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await run();
    expect(err).toHaveBeenCalled();
    err.mockRestore();
    const touching = state.calls.filter((c) => c.op !== "select" && JSON.stringify(c.filters).includes("a-anna"));
    expect(touching).toEqual([]);
  });

  it("ExpiredToken — устройство мертво, строка удаляется", async () => {
    apns.reply = () => ({ status: 400, reason: "ExpiredToken" });
    await run();
    expect(state.calls.find((c) => c.op === "delete")?.filters).toContainEqual(["in", "id", ["a-anna"]]);
  });

  it("сеть / таймаут (status null) — строку не трогаем", async () => {
    apns.reply = () => ({ status: null, reason: null });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await run();
    expect(JSON.stringify(err.mock.calls)).not.toContain(TOKEN);
    err.mockRestore();
    const touching = state.calls.filter((c) => c.op !== "select" && JSON.stringify(c.filters).includes("a-anna"));
    expect(touching).toEqual([]);
  });

  it("строка уже в sandbox — шлём туда, без повтора", async () => {
    state.rows[1].token_env = "sandbox";
    apns.reply = () => ({ status: 400, reason: "BadDeviceToken" });
    await run();
    expect(apns.calls.map((c) => c.env)).toEqual(["sandbox"]);
    expect(state.calls.find((c) => c.op === "delete")?.filters).toContainEqual(["in", "id", ["a-anna"]]);
  });

  it("BadDeviceToken на production, на sandbox 413 — не стираем и не засчитываем отказ", async () => {
    apns.reply = (_t, env) => (env === "production" ? { status: 400, reason: "BadDeviceToken" } : { status: 413, reason: "PayloadTooLarge" });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await run();
    err.mockRestore();
    expect(apns.calls.map((c) => c.env)).toEqual(["production", "sandbox"]);
    expect(state.calls.some((c) => c.op === "delete")).toBe(false);
    const touching = state.calls.filter((c) => c.op !== "select" && JSON.stringify(c.filters).includes("a-anna"));
    expect(touching).toEqual([]);
  });

  it("BadDeviceToken на production, на sandbox сеть (null) — строку не трогаем", async () => {
    apns.reply = (_t, env) => (env === "production" ? { status: 400, reason: "BadDeviceToken" } : { status: null, reason: null });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await run();
    err.mockRestore();
    expect(apns.calls.map((c) => c.env)).toEqual(["production", "sandbox"]);
    const touching = state.calls.filter((c) => c.op !== "select" && JSON.stringify(c.filters).includes("a-anna"));
    expect(touching).toEqual([]);
  });

  it("значок не узнали (rpc бросил) — push уходит без значка", async () => {
    state.rpcThrows = true;
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const delivered = await run();
    err.mockRestore();
    expect(apns.calls).toHaveLength(1);
    expect(apns.calls[0].body.aps).not.toHaveProperty("badge");
    expect(delivered.has("anna")).toBe(true);
  });
});
