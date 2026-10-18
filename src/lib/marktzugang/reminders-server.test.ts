// Письма Marktzugang двум ответственным (271): база адресатов — оба ответственных
// с правом; одно письмо на человека — ответственный, он же владелец, второго не получает.
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/push/send-server", () => ({ sendPushToUsers: async () => new Set() }));
vi.mock("@/lib/email/send", () => ({ sendEmail: async () => true }));

const { maRecipients } = await import("./reminders-server");

const m = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  user_id: `u-${id}`,
  is_owner: false,
  is_active: true,
  module_access: { marktzugang: "view" } as Record<string, string> | null,
  ...over,
});
const owner = m("owner", { is_owner: true, module_access: {} });
const rows = (...ids: string[]) =>
  ids.map((member_id, i) => ({ category: "marktzugang" as const, member_id, slot: (i + 1) as 1 | 2 }));
const item = (key: string, escalate = false) => ({ key, escalate });

describe("maRecipients — два ответственных", () => {
  it("двое ответственных, один из них владелец: ровно два письма, у обоих «как ответственный»", () => {
    const out = maRecipients([owner, m("A")], rows("A", "owner"), [item("k1"), item("k2", true)]);
    expect([...out.keys()].sort()).toEqual(["u-A", "u-owner"]);
    expect(out.get("u-owner")!.items.map((p) => p.key)).toEqual(["k1", "k2"]);
    expect(out.get("u-owner")!.asResponsible).toBe(true);
    expect(out.get("u-A")!.asResponsible).toBe(true);
  });

  it("один ответственный — как было: он, владелец только при эскалации и не «как ответственный»", () => {
    const out = maRecipients([owner, m("A")], rows("A"), [item("k1"), item("k2", true)]);
    expect(out.get("u-A")!.items.map((p) => p.key)).toEqual(["k1", "k2"]);
    expect(out.get("u-owner")!.items.map((p) => p.key)).toEqual(["k2"]);
    expect(out.get("u-owner")!.asResponsible).toBe(false);
  });

  it("второй без права выпадает, первый получает", () => {
    const out = maRecipients([owner, m("A"), m("B", { module_access: { hr: "edit" } })], rows("A", "B"), [item("k1")]);
    expect([...out.keys()]).toEqual(["u-A"]);
  });

  it("оба отключены — владельцам и админам, без пометки «как ответственный»", () => {
    const admin = m("adm", { module_access: { admin: "edit" } });
    const out = maRecipients(
      [owner, admin, m("A", { is_active: false }), m("B", { is_active: false })],
      rows("A", "B"),
      [item("k1")],
    );
    expect([...out.keys()].sort()).toEqual(["u-adm", "u-owner"]);
    expect([...out.values()].every((v) => !v.asResponsible)).toBe(true);
  });
});
