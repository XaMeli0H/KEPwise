import { describe, expect, it } from "vitest";
import { applyModeration, canMuteAuthor, canReportMessage, reportExcerpt, reportSnapshot } from "./moderation";
import type { ChatRole } from "./rules";

describe("moderation", () => {
  it("пожаловаться можно только на чужое живое сообщение не от поддержки", () => {
    const base = { userId: "me", isSupport: false, isDemo: false, authorRole: null as ChatRole };
    expect(canReportMessage({ author_id: "x", deleted_at: null }, base)).toBe(true);
    expect(canReportMessage({ author_id: "me", deleted_at: null }, base)).toBe(false);
    expect(canReportMessage({ author_id: "x", deleted_at: "2026-10-20T00:00:00Z" }, base)).toBe(false);
    expect(canReportMessage({ author_id: "x", deleted_at: null }, { ...base, authorRole: "support" })).toBe(false);
    expect(canReportMessage({ author_id: "x", deleted_at: null }, { ...base, isSupport: true })).toBe(false);
    expect(canReportMessage({ author_id: "x", deleted_at: null }, { ...base, isDemo: true })).toBe(false);
  });
  it("владельца и админа скрыть нельзя, пожаловаться — можно", () => {
    const ctx = { userId: "me", isSupport: false, isDemo: false, authorRole: "owner" as ChatRole };
    expect(canMuteAuthor({ author_id: "x", deleted_at: null }, ctx)).toBe(false);
    expect(canReportMessage({ author_id: "x", deleted_at: null }, ctx)).toBe(true);
    expect(canMuteAuthor({ author_id: "x", deleted_at: null }, { ...ctx, authorRole: "admin" })).toBe(false);
    expect(canMuteAuthor({ author_id: "x", deleted_at: null }, { ...ctx, authorRole: null })).toBe(true);
  });
  it("applyModeration убирает скрытых авторов и скрытые сообщения, порядок сохраняет", () => {
    const msgs = [{ id: "1", author_id: "a" }, { id: "2", author_id: "b" }, { id: "3", author_id: "c" }];
    expect(
      applyModeration(msgs, { mutedAuthors: new Set(["b"]), hiddenMessages: new Set(["3"]) }).map((m) => m.id),
    ).toEqual(["1"]);
  });
  it("снимок режется по графемам до 4000, пустое — null", () => {
    expect(reportSnapshot(null)).toBeNull();
    expect(reportSnapshot("👨‍👩‍👧".repeat(4001))!.length).toBe("👨‍👩‍👧".repeat(4000).length);
  });
  it("выдержка — первая непустая строка, не длиннее 80", () => {
    expect(reportExcerpt("\n\nпривет\nещё")).toBe("привет");
    expect(reportExcerpt("x".repeat(100)).length).toBe(80);
  });
});
