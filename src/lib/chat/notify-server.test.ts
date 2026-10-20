// Рассылка push (203) целиком, на подставной базе и подставном web-push:
// кто получает, что уходит в payload, что делается с мёртвыми подписками.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
interface Call {
  table: string;
  op: "select" | "update" | "delete";
  values?: Row;
  filters: [string, string, unknown][];
}

const state = {
  tables: {} as Record<string, Row[]>,
  calls: [] as Call[],
  rpc: [] as { name: string; args: Row }[],
  claimResult: (() => true) as (args: Row) => boolean,
  badge: {} as Record<string, number>,
};

function matches(row: Row, filters: Call["filters"]): boolean {
  return filters.every(([kind, col, v]) => {
    if (kind === "eq") return row[col] === v;
    if (kind === "in") return (v as unknown[]).includes(row[col]);
    if (kind === "or") {
      // только форма id.eq.X,parent_id.eq.X
      const ids = String(v).split(",").map((p) => p.split(".eq."));
      return ids.some(([c, val]) => row[c] === val);
    }
    return true;
  });
}

function builder(table: string) {
  const call: Call = { table, op: "select", filters: [] };
  const run = () => {
    state.calls.push(call);
    const rows = (state.tables[table] ?? []).filter((r) => matches(r, call.filters));
    return { data: rows, error: null };
  };
  const b: Record<string, unknown> = {
    select: () => b,
    update: (values: Row) => {
      call.op = "update";
      call.values = values;
      return b;
    },
    delete: () => {
      call.op = "delete";
      return b;
    },
    eq: (c: string, v: unknown) => (call.filters.push(["eq", c, v]), b),
    in: (c: string, v: unknown) => (call.filters.push(["in", c, v]), b),
    or: (v: string) => (call.filters.push(["or", "", v]), b),
    limit: () => b,
    order: () => b,
    maybeSingle: () => {
      const r = run();
      return Promise.resolve({ data: r.data[0] ?? null, error: null });
    },
    then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej),
  };
  return b;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (t: string) => builder(t),
    rpc: (name: string, args: Row) => {
      state.rpc.push({ name, args });
      if (name === "chat_unread_badge_for") return Promise.resolve({ data: state.badge[String(args.p_user)] ?? 0, error: null });
      return Promise.resolve({ data: name === "chat_push_claim" ? state.claimResult(args) : null, error: null });
    },
  }),
}));

const sent: { endpoint: string; payload: string; options: Row }[] = [];
const failures = new Map<string, number>();
vi.mock("web-push", () => ({
  default: {
    sendNotification: (sub: { endpoint: string }, payload: string, options: Row) => {
      const code = failures.get(sub.endpoint);
      if (code) return Promise.reject(Object.assign(new Error("push failed"), { statusCode: code }));
      sent.push({ endpoint: sub.endpoint, payload, options });
      return Promise.resolve({ statusCode: 201 });
    },
  },
}));

type ApnsReply = { status: number | null; reason: string | null };
const apns = {
  on: false,
  calls: [] as { token: string; env: string; body: Record<string, unknown>; opts: Row }[],
  reply: ((): ApnsReply => ({ status: 200, reason: null })) as (token: string, env: string) => ApnsReply,
};
vi.mock("@/lib/push/apns-server", () => ({
  apnsConfig: () => (apns.on ? { keyId: "K", teamId: "T", key: {} } : null),
  sendApns: (token: string, env: string, body: Record<string, unknown>, opts: Row) => {
    apns.calls.push({ token, env, body, opts });
    return Promise.resolve(apns.reply(token, env));
  },
}));

const COMPANY = "c0000000-0000-0000-0000-000000000001";
const DEPOT = "d0000000-0000-0000-0000-000000000002";
const OTHER_COMPANY = "c0000000-0000-0000-0000-000000000009";
const MSG_AT = new Date().toISOString();

