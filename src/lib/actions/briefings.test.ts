// Гард действий инструктажа: без права compliance ни одно действие не должно
// тронуть базу. Supabase — записывающая заглушка (образец —
// personnel-archive.test.ts), права мокаются на уровне auth/session.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Call = { table: string; op: string };
const calls: Call[] = [];

let canEdit = false;
let hasAccess = false;

function fakeDb() {
  return {
    from(table: string) {
      const record = (op: string) => calls.push({ table, op });
      const builder = {
        select: () => { record("select"); return builder; },
        insert: () => { record("insert"); return builder; },
        update: () => { record("update"); return builder; },
        delete: () => { record("delete"); return builder; },
        eq: () => builder,
        neq: () => builder,
        in: () => builder,
        order: () => builder,
        range: () => builder,
        single: () => builder,
        maybeSingle: () => builder,
        then: (resolve: (r: { data: unknown; error: null }) => unknown) => resolve({ data: [{ id: "ok" }], error: null }),
      };
      return builder;
    },
    storage: {
      from: () => ({
        upload: async () => ({ error: null }),
        remove: async () => ({ error: null }),
      }),
    },
  };
}

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb() }));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({
  getSessionContext: async () => ({
    userId: "u1",
    profile: { locale: "ru" },
    organization: { id: "org-1", timezone: "Europe/Berlin" },
    membership: { module_access: {} },
    isPlatformAdmin: false,
  }),
  hasOrgContext: () => true,
  // Отказ гарда правки (U3): в этих тестах общего режима нет — код как есть.
  refuseEdit: (_s: unknown, code = "Forbidden") => Object.assign(new Error(code), { name: "ActionError", digest: code }),
  editRefusalCode: (_s: unknown, code = "Forbidden") => code,
  canEditModule: () => canEdit,
  hasModuleAccess: () => hasAccess,
}));

const {
  createBriefing,
  signParticipant,
  markParticipantPaper,
  markParticipantAbsent,
  voidParticipantSignature,
  markRemainingAbsent,
  closeBriefing,
  annulBriefing,
  deleteDraftBriefing,
  recomposeParticipants,
  removePendingParticipant,
  attachPaperSheet,
  listBriefings,
  getBriefing,
  getRoundList,
  getCoverage,
} = await import("./briefings");

beforeEach(() => {
  calls.length = 0;
  canEdit = false;
  hasAccess = false;
});

describe("отказ без права compliance не трогает данные", () => {
  it("write-действия отказывают с Forbidden и не зовут базу", async () => {
    const writeCalls: Array<() => Promise<unknown>> = [
      () => createBriefing({
        category: "arbeitsschutz", title: "t", briefing_date: "2026-09-16",
        duration_minutes: 30, instructor_name: "i", job_roles: ["driver"],
      }),
      () => signParticipant({ briefingId: "b1", participantId: "p1", dataUrl: "x", locale: "ru" }),
      () => markParticipantPaper({ briefingId: "b1", participantId: "p1", dataUrl: "x", sourceDataUrl: "x" }),
      () => markParticipantAbsent({ briefingId: "b1", participantId: "p1" }),
      () => voidParticipantSignature({ briefingId: "b1", participantId: "p1", reason: "ошибка" }),
      () => markRemainingAbsent({ briefingId: "b1", reason: "конец" }),
      () => closeBriefing({ briefingId: "b1" }),
      () => annulBriefing({ briefingId: "b1", reason: "ошибка" }),
      () => deleteDraftBriefing({ briefingId: "b1" }),
      () => recomposeParticipants({ briefingId: "b1" }),
      () => removePendingParticipant({ briefingId: "b1", participantId: "p1" }),
      () => attachPaperSheet({ briefingId: "b1", path: "org-1/briefing/b1/sheet/x.pdf", participantIds: ["p1"] }),
      () => createBriefing({
        category: "datenschutz", title: "t", briefing_date: "2026-09-16", instructor_name: "i",
        job_roles: [], participant_mode: "people", employee_ids: ["e1"],
      }),
    ];
    for (const call of writeCalls) {
      await expect(call()).rejects.toMatchObject({ digest: "Forbidden" });
    }
    expect(calls).toEqual([]);
  });

  it("чтения отказывают с Forbidden и не зовут базу", async () => {
    const readCalls: Array<() => Promise<unknown>> = [
      () => listBriefings(),
      () => getBriefing({ id: "b1" }),
      () => getRoundList({ briefingId: "b1" }),
      () => getCoverage(),
    ];
    for (const call of readCalls) {
      await expect(call()).rejects.toMatchObject({ digest: "Forbidden" });
    }
    expect(calls).toEqual([]);
  });

  it("с правом на запись действие доходит до базы", async () => {
    canEdit = true;
    hasAccess = true;
    await markParticipantAbsent({ briefingId: "b1", participantId: "p1" });
    expect(calls.some((c) => c.table === "staff_briefing_participants" && c.op === "update")).toBe(true);
  });
});
