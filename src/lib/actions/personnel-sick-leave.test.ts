// Сторож addSickLeave: скан Krankenschein должен СУЩЕСТВОВАТЬ в бакете и не
// быть уже закреплённым другой строкой (QA 26.09, находки T2 и R4).
//
// T2: ночная уборка (sweepOrphanSickNotes) снимает сканы без строки старше
// суток. Форма, открытая со вчера, сохраняла больничный со ссылкой на уже
// удалённый файл — «Krankenschein öffnen» отдавал 404 при проверке кассы, и ни
// одной ошибки при сохранении.
// R4: повтор после потерянного ответа отвечал «приложи скан», хотя скан был
// приложен, а больничный уже сохранён. Теперь — свой код, и форма знает, что
// запись уже есть.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Call = { table: string; op: string };
const calls: Call[] = [];
const existsCalls: string[] = [];
/** Строки, которые «уже ссылаются» на путь скана. */
let takenRows: { id: string }[] = [];
/** Ответ хранилища на HEAD объекта. */
let objectExists = true;

function fakeDb() {
  return {
    from(table: string) {
      let op = "select";
      const builder = {
        select: () => builder,
        insert: () => { op = "insert"; calls.push({ table, op }); return builder; },
        eq: () => builder,
        limit: () => builder,
        single: () => builder,
        then: (resolve: (r: { data: unknown; error: null }) => unknown) =>
          resolve(op === "insert" ? { data: { id: "sl-1" }, error: null } : { data: takenRows, error: null }),
      };
      return builder;
    },
  };
}

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb() }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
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

const { addSickLeave } = await import("./personnel");

const EMP = "emp-1";
const PATH = `org-1/sick-notes/${EMP}/1-scan.pdf`;
const input = () => ({ employee_id: EMP, starts_on: "2026-09-26", certificate_path: PATH });

beforeEach(() => {
  calls.length = 0;
  existsCalls.length = 0;
  takenRows = [];
  objectExists = true;
});

describe("addSickLeave: скан на месте и не занят", () => {
  it("T2: файла уже нет в бакете — sickCertGone, строка не пишется", async () => {
    objectExists = false;
    await expect(addSickLeave(input())).rejects.toMatchObject({ digest: "sickCertGone" });
    expect(existsCalls).toEqual([PATH]);
    expect(calls).toEqual([]);
  });

  it("R4: путь уже у другой строки — sickCertAlreadyUsed, а не «приложи скан»", async () => {
    takenRows = [{ id: "sl-0" }];
    await expect(addSickLeave(input())).rejects.toMatchObject({ digest: "sickCertAlreadyUsed" });
    expect(calls).toEqual([]);
  });

  it("чужой путь до хранилища не доходит вовсе", async () => {
    await expect(
      addSickLeave({ ...input(), certificate_path: `org-1/sick-notes/other/1-scan.pdf` }),
    ).rejects.toMatchObject({ digest: "Forbidden" });
    expect(existsCalls).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("файл на месте и свободен — строка пишется", async () => {
    await addSickLeave(input());
    expect(existsCalls).toEqual([PATH]);
    expect(calls).toEqual([{ table: "sick_leaves", op: "insert" }]);
  });
});
