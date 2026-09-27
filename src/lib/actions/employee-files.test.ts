// Сторож файлов сотрудника и восстановления (ночной аудит 27.09).
//
// S3-M4: путь файла документа берётся из СТРОКИ, а колонку file_path правит
//        любой, кому RLS даёт update (в т.ч. автопарк). Удаление идёт служебным
//        ключом — значит, путь обязан быть папкой именно сотрудника строки под
//        локациями своей компании; сканы Krankenschein сюда не проходят.
// S2-M2: после переезда документ лежит под старым депо — удаление и замена
//        обязаны его снять, а не падать Forbidden с сиротой в бакете.
// LM6:   discardUploadedEmployeeFile — право как у загрузки (скан: hr|scheduling,
//        документ: hr|fleet), ссылки проверяются глобально, не в одной локации.
// S2-M5: стёртого по ст. 17 не восстанавливаем.
import { beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "11111111-1111-1111-1111-111111111111";
const OLD = "22222222-2222-2222-2222-222222222222";
const FOREIGN = "33333333-3333-3333-3333-333333333333";
const EMP = "44444444-4444-4444-4444-444444444444";
const OTHER_EMP = "55555555-5555-5555-5555-555555555555";

let rights: Record<string, boolean> = {};
let docRow: Record<string, unknown> | null = null;
let restoreRows: { id: string }[] = [];
let archiveReason: string | null = null;
const removed: string[][] = [];
/** Фильтры запросов служебного ключа к таблицам ссылок. */
const adminFilters: string[] = [];

function userDb() {
  return {
    from(table: string) {
      let op = "select";
      const b = {
        select: () => b,
        update: () => { op = "update"; return b; },
        delete: () => { op = "delete"; return b; },
        eq: () => b,
        or: () => b,
        in: () => b,
        maybeSingle: () => b,
        single: () => b,
        then: (resolve: (r: { data: unknown; error: null }) => unknown) => {
          if (table === "employee_documents" && op === "delete") return resolve({ data: docRow ? [docRow] : [], error: null });
          if (table === "employees" && op === "update") return resolve({ data: restoreRows, error: null });
          if (table === "employees") return resolve({ data: { archive_reason: archiveReason }, error: null });
          return resolve({ data: null, error: null });
        },
      };
      return b;
    },
  };
}

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => userDb() }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async (name: string) =>
      name === "company_org_ids" ? { data: [ORG, OLD], error: null } : { data: null, error: null },
    from: (table: string) => {
      const b = {
        select: () => b,
        eq: (col: string) => { adminFilters.push(`${table}.${col}`); return b; },
        limit: () => b,
        then: (resolve: (r: { data: unknown; error: null }) => unknown) => resolve({ data: [], error: null }),
      };
      return b;
    },
    storage: {
      from: () => ({
        remove: async (paths: string[]) => {
          removed.push(paths);
          return { error: null };
        },
      }),
    },
  }),
}));
vi.mock("@/lib/auth/session", () => ({
  getSessionContext: async () => ({
    userId: "u1",
    profile: { locale: "ru" },
    organization: { id: ORG, parent_id: null, timezone: "Europe/Berlin" },
    isPlatformAdmin: false,
  }),
  hasOrgContext: () => true,
  canEditModule: (_s: unknown, m: string) => Boolean(rights[m]),
  canWrite: () => true,
}));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: vi.fn() }));
vi.mock("@/lib/activity/track-server", () => ({ trackAction: async () => {} }));
vi.mock("./ownership", () => ({ assertOwned: async () => {} }));

const { deleteEmployeeDocument, discardUploadedEmployeeFile, restoreEmployee } = await import("./personnel");

beforeEach(() => {
  rights = { hr: true };
  docRow = null;
  restoreRows = [];
  archiveReason = null;
  removed.length = 0;
  adminFilters.length = 0;
});

