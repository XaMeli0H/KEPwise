// Гард библиотеки материалов: без права `compliance` ни ссылка на образец, ни
// копия в хранилище фирмы не должны случиться.
//
// Почему это сторож, а не формальность: файл образца лежит в ПЛАТФОРМЕННОМ
// бакете без единой клиентской политики, и подписывает ссылку на него
// СЕРВИСНЫЙ ключ. Сервисный ключ RLS не спрашивает — значит между чужим
// вызовом и файлом стоит ровно одна вещь: гард в начале действия. Забытый
// `await` перед проверкой не поймает ни сборка, ни типы.
//
// Второе, что здесь проверяется: путь к файлу НИКОГДА не берётся из аргумента.
// Действие получает id редакции и читает путь из реестра — иначе подписанную
// ссылку можно было бы выпросить на любой объект платформенного бакета.
//
// Третье (ревью 20.09): копия образца делается при СОЗДАНИИ ведомости, и
// только если образец той же темы. Отдельного действия «взять образец» больше
// нет — оно копировало файл в момент выбора и оставляло сироту в бакете фирмы
// каждый раз, когда человек передумывал.
import { beforeEach, describe, expect, it, vi } from "vitest";

const storageCalls: string[] = [];
const rpcCalls: string[] = [];
/** Путь, на который попросили подписать ссылку: он обязан прийти из реестра. */
let signedPath: string | null = null;
let uploadedPath: string | null = null;
/** Что уехало в базу: по этим строкам видно, с каким материалом создалась ведомость. */
const inserted: { table: string; payload: Record<string, unknown> }[] = [];

let canEdit = false;
let hasAccess = false;

/** Одна редакция в реестре — та, что отдаёт briefing_templates_list(). */
const ROW = {
  id: "11111111-1111-1111-1111-111111111111",
  category: "gesamtunterweisung",
  variant: "driver",
  locale: "ru",
  edition_date: "2026-09-20",
  version_label: "2026.1",
  storage_path: "gesamtunterweisung/driver/ru/2026-09-20-v2026.1.pdf",
  file_name: "Gesamtunterweisung_Paketzustellung_RU.pdf",
  law_note: "§ 12 ArbSchG",
  created_at: "2026-09-20T10:00:00Z",
};

function fakeDb() {
  return {
    rpc: async (name: string) => {
      rpcCalls.push(name);
      return { data: [ROW], error: null };
    },
    from(table: string) {
      const builder = {
        select: () => builder,
        insert: (payload: Record<string, unknown>) => {
          inserted.push({ table, payload });
          return builder;
        },
        update: () => builder,
        delete: () => builder,
        eq: () => builder,
        order: () => builder,
        range: () => builder,
        single: () => builder,
        maybeSingle: () => builder,
        then: (resolve: (r: { data: unknown; error: null }) => unknown) =>
          resolve({ data: [{ id: "b1" }], error: null }),
      };
      return builder;
    },
    storage: {
      from: (bucket: string) => ({
        download: async () => {
          storageCalls.push(`download:${bucket}`);
          return { data: new Blob(["pdf"]), error: null };
        },
        upload: async (path: string) => {
          storageCalls.push(`upload:${bucket}`);
          uploadedPath = path;
          return { error: null };
        },
        createSignedUrl: async (path: string) => {
          storageCalls.push(`sign:${bucket}`);
          signedPath = path;
          return { data: { signedUrl: "https://example.test/signed" }, error: null };
        },
      }),
    },
  };
}

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => fakeDb() }));
vi.mock("@/lib/activity/track-server", () => ({ trackAction: vi.fn() }));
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

const { briefingTemplateDownloadUrl } = await import("./briefing-templates");
const { createBriefing } = await import("./briefings");

/** Ведомость, которую заводит мастер: всё то же, меняется только материал. */
function draft(over: Record<string, unknown> = {}) {
  return {
    category: "gesamtunterweisung" as const,
    title: "Jahresunterweisung",
    briefing_date: "2026-09-20",
    instructor_name: "Petru",
    job_roles: ["driver" as const],
    ...over,
  };
}

beforeEach(() => {
  storageCalls.length = 0;
  rpcCalls.length = 0;
  inserted.length = 0;
  signedPath = null;
  uploadedPath = null;
  canEdit = false;
  hasAccess = false;
});

describe("без права «Compliance» библиотека закрыта целиком", () => {
  it("ссылка и копия отказывают и не трогают ни реестр, ни бакет", async () => {
    await expect(briefingTemplateDownloadUrl(ROW.id)).rejects.toMatchObject({ digest: "Forbidden" });
    await expect(createBriefing(draft({ material_template_id: ROW.id }))).rejects.toMatchObject({
      digest: "Forbidden",
    });
    expect(rpcCalls).toEqual([]);
    expect(storageCalls).toEqual([]);
    expect(inserted).toEqual([]);
  });
});

