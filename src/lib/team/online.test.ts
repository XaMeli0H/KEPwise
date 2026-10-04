import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
const { onlineCell, teamOnlineStatus } = await import("./online");

describe("onlineCell", () => {
  it("одна отметка за день — «< 1 min», а не прочерк рядом с «Сейчас в сети»", () => {
    expect(onlineCell(true, 0)).toBe("< 1 min");
    expect(onlineCell(1, 0)).toBe("< 1 min");
  });
  it("дней с отметками нет — прочерк", () => {
    expect(onlineCell(false, 0)).toBe("—");
    expect(onlineCell(0, 0)).toBe("—");
  });
  it("обычное время", () => {
    expect(onlineCell(3, 5400)).toBe("1 h 30 min");
  });
});

describe("teamOnlineStatus", () => {
  it("в сети важнее всего", () => {
    expect(teamOnlineStatus({ online_now: true, last_seen: "2026-10-04T10:00:00Z", last_sign_in_at: null })).toBe("now");
  });
  it("был недавно — время последней отметки", () => {
    expect(teamOnlineStatus({ online_now: false, last_seen: "2026-10-04T10:00:00Z", last_sign_in_at: "2026-10-01T08:00:00Z" })).toBe("seen");
  });
  it("приглашён и ни разу не вошёл — не «не было 30 дней»", () => {
    expect(teamOnlineStatus({ online_now: false, last_seen: null, last_sign_in_at: null })).toBe("never-signed-in");
  });
  it("входил, но отметок за 30 дней нет", () => {
    expect(teamOnlineStatus({ online_now: false, last_seen: null, last_sign_in_at: "2026-08-01T08:00:00Z" })).toBe("absent");
  });
});
