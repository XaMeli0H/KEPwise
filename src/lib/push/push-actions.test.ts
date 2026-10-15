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

import { refreshNativePushToken, saveNativePushToken } from "@/lib/actions/push";
import { errorCode } from "@/lib/i18n/action-errors";

const TOKEN = "a".repeat(64);
const normal = { email: "u@firma.de", organization: { is_demo: false } };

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
  session = normal;
  apns = { keyId: "k" };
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
  it("успех — rpc, cookie, id", async () => {
    rpc.mockResolvedValue({ data: "dev-1", error: null });
    expect(await saveNativePushToken(TOKEN)).toEqual({ id: "dev-1" });
    expect(rpc).toHaveBeenCalledWith("push_subscribe_apns", { p_token: TOKEN, p_user_agent: "KEPwise App · iPhone" });
    expect(cookieStore.set.mock.calls[0][1]).toBe("dev-1");
  });
});

describe("refreshNativePushToken", () => {
  it("строки нет (rpc null) — cookie удалена, id null", async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    expect(await refreshNativePushToken("dev-1", TOKEN)).toEqual({ id: null });
    expect(rpc).toHaveBeenCalledWith("push_refresh_apns", { p_id: "dev-1", p_token: TOKEN });
    expect(cookieStore.delete).toHaveBeenCalled();
  });
  it("строка есть — cookie обновлена", async () => {
    rpc.mockResolvedValue({ data: "dev-1", error: null });
    expect(await refreshNativePushToken("dev-1", TOKEN)).toEqual({ id: "dev-1" });
    expect(cookieStore.set).toHaveBeenCalled();
  });
  it("демо — тихо id null, без rpc", async () => {
    session = { email: "x@y.de", organization: { is_demo: true } };
    expect(await refreshNativePushToken("dev-1", TOKEN)).toEqual({ id: null });
    expect(rpc).not.toHaveBeenCalled();
  });
});