describe("права «просмотр» хватает на ссылку и не хватает на копию", () => {
  beforeEach(() => {
    hasAccess = true;
    canEdit = false;
  });

  it("ссылка подписывается на путь ИЗ РЕЕСТРА, а не из аргумента", async () => {
    await expect(briefingTemplateDownloadUrl(ROW.id)).resolves.toContain("https://");
    expect(signedPath).toBe(ROW.storage_path);
    expect(storageCalls).toContain("sign:briefing-templates");
    // Не `.from("briefing_templates")`: у таблицы политик нет вовсе.
    expect(rpcCalls).toEqual(["briefing_templates_list"]);
  });

  it("копия в фирму — Forbidden, бакет не тронут", async () => {
    await expect(createBriefing(draft({ material_template_id: ROW.id }))).rejects.toMatchObject({
      digest: "Forbidden",
    });
    expect(storageCalls).toEqual([]);
  });

  it("выдуманный id — отказ по реестру, а не подписанная ссылка на чужой путь", async () => {
    await expect(
      briefingTemplateDownloadUrl("22222222-2222-2222-2222-222222222222"),
    ).rejects.toMatchObject({ digest: "errTemplateMissing" });
    expect(storageCalls).toEqual([]);
  });

  it("id не в форме uuid до реестра не доходит", async () => {
    await expect(briefingTemplateDownloadUrl("../../etc/passwd")).rejects.toMatchObject({
      digest: "errValueUnsupported",
    });
    expect(rpcCalls).toEqual([]);
    expect(storageCalls).toEqual([]);
  });
});

describe("копия образца делается при создании ведомости", () => {
  beforeEach(() => {
    hasAccess = true;
    canEdit = true;
  });

  it("образец скачивается из платформенного бакета и кладётся в documents", async () => {
    await createBriefing(draft({ material_template_id: ROW.id, material_variant: "driver" }));
    expect(storageCalls).toEqual(["download:briefing-templates", "upload:documents"]);
    // Путь складывается только из наших значений — собственную проверку
    // createBriefing он проходит по построению: префикс организации и .pdf.
    expect(uploadedPath).toMatch(/^org-1\/briefings\/\d+-vorlage-gesamtunterweisung-driver-ru\.pdf$/);

    const row = inserted.find((x) => x.table === "staff_briefings")?.payload ?? {};
    expect(row.material_path).toBe(uploadedPath);
    expect(row.material_template_id).toBe(ROW.id);
    // Имя печатается в Nachweis: немецкое название темы, язык бланка и редакция.
    expect(String(row.material_name)).toContain("Gesamtunterweisung Paketzustellung");
    expect(String(row.material_name)).toContain("(RU)");
  });

  it("выдуманный id — отказ по реестру, ведомость не заводится", async () => {
    await expect(
      createBriefing(draft({ material_template_id: "22222222-2222-2222-2222-222222222222" })),
    ).rejects.toMatchObject({ digest: "errTemplateMissing" });
    expect(storageCalls).toEqual([]);
    expect(inserted).toEqual([]);
  });

  it("образец другой темы не доезжает до ведомости", async () => {
    // Так выглядит выбор, переживший смену темы в форме: бланк водителя остался
    // от годового инструктажа, а ведомость заводят про защиту данных.
    await expect(
      createBriefing(draft({ category: "datenschutz", material_template_id: ROW.id })),
    ).rejects.toMatchObject({ digest: "errTemplateMismatch" });
    expect(storageCalls).toEqual([]);
    expect(inserted).toEqual([]);
  });

  it("та же тема, но чужой вариант — тоже отказ", async () => {
    // Категория одна (годовой инструктаж), бланки разные: офисному работнику
    // нельзя подсунуть водительский.
    await expect(
      createBriefing(draft({ material_template_id: ROW.id, material_variant: "office" })),
    ).rejects.toMatchObject({ digest: "errTemplateMismatch" });
    expect(storageCalls).toEqual([]);
    expect(inserted).toEqual([]);
  });

  it("свой файл с id редакции чужой темы — отказ, файл в ведомость не попадает", async () => {
    await expect(
      createBriefing(
        draft({
          category: "datenschutz",
          material_path: "org-1/briefings/eigene-unterweisung.pdf",
          material_name: "Своя презентация.pdf",
          material_template_id: ROW.id,
        }),
      ),
    ).rejects.toMatchObject({ digest: "errTemplateMismatch" });
    expect(storageCalls).toEqual([]);
    expect(inserted).toEqual([]);
  });

  it("свой файл сильнее образца: копия не делается, но редакция записана", async () => {
    await createBriefing(
      draft({
        material_path: "org-1/briefings/eigene-unterweisung.pdf",
        material_name: "Своя презентация.pdf",
        material_template_id: ROW.id,
        material_variant: "driver",
      }),
    );
    expect(storageCalls).toEqual([]);
    const row = inserted.find((x) => x.table === "staff_briefings")?.payload ?? {};
    expect(row.material_path).toBe("org-1/briefings/eigene-unterweisung.pdf");
    expect(row.material_name).toBe("Своя презентация.pdf");
    expect(row.material_template_id).toBe(ROW.id);
  });

  it("длинные название и имя материала — отказ, а не молчаливая обрезка (BS6, спек § 16)", async () => {
    // Поле печатается в доказательном документе: тихо укороченная фраза —
    // изменённое доказательство. Человек получает причину и сокращает сам.
    await expect(
      createBriefing(
        draft({
          title: "я".repeat(400),
          material_path: "org-1/briefings/eigene-unterweisung.pdf",
          material_name: "ф".repeat(400),
        }),
      ),
    ).rejects.toMatchObject({ digest: "briefingTextTooLong" });
    expect(inserted.find((x) => x.table === "staff_briefings")).toBeUndefined();
    // Ровно 200 — ещё можно.
    await createBriefing(draft({ title: "я".repeat(200) }));
    const row = inserted.find((x) => x.table === "staff_briefings")?.payload ?? {};
    expect(String(row.title)).toHaveLength(200);
  });
});
