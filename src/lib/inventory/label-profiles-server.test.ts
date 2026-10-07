// Профиль ленты для печати картинками (readTapeProfile): по id И по головной фирме, numeric
// строкой нормализуется, сбой чтения — 500 (а не «профиля нет»), изменённый — 409, модель
// или лента вне каталога — 422. Перенесено из тестов PDF ленты, когда его убрали (07.10).
import { beforeEach, describe, expect, it, vi } from "vitest";

const PID = "3f2b8c1e-5a7d-4e90-8b1c-2d4f6a8c0e12";
const UPDATED = "2026-10-07T10:00:00+00:00";

let profile: Record<string, unknown> | null = null;
let readError: { message: string } | null = null;
const eqs: Array<[string, unknown]> = [];

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => {
      const q = {
        select: () => q,
        eq: (col: string, val: unknown) => {
          eqs.push([col, val]);
          return q;
        },
        maybeSingle: async () => ({ data: readError ? null : profile, error: readError }),
      };
      return q;
    },
  }),
}));

const { readTapeProfile } = await import("./label-profiles-server");
type Session = import("@/lib/auth/session").OrgSessionContext;

const head = { organization: { id: "org-1", parent_id: null }, company: null } as unknown as Session;
const location = { organization: { id: "loc-2", parent_id: "org-1" }, company: null } as unknown as Session;
const good = () => ({ id: PID, model: "PT-P750W", tape_mm: 12, updated_at: UPDATED });

beforeEach(() => {
  profile = good();
  readError = null;
  eqs.length = 0;
});

describe("readTapeProfile", () => {
  it("годный профиль — модель и лента; ищется по id и фирме", async () => {
    expect(await readTapeProfile(head, PID, "2026-10-07T10:00:00Z")).toEqual({ ok: true, model: "PT-P750W", mm: 12 });
    expect(eqs).toContainEqual(["id", PID]);
    expect(eqs).toContainEqual(["organization_id", "org-1"]);
  });

  it("локация: фирма — головная организация (parent_id)", async () => {
    await readTapeProfile(location, PID, UPDATED);
    expect(eqs).toContainEqual(["organization_id", "org-1"]);
  });

  it("tape_mm строкой из numeric — число", async () => {
    profile = { ...good(), tape_mm: "12.0" };
    expect(await readTapeProfile(head, PID, UPDATED)).toEqual({ ok: true, model: "PT-P750W", mm: 12 });
  });

  it("профиля нет — 404 invLblProfileGone", async () => {
    profile = null;
    expect(await readTapeProfile(head, PID, UPDATED)).toEqual({ ok: false, status: 404, code: "invLblProfileGone" });
  });

  it("изменён после превью или метка не дата — 409", async () => {
    expect(await readTapeProfile(head, PID, "2026-10-07T09:00:00Z")).toMatchObject({ status: 409, code: "invLblProfileChanged" });
    expect(await readTapeProfile(head, PID, "не дата")).toMatchObject({ status: 409 });
  });

  it("модель вне каталога (в т. ч. PT-P900 — без телефона ленту не напечатать) или лента — 422", async () => {
    for (const p of [{ model: "PT-X999" }, { model: "PT-P900" }, { tape_mm: 7 }]) {
      profile = { ...good(), ...p };
      expect(await readTapeProfile(head, PID, UPDATED)).toEqual({ ok: false, status: 422, code: "invLblProfileUnsupported" });
    }
  });

  it("сбой чтения — 500, а не «профиля нет»", async () => {
    readError = { message: "boom" };
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await readTapeProfile(head, PID, UPDATED)).toEqual({ ok: false, status: 500, code: "rptErrBuild" });
    } finally {
      spy.mockRestore();
    }
  });
});
