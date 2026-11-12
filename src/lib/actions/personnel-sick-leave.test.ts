// Сторож addSickLeave / attachSickNote (182 → 186).
//
// С 186 скан Krankenschein необязателен (решение владельца 26.09), но
// приложенный проходит все проверки 182:
// T2: ночная уборка снимает сканы без строки старше суток — форма, открытая со
//     вчера, не должна сохранить ссылку в пустоту (`sickCertGone`).
// R4: повтор после потерянного ответа — `sickCertAlreadyUsed`, а не «на эти дни
//     уже есть больничный»: проверка скана идёт ДО проверки пересечения.
// B1: второй больничный поверх первого — `sickLeaveOverlap`, строка не пишется.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Call = { table: string; op: string; row?: Record<string, unknown> };
const calls: Call[] = [];
const existsCalls: string[] = [];
/** Больничный, к которому уже прикреплён путь (или null). */
let attachedTo: string | null = null;
/** Пересекающиеся больничные того же человека. */
let overlapping: { id: string }[] = [];
/** Ответ хранилища на HEAD объекта. */
let objectExists = true;
/** Строка больничного для attachSickNote. */
let leaveRow: { id: string; employee_id: string } | null = { id: "sl-1", employee_id: "emp-1" };

function fakeDb() {
  return {
    from(table: string) {
      let op = "select";
      let row: Record<string, unknown> | undefined;
      const builder = {
        select: () => builder,
        insert: (r: Record<string, unknown>) => {
          op = "insert";
          row = r;
          calls.push({ table, op, row });
          return builder;
        },
        delete: () => { op = "delete"; calls.push({ table, op }); return builder; },
        eq: () => builder,
        neq: () => builder,
        lte: () => builder,
        or: () => builder,
        limit: () => builder,
        single: () => builder,
        maybeSingle: () => builder,
        then: (resolve: (r: { data: unknown; error: null }) => unknown) => {
          if (op === "insert") return resolve({ data: { id: table === "sick_leaves" ? "sl-new" : "c-1" }, error: null });
          if (op === "delete") return resolve({ data: [{ id: "sl-new" }], error: null });
          if (table === "sick_leaves") {
            // maybeSingle для attachSickNote, список — для пересечения.
            return resolve({ data: overlapping.length ? overlapping : leaveRow, error: null });
          }
          return resolve({ data: [], error: null });
        },
      };
      return builder;
    },
  };
}

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb() }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const b = {
        select: () => b,
        eq: () => b,
        limit: () => b,
        then: (resolve: (r: { data: unknown; error: null }) => unknown) =>
          resolve({ data: attachedTo ? [{ sick_leave_id: attachedTo }] : [], error: null }),
      };
      return b;
    },
    storage: {
      from: () => ({
        exists: async (path: string) => {
          existsCalls.push(path);
          return objectExists ? { data: true, error: null } : { data: false, error: { status: 400 } };
        },
      }),
    },
  }),
}));
vi.mock("@/lib/auth/session", () => ({
  getSessionContext: async () => ({
    userId: "u1",
    profile: { locale: "ru" },
    organization: { id: "org-1", timezone: "Europe/Berlin" },
    isPlatformAdmin: false,
  }),
  hasOrgContext: () => true,
  canEditModule: () => true,
  canWrite: () => true,
}));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: vi.fn() }));
vi.mock("@/lib/activity/track-server", () => ({ trackAction: async () => {} }));
vi.mock("./ownership", () => ({ assertOwned: async () => {} }));

const kmTrigger = vi.hoisted(() => ({ recomputeKmPlanLater: vi.fn() }));
vi.mock("@/lib/fuel-audit/km-plan-trigger-server", () => kmTrigger);

const { addSickLeave, attachSickNote } = await import("./personnel");

const EMP = "emp-1";
const PATH = `org-1/sick-notes/${EMP}/1-scan.pdf`;
const input = () => ({ employee_id: EMP, starts_on: "2026-09-26", certificate_path: PATH });
const ops = () => calls.map((c) => `${c.table}:${c.op}`);

beforeEach(() => {
  calls.length = 0;
  existsCalls.length = 0;
  attachedTo = null;
  overlapping = [];
  objectExists = true;
  leaveRow = { id: "sl-1", employee_id: EMP };
  kmTrigger.recomputeKmPlanLater.mockClear();
});

