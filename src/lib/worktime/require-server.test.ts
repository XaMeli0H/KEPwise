import { describe, expect, it, vi } from "vitest";
import { messages } from "@/lib/i18n/messages";
import { worktimeDbError } from "./require-server";

vi.mock("@/lib/auth/session", () => ({}));
vi.mock("@/lib/auth/home", () => ({}));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));

const err = (message: string, details?: string) => worktimeDbError({ code: "P0001", message, details });

describe("worktimeDbError: коды 232 → ключи словаря", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  it.each([
    ["code_with_hours", "errWorktimeCodeWithHours"],
    ["duration_too_long", "errWorktimeDurationTooLong"],
    ["reason_required", "errWorktimeReasonRequired"],
    ["support_session_forbidden", "errWorktimeSupportSession"],
    ["already_voided", "errWorktimeAlreadyVoided"],
    ["bad_input", "errWorktimeBadInput"],
    ["not_found", "errRecordGone"],
    ["no_right", "errNoRightsHere"],
  ])("%s → %s", (code, key) => {
    const e = err(code);
    expect(e.digest).toBe(key);
    expect(messages.de[key]).toBeTruthy();
  });
  it("target_has_days несёт даты в тексте", () => {
    expect(err("target_has_days", "2026-02-03,2026-02-04").digest).toBe("errWorktimeTargetHasDays:03.02., 04.02.");
    expect(err("target_has_days").digest).toBe("errWorktimeTargetHasDaysPlain");
  });
  it("коды времени (232) ушли с 233 — больше не свои ключи", () => {
    expect(err("code_with_times").digest).not.toBe("errWorktimeCodeWithTimes");
    expect(err("negative_time").digest).not.toBe("errWorktimeNegativeTime");
  });
  it("чужой код — общее объяснение базы", () => {
    expect(worktimeDbError({ code: "42501", message: "permission denied for table worktime_days" }).digest).toBe("errNoRightsHere");
  });
});