describe("удаление документа: граница файла по строке (S3-M4, S2-M2)", () => {
  it("свой файл в папке сотрудника — снимается", async () => {
    const path = `${ORG}/employee-docs/${EMP}/1-contract.pdf`;
    docRow = { id: "d1", employee_id: EMP, file_path: path };
    await deleteEmployeeDocument({ id: "d1", employee_id: EMP });
    expect(removed).toEqual([[path]]);
  });

  it("после переезда: файл под старым депо той же компании — снимается", async () => {
    const path = `${OLD}/employee-docs/${EMP}/1-contract.pdf`;
    docRow = { id: "d1", employee_id: EMP, file_path: path };
    await deleteEmployeeDocument({ id: "d1", employee_id: EMP });
    expect(removed).toEqual([[path]]);
  });

  it("путь переписан на скан Krankenschein — файл не трогаем", async () => {
    docRow = { id: "d1", employee_id: EMP, file_path: `${ORG}/sick-notes/${EMP}/1-au.pdf` };
    await deleteEmployeeDocument({ id: "d1", employee_id: EMP });
    expect(removed).toEqual([]);
  });

  it("путь переписан на документ другого сотрудника — файл не трогаем", async () => {
    docRow = { id: "d1", employee_id: EMP, file_path: `${ORG}/employee-docs/${OTHER_EMP}/1-contract.pdf` };
    await deleteEmployeeDocument({ id: "d1", employee_id: EMP });
    expect(removed).toEqual([]);
  });

  it("путь чужой фирмы — файл не трогаем", async () => {
    docRow = { id: "d1", employee_id: EMP, file_path: `${FOREIGN}/employee-docs/${EMP}/1-contract.pdf` };
    await deleteEmployeeDocument({ id: "d1", employee_id: EMP });
    expect(removed).toEqual([]);
  });
});

describe("discardUploadedEmployeeFile: право как у загрузки (LM6)", () => {
  const scan = `${ORG}/sick-notes/${EMP}/1-au.pdf`;
  const doc = `${ORG}/employee-docs/${EMP}/1-contract.pdf`;

  it("скан — автопарку нельзя", async () => {
    rights = { fleet: true };
    await expect(discardUploadedEmployeeFile(scan)).resolves.toEqual({ ok: false });
    expect(removed).toEqual([]);
  });

  it("скан — планированию можно; ссылки проверены без фильтра по организации", async () => {
    rights = { scheduling: true };
    await expect(discardUploadedEmployeeFile(scan)).resolves.toEqual({ ok: true });
    expect(removed).toEqual([[scan]]);
    expect(adminFilters).toEqual(["employee_documents.file_path", "sick_leave_certificates.file_path"]);
  });

  it("документ — планированию нельзя, автопарку можно", async () => {
    rights = { scheduling: true };
    await expect(discardUploadedEmployeeFile(doc)).resolves.toEqual({ ok: false });
    rights = { fleet: true };
    await expect(discardUploadedEmployeeFile(doc)).resolves.toEqual({ ok: true });
  });

  it("фото и вложенные пути — никогда", async () => {
    await expect(discardUploadedEmployeeFile(`${ORG}/employees/${EMP}/photo.jpg`)).resolves.toEqual({ ok: false });
    await expect(discardUploadedEmployeeFile(`${ORG}/employee-docs/${EMP}/../x.pdf`)).resolves.toEqual({ ok: false });
    expect(removed).toEqual([]);
  });
});

describe("restoreEmployee (S2-M5)", () => {
  it("стёртого по ст. 17 не возвращает — свой код", async () => {
    archiveReason = "DSGVO Art. 17";
    await expect(restoreEmployee({ id: EMP })).rejects.toMatchObject({ digest: "errRestoreErased" });
  });

  it("ноль строк без стирания — отказ прав, а не молчаливый успех", async () => {
    await expect(restoreEmployee({ id: EMP })).rejects.toMatchObject({ digest: "errNoRightsHere" });
  });

  it("обычный архивный — восстанавливается", async () => {
    restoreRows = [{ id: EMP }];
    await expect(restoreEmployee({ id: EMP })).resolves.toBeUndefined();
  });
});
