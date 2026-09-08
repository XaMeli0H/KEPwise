import { describe, expect, it } from "vitest";
import { JOB_ROLE_KEY, JOB_ROLE_ORDER, isJobRole } from "./job-roles";
import { messages } from "@/lib/i18n/messages";
import { JOB_ROLES } from "@/types/database";

describe("job roles", () => {
  it("has a translation key for every role in the database list", () => {
    for (const role of JOB_ROLES) {
      expect(JOB_ROLE_KEY[role], `no key for ${role}`).toBeTruthy();
    }
  });

  it("every key actually exists in the messages catalogue", () => {
    for (const key of Object.values(JOB_ROLE_KEY)) {
      expect(messages.de, `missing message ${key}`).toHaveProperty(key);
    }
  });

  it("keeps the driver first — the most common role in a KEP company", () => {
    expect(JOB_ROLE_ORDER[0]).toBe("driver");
    expect(JOB_ROLE_ORDER.at(-1)).toBe("other");
  });

  it("rejects anything that is not a known role", () => {
    expect(isJobRole("driver")).toBe(true);
    expect(isJobRole("ceo")).toBe(false);
    expect(isJobRole(null)).toBe(false);
  });
});