describe("addSickLeave: скан необязателен, приложенный проверяется", () => {
  it("без скана — больничный пишется, строки скана нет", async () => {
    await addSickLeave({ employee_id: EMP, starts_on: "2026-09-26" });
    expect(existsCalls).toEqual([]);
    expect(ops()).toEqual(["sick_leaves:insert"]);
  });

  it("больничный записан — пересчёт пробега к норме с его первого дня (открытый — без конца)", async () => {
    await addSickLeave({ employee_id: EMP, starts_on: "2026-09-26" });
    expect(kmTrigger.recomputeKmPlanLater).toHaveBeenCalledTimes(1);
    expect(kmTrigger.recomputeKmPlanLater.mock.calls[0][4]).toEqual([{ from: "2026-09-26", to: null }]);
  });

  it("со сканом — больничный и строка скана «initial»", async () => {
    await addSickLeave(input());
    expect(existsCalls).toEqual([PATH]);
    expect(ops()).toEqual(["sick_leaves:insert", "sick_leave_certificates:insert"]);
    expect(calls[1].row).toMatchObject({ file_path: PATH, kind: "initial", sick_leave_id: "sl-new" });
  });

  it("T2: файла уже нет в бакете — sickCertGone, строка не пишется", async () => {
    objectExists = false;
    await expect(addSickLeave(input())).rejects.toMatchObject({ digest: "sickCertGone" });
    expect(calls).toEqual([]);
  });

  it("R4: путь уже у строки — sickCertAlreadyUsed раньше, чем пересечение", async () => {
    attachedTo = "sl-0";
    overlapping = [{ id: "sl-0" }];
    await expect(addSickLeave(input())).rejects.toMatchObject({ digest: "sickCertAlreadyUsed" });
    expect(calls).toEqual([]);
  });

  it("B1: второй больничный на те же дни — sickLeaveOverlap, строка не пишется", async () => {
    overlapping = [{ id: "sl-0" }];
    await expect(addSickLeave({ employee_id: EMP, starts_on: "2026-09-26" })).rejects.toMatchObject({
      digest: "sickLeaveOverlap",
    });
    expect(calls).toEqual([]);
  });

  it("чужой путь до хранилища не доходит вовсе", async () => {
    await expect(
      addSickLeave({ ...input(), certificate_path: `org-1/sick-notes/other/1-scan.pdf` }),
    ).rejects.toMatchObject({ digest: "Forbidden" });
    expect(existsCalls).toEqual([]);
    expect(calls).toEqual([]);
  });
});

describe("attachSickNote: приложить потом", () => {
  it("пишет строку скана с видом", async () => {
    await attachSickNote({ sick_leave_id: "sl-1", file_path: PATH, kind: "follow_up" });
    expect(ops()).toEqual(["sick_leave_certificates:insert"]);
    expect(calls[0].row).toMatchObject({ kind: "follow_up", sick_leave_id: "sl-1" });
  });

  it("идемпотентно: тот же путь у того же больничного — успех без второй строки", async () => {
    attachedTo = "sl-1";
    await expect(attachSickNote({ sick_leave_id: "sl-1", file_path: PATH, kind: "initial" })).resolves.toEqual({ ok: true });
    expect(calls).toEqual([]);
    expect(existsCalls).toEqual([]);
  });

  it("путь другого больничного — sickCertAlreadyUsed", async () => {
    attachedTo = "sl-9";
    await expect(attachSickNote({ sick_leave_id: "sl-1", file_path: PATH, kind: "initial" })).rejects.toMatchObject({
      digest: "sickCertAlreadyUsed",
    });
  });

  it("файл не из папки сотрудника больничного — Forbidden", async () => {
    await expect(
      attachSickNote({ sick_leave_id: "sl-1", file_path: "org-1/sick-notes/other/1.pdf", kind: "initial" }),
    ).rejects.toMatchObject({ digest: "Forbidden" });
  });

  it("файл снят уборкой — sickCertGone", async () => {
    objectExists = false;
    await expect(attachSickNote({ sick_leave_id: "sl-1", file_path: PATH, kind: "initial" })).rejects.toMatchObject({
      digest: "sickCertGone",
    });
    expect(calls).toEqual([]);
  });
});
