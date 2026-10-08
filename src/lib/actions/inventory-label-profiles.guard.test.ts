// Профили принтеров (235): ноль строк на update/delete ПОСЛЕ пройденного гарда — это
// «профиля больше нет» (его удалил кто-то другой), а не «нет прав». Клиент по этому коду
// обновляет список; без права — отказ до базы.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Call = { table: string; op: string };
const calls: Call[] = [];
let canEdit = true;
let rows: { id: string }[] = [{ id: "p1" }];

function fakeDb() {
  return {
    from(table: string) {
      const call: Call = { table, op: "select" };
      const builder = {
        select: () => builder,
        update: () => { call.op = "update"; return builder; },
        delete: () => { call.op = "delete"; return builder; },
        eq: () => builder,
        then: (resolve: (r: { data: unknown; error: null }) => unknown) => {
          calls.push(call);
          return resolve({ data: rows, error: null });
        },
      };
      return builder;
    },
  };
}

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb() }));
vi.mock("@/lib/auth/session", () => ({
  getSessionContext: async () => ({
    userId: "u1",
    organization: { id: "org-1", parent_id: null, timezone: "Europe/Berlin" },
    company: { id: "org-1" },
    membership: { module_access: {} },
  }),
  hasOrgContext: () => true,
  // Отказ гарда правки (U3): в этих тестах общего режима нет — код как есть.
  refuseEdit: (_s: unknown, code = "Forbidden") => Object.assign(new Error(code), { name: "ActionError", digest: code }),
  editRefusalCode: (_s: unknown, code = "Forbidden") => code,
  // Гард «Инвентаря» (требование 08.10) не знает «Все локации»: право без учёта режима + подписка.
  moduleEditRightIgnoringScope: () => canEdit,
  canWrite: () => true,
  SubscriptionReadOnlyError: class extends Error {},
}));

const { updateLabelProfile, deleteLabelProfile } = await import("./inventory-label-profiles");

const ID = "11111111-2222-4333-8444-555555555555";
const INPUT = { name: "Büro · PT-P750W", model: "PT-P750W", tapeMm: 24 };

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return (e as { digest?: string }).digest ?? "";
  }
  return "ok";
}

beforeEach(() => {
  calls.length = 0;
  canEdit = true;
  rows = [{ id: "p1" }];
});

describe("профиль принтера, которого уже нет", () => {
  it("правка: ноль строк — invLblProfileGone, не errNoRightsHere", async () => {
    rows = [];
    expect(await codeOf(updateLabelProfile(ID, INPUT))).toBe("invLblProfileGone");
    expect(calls).toEqual([{ table: "inventory_label_profiles", op: "update" }]);
  });

  it("удаление: ноль строк — invLblProfileGone", async () => {
    rows = [];
    expect(await codeOf(deleteLabelProfile(ID))).toBe("invLblProfileGone");
    expect(calls).toEqual([{ table: "inventory_label_profiles", op: "delete" }]);
  });

  it("строка нашлась — успех", async () => {
    expect(await codeOf(updateLabelProfile(ID, INPUT))).toBe("ok");
    expect(await codeOf(deleteLabelProfile(ID))).toBe("ok");
  });

  it("без права — errNoRightsHere и ни одного запроса", async () => {
    canEdit = false;
    expect(await codeOf(deleteLabelProfile(ID))).toBe("errNoRightsHere");
    expect(calls).toEqual([]);
  });
});