function seed(over: Partial<Record<string, Row[]>> = {}) {
  state.tables = {
    company_chat_messages: [
      {
        id: "m1",
        organization_id: COMPANY,
        author_id: "ivan",
        body: "Завтра склад закрыт с 8 до 12 — все туры выезжают из Nord, ключи у Петра",
        deleted_at: null,
        created_at: MSG_AT,
        company_chat_attachments: [],
      },
    ],
    organizations: [
      { id: COMPANY, name: "Muster GmbH", parent_id: null },
      { id: DEPOT, name: "Nord", parent_id: COMPANY },
      { id: OTHER_COMPANY, name: "Other", parent_id: null },
    ],
    organization_members: [
      { user_id: "ivan", organization_id: COMPANY, is_active: true },
      { user_id: "maria", organization_id: DEPOT, is_active: true },
      { user_id: "petr", organization_id: COMPANY, is_active: true },
      { user_id: "muted", organization_id: COMPANY, is_active: true },
      // уволен: строка есть, но не действует — push не получит
      { user_id: "fired", organization_id: COMPANY, is_active: false },
      // член другой фирмы — не наш получатель
      { user_id: "stranger", organization_id: OTHER_COMPANY, is_active: true },
    ],
    profiles: [
      { id: "ivan", full_name: "Иван Петров", locale: "ru" },
      { id: "maria", full_name: "Maria Schmidt", locale: "de" },
      { id: "petr", full_name: "Пётр", locale: "ru" },
      { id: "muted", full_name: "M", locale: "de" },
      { id: "host", full_name: "Ruslan Host", locale: "ru" },
    ],
    push_subscriptions: [
      { id: "s-ivan", user_id: "ivan", endpoint: "https://fcm.googleapis.com/fcm/send/ivan", p256dh: "k", auth: "a", failure_count: 0 },
      { id: "s-maria", user_id: "maria", endpoint: "https://fcm.googleapis.com/fcm/send/maria", p256dh: "k", auth: "a", failure_count: 0 },
      { id: "s-petr-dead", user_id: "petr", endpoint: "https://fcm.googleapis.com/fcm/send/petr-old", p256dh: "k", auth: "a", failure_count: 2 },
      { id: "s-petr", user_id: "petr", endpoint: "https://fcm.googleapis.com/fcm/send/petr", p256dh: "k", auth: "a", failure_count: 1 },
      { id: "s-muted", user_id: "muted", endpoint: "https://fcm.googleapis.com/fcm/send/muted", p256dh: "k", auth: "a", failure_count: 0 },
      { id: "s-fired", user_id: "fired", endpoint: "https://fcm.googleapis.com/fcm/send/fired", p256dh: "k", auth: "a", failure_count: 0 },
      { id: "s-stranger", user_id: "stranger", endpoint: "https://fcm.googleapis.com/fcm/send/stranger", p256dh: "k", auth: "a", failure_count: 0 },
    ],
    company_chat_reads: [
      { organization_id: COMPANY, user_id: "muted", muted: true, last_push_at: null, last_read_message_at: null, viewing_at: null },
    ],
    ...over,
  };
}

beforeEach(() => {
  vi.resetModules();
  state.calls = [];
  state.rpc = [];
  state.claimResult = () => true;
  state.badge = {};
  apns.on = false;
  apns.calls = [];
  apns.reply = () => ({ status: 200, reason: null });
  sent.length = 0;
  failures.clear();
  process.env.WEB_PUSH_VAPID_PUBLIC_KEY = "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U";
  process.env.WEB_PUSH_VAPID_PRIVATE_KEY = "UUxI4O8-FbRouAevSmBQ6o18hgE4nSG3qwvJTfKc-ls";
  seed();
});

async function notify(authorId = "ivan") {
  const { notifyChatMessage } = await import("./notify-server");
  await notifyChatMessage({ companyId: COMPANY, messageId: "m1", authorId });
}

