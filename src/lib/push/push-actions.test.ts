// Server actions токена приложения (262): демо-гард, проверка токена, cookie устройства.
import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
const cookieStore = { set: vi.fn(), delete: vi.fn(), get: vi.fn() };
let session: unknown;
let apns: unknown;

vi.mock("next/headers", () => ({
  cookies: async () => cookieStore,
  headers: async () => new Headers({ "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) KEPwiseApp/1.0" }),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc }) }));
vi.mock("@/lib/auth/session", async () => {
  const guard = await import("@/lib/demo/guard");
  return { getSessionContext: async () => session, assertNotDemo: guard.assertNotDemo, isDemoSession: guard.isDemoSession };
});
vi.mock("@/lib/push/apns-server", () => ({ apnsConfig: () => apns }));
vi.mock("@/lib/push/vapid-server", () => ({ pushPublicKey: () => null }));
const sendPushToUsers = vi.fn();
vi.mock("@/lib/push/send-server", () => ({ sendPushToUsers: (...a: unknown[]) => sendPushToUsers(...a) }));

import { refreshNativePushToken, saveNativePushToken, sendTestPush } from "@/lib/actions/push";
import { errorCode } from "@/lib/i18n/action-errors";

const TOKEN = "a".repeat(64);
const normal = { userId: "u1", email: "u@firma.de", profile: { locale: "ru" }, organization: { is_demo: false } };

async function codeOf(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    return errorCode(e);
  }
  return null;
}

beforeEach(() => {
  rpc.mockReset();
  cookieStore.set.mockReset();
  cookieStore.delete.mockReset();
  cookieStore.get.mockReset();
  session = normal;
  apns = { keyId: "k" };
  sendPushToUsers.mockReset();
});

describe("saveNativePushToken", () => {
  it("демо — отказ демо-гарда", async () => {
    session = { email: "x@y.de", organization: { is_demo: true } };
    expect(await codeOf(saveNativePushToken(TOKEN))).toBe("errDemoRestricted");
    expect(rpc).not.toHaveBeenCalled();
  });
  it("APNs не настроен — pushNotConfigured", async () => {
    apns = null;
    expect(await codeOf(saveNativePushToken(TOKEN))).toBe("pushNotConfigured");
  });
  it("плохой токен — errValueUnsupported", async () => {
    expect(await codeOf(saveNativePushToken("не токен"))).toBe("errValueUnsupported");
    expect(rpc).not.toHaveBeenCalled();
  });
  it("токен заглавными (оболочка, %02X) — принят и записан в нижнем регистре", async () => {
    rpc.mockResolvedValue({ data: "dev-1", error: null });
    expect(await saveNativePushToken(`  ${"AB".repeat(32)} `)).toEqual({ id: "dev-1" });
    expect(rpc).toHaveBeenCalledWith("push_subscribe_apns", { p_token: "ab".repeat(32), p_user_agent: "KEPwise App · iPhone" });
  });
  it("успех — rpc, cookie, id", async () => {
    rpc.mockResolvedValue({ data: "dev-1", error: null });
    expect(await saveNativePushToken(TOKEN)).toEqual({ id: "dev-1" });
    expect(rpc).toHaveBeenCalledWith("push_subscribe_apns", { p_token: TOKEN, p_user_agent: "KEPwise App · iPhone" });
    expect(cookieStore.set.mock.calls[0][1]).toBe("dev-1");
  });
});

describe("refreshNativePushToken", () => {
  it("строки нет (rpc null) — cookie удалена, id null", async () => {
    cookieStore.get.mockReturnValue({ value: "dev-1" });
    rpc.mockResolvedValue({ data: null, error: null });
    expect(await refreshNativePushToken("dev-1", TOKEN)).toEqual({ id: null });
    expect(rpc).toHaveBeenCalledWith("push_refresh_apns", { p_id: "dev-1", p_token: TOKEN });
    expect(cookieStore.delete).toHaveBeenCalled();
  });
  it("строка есть, cookie другая — cookie обновлена", async () => {
    cookieStore.get.mockReturnValue({ value: "old" });
    rpc.mockResolvedValue({ data: "dev-1", error: null });
    expect(await refreshNativePushToken("dev-1", TOKEN)).toEqual({ id: "dev-1" });
    expect(cookieStore.set).toHaveBeenCalled();
  });
  it("id не изменился — cookie не трогаем (иначе Next перерисует страницу на каждом запуске)", async () => {
    cookieStore.get.mockReturnValue({ value: "dev-1" });
    rpc.mockResolvedValue({ data: "dev-1", error: null });
    expect(await refreshNativePushToken("dev-1", TOKEN)).toEqual({ id: "dev-1" });
    expect(cookieStore.set).not.toHaveBeenCalled();
    expect(cookieStore.delete).not.toHaveBeenCalled();
  });
  it("строки нет и cookie нет — delete не зовём", async () => {
    cookieStore.get.mockReturnValue(undefined);
    rpc.mockResolvedValue({ data: null, error: null });
    expect(await refreshNativePushToken("dev-1", TOKEN)).toEqual({ id: null });
    expect(cookieStore.delete).not.toHaveBeenCalled();
  });
  it("токен заглавными — принят, на сервер уходит нижний регистр", async () => {
    rpc.mockResolvedValue({ data: "dev-1", error: null });
    await refreshNativePushToken("dev-1", "CD".repeat(32));
    expect(rpc).toHaveBeenCalledWith("push_refresh_apns", { p_id: "dev-1", p_token: "cd".repeat(32) });
  });
  it("демо — тихо id null, без rpc", async () => {
    session = { email: "x@y.de", organization: { is_demo: true } };
    expect(await refreshNativePushToken("dev-1", TOKEN)).toEqual({ id: null });
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("sendTestPush", () => {
  it("демо — отказ, ничего не шлём", async () => {
    session = { ...normal, organization: { is_demo: true } };
    expect(await codeOf(sendTestPush())).toBe("errDemoRestricted");
    expect(sendPushToUsers).not.toHaveBeenCalled();
  });
  it("нет ни VAPID, ни APNs — pushNotConfigured", async () => {
    apns = null;
    expect(await codeOf(sendTestPush())).toBe("pushNotConfigured");
  });
  it("только себе, срочно, тап ведёт в «Настройки»; текст на языке человека", async () => {
    sendPushToUsers.mockResolvedValue(new Set(["u1"]));
    expect(await sendTestPush()).toEqual({ delivered: true });
    const [ids, payloadFor, opts] = sendPushToUsers.mock.calls[0];
    expect(ids).toEqual(["u1"]);
    expect(payloadFor("u1")).toMatchObject({ url: "/settings/profile#push", tag: "push-test", companyId: null });
    expect(payloadFor("u1").body).toContain("Проверка");
    expect(opts).toMatchObject({ priority: 10, urgency: "high" });
  });
  it("ни одно устройство не приняло — delivered: false", async () => {
    sendPushToUsers.mockResolvedValue(new Set());
    expect(await sendTestPush()).toEqual({ delivered: false });
  });
});
