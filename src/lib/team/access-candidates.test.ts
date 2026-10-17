import { describe, expect, it } from "vitest";
import { toAccessCandidates, type AccessCandidateRow } from "./access-candidates";

const row = (over: Partial<AccessCandidateRow>): AccessCandidateRow => ({
  id: "e1",
  full_name: "Ana",
  email: null,
  employee_code: null,
  organization_id: "d1",
  user_id: null,
  archived_at: null,
  ...over,
});

describe("toAccessCandidates", () => {
  it("только без аккаунта, не в архиве, в своих локациях; по имени", () => {
    const out = toAccessCandidates(
      [
        row({ id: "z", full_name: "Zoe", organization_id: "d2", email: " zoe@x.test ", employee_code: "17" }),
        row({ id: "a", full_name: "Ana" }),
        row({ id: "linked", user_id: "u1" }),
        row({ id: "arch", archived_at: "2026-10-01" }),
        row({ id: "foreign", organization_id: "dX" }),
        row({ id: "noname", full_name: "  " }),
      ],
      ["d1", "d2"],
    );
    expect(out).toEqual([
      { id: "a", name: "Ana", email: "", employeeCode: null, organizationId: "d1" },
      { id: "z", name: "Zoe", email: "zoe@x.test", employeeCode: "17", organizationId: "d2" },
    ]);
  });

  it("пусто — пустой список, а не ошибка", () => {
    expect(toAccessCandidates([], ["d1"])).toEqual([]);
  });
});