describe("notifyChatMessage", () => {
  it("демо-компания (212) — push не уходит никому", async () => {
    seed({
      organizations: [
        { id: COMPANY, name: "KEPwise Demo", parent_id: null, is_demo: true },
        { id: DEPOT, name: "Nord", parent_id: COMPANY, is_demo: true },
      ],
    });
    await notify();
    expect(sent).toEqual([]);
  });

  it("шлёт действующим участникам компании (и из локаций), кроме автора, muted, уволенного и чужих", async () => {
    await notify();
    expect(sent.map((s) => s.endpoint).sort()).toEqual(
      ["https://fcm.googleapis.com/fcm/send/maria", "https://fcm.googleapis.com/fcm/send/petr", "https://fcm.googleapis.com/fcm/send/petr-old"].sort(),
    );
  });

  it("скрывший автора у себя (274) push о его сообщении не получает; мьют другого автора не мешает", async () => {
    seed({
      company_chat_mutes: [
        { organization_id: COMPANY, user_id: "maria", muted_user_id: "ivan" },
        { organization_id: COMPANY, user_id: "petr", muted_user_id: "someone-else" },
      ],
    });
    await notify();
    expect(sent.map((s) => s.endpoint).sort()).toEqual(
      ["https://fcm.googleapis.com/fcm/send/petr", "https://fcm.googleapis.com/fcm/send/petr-old"].sort(),
    );
  });

  it("payload: «Имя: 40 знаков…» на языке получателя, без остального текста", async () => {
    await notify();
    const maria = JSON.parse(sent.find((s) => s.endpoint.endsWith("/maria"))!.payload);
    expect(maria.title).toBe("KEPwise · Muster GmbH");
    expect(maria.body.startsWith("Иван: Завтра склад")).toBe(true);
    expect(maria.body).not.toContain("Петров");
    expect(maria.body).not.toContain("ключи у Петра");
    expect(maria.tag).toBe(`chat:${COMPANY}`);
    expect(maria.url).toBe(`/chat?company=${COMPANY}`);
    expect(Object.keys(maria).sort()).toEqual(["body", "companyId", "tag", "title", "url"]);
    const options = sent[0].options as { TTL: number; topic: string; vapidDetails: { subject: string } };
    expect(options.topic.length).toBeLessThanOrEqual(32);
    expect(options.vapidDetails.subject).toBe("mailto:info@kepwise.de");
  });

  it("фото без текста — на языке получателя «📷 Foto» / «📷 фото»", async () => {
    seed({
      company_chat_messages: [
        { id: "m1", organization_id: COMPANY, author_id: "ivan", body: null, deleted_at: null, created_at: MSG_AT, company_chat_attachments: [{ kind: "image" }] },
      ],
    });
    await notify();
    expect(JSON.parse(sent.find((s) => s.endpoint.endsWith("/maria"))!.payload).body).toBe("Иван: 📷 Foto");
    expect(JSON.parse(sent.find((s) => s.endpoint.endsWith("/petr"))!.payload).body).toBe("Иван: 📷 фото");
  });

  it("хост KEPwise в сессии поддержки (не член) — «Поддержка KEPwise»", async () => {
    seed({
      company_chat_messages: [
        { id: "m1", organization_id: COMPANY, author_id: "host", body: "Готово", deleted_at: null, created_at: MSG_AT, company_chat_attachments: [] },
      ],
    });
    await notify("host");
    expect(JSON.parse(sent.find((s) => s.endpoint.endsWith("/petr"))!.payload).body).toBe("Поддержка KEPwise: Готово");
    // автор-хост не член — а все участники, включая Ивана, получают
    expect(sent.some((s) => s.endpoint.endsWith("/ivan"))).toBe(true);
  });

  it("мёртвая подписка (410) удаляется, прочий отказ считается, успех обнуляет счётчик", async () => {
    failures.set("https://fcm.googleapis.com/fcm/send/petr-old", 410);
    failures.set("https://fcm.googleapis.com/fcm/send/maria", 500);
    await notify();
    const del = state.calls.find((c) => c.table === "push_subscriptions" && c.op === "delete");
    expect(del?.filters).toContainEqual(["in", "id", ["s-petr-dead"]]);
    const inc = state.calls.find((c) => c.op === "update" && c.filters.some((f) => f[1] === "id" && f[2] === "s-maria"));
    expect(inc?.values).toEqual({ failure_count: 1 });
    const ok = state.calls.find((c) => c.op === "update" && c.filters.some((f) => f[0] === "in" && f[1] === "id"));
    expect(ok?.values?.failure_count).toBe(0);
    expect(ok?.filters).toContainEqual(["in", "id", ["s-petr"]]);
  });

  it("серия уже занята другим вызовом (claim = false) — не шлём", async () => {
    state.claimResult = (args) => args.p_user !== "petr";
    await notify();
    expect(sent.some((s) => s.endpoint.includes("/petr"))).toBe(false);
    expect(sent.some((s) => s.endpoint.endsWith("/maria"))).toBe(true);
    const claim = state.rpc.find((r) => r.name === "chat_push_claim" && r.args.p_user === "maria");
    expect(claim?.args).toMatchObject({ p_company: COMPANY, p_prev: null, p_at: MSG_AT });
  });

  it("подписка не на адрес push-сервиса — запрос туда не уходит", async () => {
    state.tables.push_subscriptions.push({ id: "s-evil", user_id: "maria", endpoint: "https://169.254.169.254/latest", p256dh: "k", auth: "a", failure_count: 0 });
    await notify();
    expect(sent.some((s) => s.endpoint.includes("169.254"))).toBe(false);
    expect(sent.some((s) => s.endpoint.endsWith("/maria"))).toBe(true);
  });

  it("удалённое до рассылки сообщение — ничего не шлём", async () => {
    seed({
      company_chat_messages: [
        { id: "m1", organization_id: COMPANY, author_id: "ivan", body: null, deleted_at: MSG_AT, created_at: MSG_AT, company_chat_attachments: [] },
      ],
    });
    await notify();
    expect(sent).toHaveLength(0);
  });

  it("без ключей VAPID — тихо выключено, в базу не ходим", async () => {
    delete process.env.WEB_PUSH_VAPID_PRIVATE_KEY;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await notify();
    expect(sent).toHaveLength(0);
    expect(state.calls).toHaveLength(0);
    warn.mockRestore();
  });
});

