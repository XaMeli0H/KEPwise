import { describe, expect, it } from "vitest";
import { ACTIVE_ORG_COOKIE, setActiveOrgCookie, setAllScopeCookie } from "./active-org-cookie";

const recorder = () => {
  const calls: [string, string, Record<string, unknown>][] = [];
  return { calls, set: (name: string, value: string, options: Record<string, unknown>) => calls.push([name, value, options]) };
};

describe("куки места работы", () => {
  it("локация: httpOnly, lax, весь сайт; год с лишним обычному, 30 дней провайдеру", () => {
    const s = recorder();
    setActiveOrgCookie(s, "S", false);
    setActiveOrgCookie(s, "S", true);
    expect(s.calls[0]).toEqual([ACTIVE_ORG_COOKIE, "S", { httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 400 }]);
    expect(s.calls[1][2].maxAge).toBe(60 * 60 * 24 * 30);
    expect(ACTIVE_ORG_COOKIE).toBe("kepwise-active-org");
  });

  it("метка «Все локации» — kepwise-scope=all с тем же сроком, что у локации", () => {
    const s = recorder();
    setAllScopeCookie(s);
    expect(s.calls).toEqual([["kepwise-scope", "all", { httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 400 }]]);
  });
});
