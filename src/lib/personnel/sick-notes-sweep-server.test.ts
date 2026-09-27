// Сторож бага 182 (на проде до 186): ночная уборка снимала живой скан после
// переезда человека в другое депо.
//
// move_employee_to_location меняет organization_id у sick_leaves (а с 186 — и у
// строк сканов), но файл остаётся под префиксом СТАРОГО депо. Уборка сверяла
// папку депо A только со строками депо A — строка уже в депо B, путь «ничей», и
// через сутки скан исчезал. Теперь список ссылок общий для всей базы.
import { beforeEach, describe, expect, it, vi } from "vitest";

const DEPOT_A = "aaaaaaaa-0000-0000-0000-000000000001";
const DEPOT_B = "bbbbbbbb-0000-0000-0000-000000000002";
const EMP = "eeeeeeee-0000-0000-0000-000000000003";
const MOVED = `${DEPOT_A}/sick-notes/${EMP}/1-scan.pdf`;
const ORPHAN = `${DEPOT_A}/sick-notes/${EMP}/2-orphan.pdf`;
const OLD = "2026-09-20T10:00:00Z";

let removed: string[] = [];
/** Строки сканов: путь и организация СТРОКИ (после переезда — депо B). */
let certRows: { file_path: string; organization_id: string }[] = [];
let certError: { message: string } | null = null;

function query(rowsFor: () => { data: unknown[]; error: unknown }) {
  const b = {
    select: () => b,
    not: () => b,
    eq: () => b,
    order: () => b,
    range: () => b,
    then: (resolve: (r: unknown) => unknown) => resolve(rowsFor()),
  };
  return b;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      if (table === "organizations") {
        return { select: async () => ({ data: [{ id: DEPOT_A }, { id: DEPOT_B }], error: null }) };
      }
      if (table === "sick_leave_certificates") {
        return query(() => ({ data: certError ? [] : certRows, error: certError }));
      }
      // Колонка 182 после 186 новым кодом не пишется.
      return query(() => ({ data: [], error: null }));
    },
    storage: {
      from: () => ({
        list: async (prefix: string) => {
          if (prefix === `${DEPOT_A}/sick-notes`) return { data: [{ id: null, name: EMP }], error: null };
          if (prefix === `${DEPOT_A}/sick-notes/${EMP}`) {
            return {
              data: [
                { id: "f1", name: "1-scan.pdf", created_at: OLD },
                { id: "f2", name: "2-orphan.pdf", created_at: OLD },
              ],
              error: null,
            };
          }
          return { data: [], error: null };
        },
        remove: async (paths: string[]) => {
          removed.push(...paths);
          return { error: null };
        },
      }),
    },
  }),
}));

const { sweepOrphanSickNotes } = await import("./sick-notes-sweep-server");

beforeEach(() => {
  removed = [];
  certError = null;
  // Человек переехал из депо A в B: строка скана в B, файл — под A.
  certRows = [{ file_path: MOVED, organization_id: DEPOT_B }];
});

describe("уборка сканов после переезда человека", () => {
  it("не снимает скан, строка которого переехала в другое депо", async () => {
    await sweepOrphanSickNotes(Date.parse("2026-09-26T12:00:00Z"));
    expect(removed).not.toContain(MOVED);
    expect(removed).toEqual([ORPHAN]);
  });

  it("не прочитали ссылки — не удаляет ничего", async () => {
    certError = { message: "boom" };
    const r = await sweepOrphanSickNotes(Date.parse("2026-09-26T12:00:00Z"));
    expect(removed).toEqual([]);
    expect(r.errors).toBe(1);
  });
});