const TOKEN_MARIA = "a".repeat(64);
const TOKEN_PETR = "b".repeat(64);

function apnsRow(id: string, user: string, token: string, env = "production"): Row {
  return { id, user_id: user, kind: "apns", endpoint: null, p256dh: null, auth: null, device_token: token, token_env: env, failure_count: 0 };
}

describe("notifyChatMessage — iPhone (APNs)", () => {
  beforeEach(() => {
    apns.on = true;
    state.tables.push_subscriptions.push(apnsRow("a-maria", "maria", TOKEN_MARIA), apnsRow("a-petr", "petr", TOKEN_PETR));
  });

  it("только ключи APNs: web-строки не трогаются, iPhone получает приоритет 10, collapse по фирме и значок", async () => {
    delete process.env.WEB_PUSH_VAPID_PRIVATE_KEY;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    state.badge = { maria: 3, petr: 1 };
    await notify();
    warn.mockRestore();
    expect(sent).toHaveLength(0);
    const maria = apns.calls.find((c) => c.token === TOKEN_MARIA)!;
    expect(maria.env).toBe("production");
    expect(maria.opts).toEqual({ collapseId: `chat:${COMPANY}`, priority: 10, ttlSeconds: 6 * 60 * 60 });
    const aps = maria.body.aps as Record<string, unknown>;
    expect(aps.badge).toBe(3);
    expect(aps["thread-id"]).toBe(`chat:${COMPANY}`);
    expect((aps.alert as { body: string }).body.startsWith("Иван: Завтра склад")).toBe(true);
    expect(maria.body.url).toBe(`/chat?company=${COMPANY}`);
    expect(apns.calls.find((c) => c.token === TOKEN_PETR)!.body.aps).toMatchObject({ badge: 1 });
    // значок — один раз на человека с iPhone
    expect(state.rpc.filter((r) => r.name === "chat_unread_badge_for").map((r) => r.args.p_user).sort()).toEqual(["maria", "petr"]);
    // web-строки без VAPID — ни отправки, ни записи
    const touched = state.calls.filter((c) => c.table === "push_subscriptions" && c.op !== "select");
    for (const c of touched) {
      const ids = c.filters.flatMap((f) => (f[1] === "id" ? ([] as unknown[]).concat(f[2]) : []));
      expect(ids.every((id) => String(id).startsWith("a-"))).toBe(true);
    }
    const ok = touched.find((c) => c.op === "update" && c.values?.failure_count === 0);
    expect(ok?.filters).toContainEqual(["in", "id", ["a-maria", "a-petr"]]);
  });

  it("и web, и iPhone: оба канала уходят", async () => {
    await notify();
    expect(sent.some((s) => s.endpoint.endsWith("/maria"))).toBe(true);
    expect(apns.calls.some((c) => c.token === TOKEN_MARIA)).toBe(true);
  });

  it("410 — строка iPhone удаляется", async () => {
    apns.reply = (token) => (token === TOKEN_MARIA ? { status: 410, reason: "Unregistered" } : { status: 200, reason: null });
    await notify();
    const del = state.calls.find((c) => c.table === "push_subscriptions" && c.op === "delete");
    expect(del?.filters).toContainEqual(["in", "id", ["a-maria"]]);
  });

  it("403 (беда ключа) — ни удаления, ни счёта отказов; токен в лог не попадает", async () => {
    apns.reply = () => ({ status: 403, reason: "InvalidProviderToken" });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await notify();
    const apnsIds = new Set(["a-maria", "a-petr"]);
    const touchingApns = state.calls.filter(
      (c) =>
        c.table === "push_subscriptions" &&
        c.op !== "select" &&
        c.filters.some((f) => f[1] === "id" && ([] as unknown[]).concat(f[2]).some((id) => apnsIds.has(String(id)))),
    );
    expect(touchingApns).toEqual([]);
    expect(err).toHaveBeenCalled();
    expect(JSON.stringify(err.mock.calls)).not.toContain(TOKEN_MARIA);
    err.mockRestore();
  });

  it("BadDeviceToken на production — повтор на sandbox, успех запоминает token_env", async () => {
    apns.reply = (token, env) =>
      token === TOKEN_MARIA && env === "production" ? { status: 400, reason: "BadDeviceToken" } : { status: 200, reason: null };
    await notify();
    expect(apns.calls.filter((c) => c.token === TOKEN_MARIA).map((c) => c.env)).toEqual(["production", "sandbox"]);
    const upd = state.calls.find((c) => c.op === "update" && c.values?.token_env === "sandbox");
    expect(upd?.filters).toContainEqual(["eq", "id", "a-maria"]);
    expect(state.calls.some((c) => c.op === "delete")).toBe(false);
  });

  it("испорченный токен в строке — Apple не спрашиваем, строку удаляем", async () => {
    state.tables.push_subscriptions.push(apnsRow("a-bad", "maria", "NOT-A-TOKEN"));
    await notify();
    expect(apns.calls.some((c) => c.token === "NOT-A-TOKEN")).toBe(false);
    const del = state.calls.find((c) => c.table === "push_subscriptions" && c.op === "delete");
    expect(del?.filters).toContainEqual(["in", "id", ["a-bad"]]);
  });
});
