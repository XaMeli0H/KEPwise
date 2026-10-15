import { describe, it, expect } from "vitest";
import { buildApnsBody, classifyApnsResponse, isApnsToken, normalizeApnsToken } from "./apns-rules";

describe("classifyApnsResponse", () => {
  const rows: [number | null, string | null, "production" | "sandbox", string][] = [
    [200, null, "production", "ok"],
    [410, "Unregistered", "production", "dead"],
    [400, "BadDeviceToken", "production", "retry-sandbox"],
    [400, "BadDeviceToken", "sandbox", "dead"],
    [400, "DeviceTokenNotForTopic", "production", "dead"],
    [403, "InvalidProviderToken", "production", "provider"],
    [403, "ExpiredProviderToken", "production", "provider"],
    [429, "TooManyProviderTokenUpdates", "production", "provider"],
    [503, null, "production", "provider"],
    [null, null, "production", "provider"],
    [400, "ExpiredToken", "production", "dead"],
    [400, "Unregistered", "sandbox", "dead"],
    [410, null, "production", "dead"],
    // Наши ошибки и неизвестное — только лог, подписку не трогаем.
    [400, "TopicDisallowed", "production", "provider"],
    [400, "BadTopic", "production", "provider"],
    [400, "MissingTopic", "production", "provider"],
    [413, "PayloadTooLarge", "production", "provider"],
    [400, "BadCollapseId", "production", "provider"],
    [400, "BadExpirationDate", "production", "provider"],
    [400, "BadPriority", "production", "provider"],
    [400, "InvalidPushType", "production", "provider"],
    [404, "BadPath", "production", "provider"],
    [405, "MethodNotAllowed", "production", "provider"],
    [400, "SomethingNew", "production", "provider"],
    [400, null, "sandbox", "provider"],
  ];
  it.each(rows)("%s %s %s -> %s", (status, reason, env, verdict) => {
    expect(classifyApnsResponse(status, reason, env)).toBe(verdict);
  });
});

describe("buildApnsBody", () => {
  const p = { title: "T", body: "B", tag: "chat-1", url: "/chat/1", companyId: "c1" };
  it("собирает форму aps", () => {
    const b = buildApnsBody(p, 3) as { aps: Record<string, unknown>; url: string; companyId: string };
    expect(b.aps.alert).toEqual({ title: "T", body: "B" });
    expect(b.aps.sound).toBe("default");
    expect(b.aps["thread-id"]).toBe("chat-1");
    expect(b.aps.badge).toBe(3);
    expect(b.url).toBe("/chat/1");
    expect(b.companyId).toBe("c1");
  });
  it("без бейджа ключа нет, 0 сохраняется", () => {
    expect("badge" in (buildApnsBody(p, null) as { aps: object }).aps).toBe(false);
    expect((buildApnsBody(p, 0) as { aps: { badge: number } }).aps.badge).toBe(0);
  });
});

describe("isApnsToken", () => {
  it("принимает 64 hex", () => expect(isApnsToken("a".repeat(64))).toBe(true));
  it.each(["A".repeat(64), `${"a".repeat(63)} `, "a".repeat(63), 5, null])("отвергает %s", (t) => {
    expect(isApnsToken(t)).toBe(false);
  });
});

describe("normalizeApnsToken", () => {
  it("заглавные и пробелы оболочки — к виду базы", () => {
    const t = normalizeApnsToken(` ${"AB".repeat(32)}\n`);
    expect(t).toBe("ab".repeat(32));
    expect(isApnsToken(t)).toBe(true);
  });
  it("не строка — как есть (дальше отвергнет isApnsToken)", () => {
    expect(normalizeApnsToken(5)).toBe(5);
    expect(isApnsToken(normalizeApnsToken(null))).toBe(false);
  });
});
