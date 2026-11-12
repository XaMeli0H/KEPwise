import { beforeEach, describe, expect, it, vi } from "vitest";

let stored: { flex_km_norm: number | null } | null = null;
let upsertRows: unknown[] = [{ organization_id: "org-1" }];
const upserts: Record<string, unknown>[] = [];
let editModules = new Set(["scheduling"]);
// Право «изменять» без биллинг-гейта и сам гейт — по отдельности, как в session.ts.
let rightModules = new Set(["scheduling"]);
let writable = true;

function db() {
  return {
    from(table: string) {
      let op = "select";
      const b = {
        select: () => b,
        eq: () => b,
        maybeSingle: () => b,
        upsert: (row: Record<string, unknown>) => { op = "upsert"; upserts.push({ table, ...row }); return b; },
        then: (resolve: (r: { data: unknown; error: null }) => unknown) =>
          resolve(op === "upsert" ? { data: upsertRows, error: null } : { data: stored, error: null }),
      };
      return b;
    },
  };
}

const audit = vi.hoisted(() => ({ recordAuditEvent: vi.fn() }));
const recompute = vi.hoisted(() => ({ recomputeFindingsQuietly: vi.fn(async () => {}), currentAndPreviousHalves: () => ["2026-11-H1", "2026-10-H2"] }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => db() }));
vi.mock("@/lib/auth/session", () => ({
  getSessionContext: async () => ({ userId: "u1", organization: { id: "org-1", timezone: "Europe/Berlin" } }),
  hasOrgContext: () => true,
  canEditModule: (_s: unknown, m: string) => editModules.has(m),
  hasModuleEditRight: (_s: unknown, m: string) => rightModules.has(m),
  canWrite: () => writable,
  refuseEdit: () => Object.assign(new Error("Forbidden"), { digest: "Forbidden" }),
  SubscriptionReadOnlyError: class extends Error {
    digest = "subscription_read_only";
  },
}));
vi.mock("@/lib/audit/log", () => audit);
vi.mock("@/lib/activity/track-server", () => ({ trackAction: async () => {} }));
vi.mock("@/lib/fuel-audit/findings-server", () => recompute);

const { saveFlexNorm } = await import("./scheduling");

beforeEach(() => {
  stored = null;
  upsertRows = [{ organization_id: "org-1" }];
  upserts.length = 0;
  editModules = new Set(["scheduling"]);
  rightModules = new Set(["scheduling"]);
  writable = true;
  vi.clearAllMocks();
});

describe("saveFlexNorm — норма для курьеров без тура", () => {
  it("новая норма: запись, журнал аудита, пересчёт двух месяцев", async () => {
    expect(await saveFlexNorm({ kmNorm: "200" })).toEqual({ ok: true, saved: true });
    expect(upserts).toEqual([{ table: "tour_settings", organization_id: "org-1", flex_km_norm: 200 }]);
    expect(audit.recordAuditEvent).toHaveBeenCalledWith(expect.objectContaining({
      organizationId: "org-1", actorId: "u1", entityType: "tour_settings", action: "flex_norm_saved", payload: { from: null, to: 200 },
    }));
    expect(recompute.recomputeFindingsQuietly).toHaveBeenCalledTimes(1);
    expect(recompute.recomputeFindingsQuietly).toHaveBeenCalledWith("org-1", "Europe/Berlin", "scheduling: flex norm", { halves: ["2026-11-H1", "2026-10-H2"] });
  });
  it("кадровик без планирования тоже может", async () => {
    editModules = new Set(["hr"]);
    expect((await saveFlexNorm({ kmNorm: 180 })).ok).toBe(true);
  });
  it("то же число — успех без записи и без пересчёта", async () => {
    stored = { flex_km_norm: 200 };
    expect(await saveFlexNorm({ kmNorm: "200" })).toEqual({ ok: true, saved: false });
    expect(upserts).toEqual([]);
    expect(recompute.recomputeFindingsQuietly).not.toHaveBeenCalled();
  });
  it("убрать норму — запись null", async () => {
    stored = { flex_km_norm: 200 };
    expect(await saveFlexNorm({ clear: true })).toEqual({ ok: true, saved: true });
    expect(upserts).toEqual([{ table: "tour_settings", organization_id: "org-1", flex_km_norm: null }]);
    expect(audit.recordAuditEvent).toHaveBeenCalledWith(expect.objectContaining({ payload: { from: 200, to: null } }));
  });
  it("ноль строк в ответе — отказ, без журнала и пересчёта", async () => {
    upsertRows = [];
    expect(await saveFlexNorm({ kmNorm: 200 })).toEqual({ ok: false, error: "Forbidden" });
    expect(audit.recordAuditEvent).not.toHaveBeenCalled();
    expect(recompute.recomputeFindingsQuietly).not.toHaveBeenCalled();
  });
  it("число вне 1..2000 и пустое поле — коды, без записи", async () => {
    expect(await saveFlexNorm({ kmNorm: "2001" })).toEqual({ ok: false, error: "tourNormBad" });
    expect(await saveFlexNorm({ kmNorm: "" })).toEqual({ ok: false, error: "tourNormNothing" });
    expect(upserts).toEqual([]);
  });
  it("без права «изменять» в планировании и кадрах — отказ до базы", async () => {
    editModules = new Set(["fleet"]);
    rightModules = new Set(["fleet"]);
    await expect(saveFlexNorm({ kmNorm: 200 })).rejects.toMatchObject({ digest: "Forbidden" });
    expect(upserts).toEqual([]);
  });
  it("право есть, а фирма «только чтение» (подписка) — настоящая причина, а не «нет прав»", async () => {
    editModules = new Set();
    rightModules = new Set(["hr"]);
    writable = false;
    await expect(saveFlexNorm({ kmNorm: 200 })).rejects.toMatchObject({ digest: "subscription_read_only" });
    expect(upserts).toEqual([]);
  });
  it("права нет и фирма «только чтение» — по-прежнему «нет прав»", async () => {
    editModules = new Set();
    rightModules = new Set(["fleet"]);
    writable = false;
    await expect(saveFlexNorm({ kmNorm: 200 })).rejects.toMatchObject({ digest: "Forbidden" });
  });
});
