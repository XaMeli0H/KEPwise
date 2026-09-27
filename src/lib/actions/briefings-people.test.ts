// Поимённый состав, «убрать из ведомости», отказ пересборки и авто-закрытие
// ведомости на одного (спек 28.09, § 6.4). Supabase — заглушка, отвечающая по
// таблице и операции; права мокаются на уровне auth/session.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Query = {
  table: string;
  op: "select" | "insert" | "update" | "delete";
  filters: Record<string, unknown>;
  payload?: unknown;
};

const queries: Query[] = [];
const uploads: string[] = [];
let respond: (q: Query) => { data: unknown; error: null | { message: string } } = () => ({ data: [], error: null });

function fakeDb() {
  return {
    from(table: string) {
      const q: Query = { table, op: "select", filters: {} };
      let recorded = false;
      const record = () => {
        if (!recorded) {
          queries.push(q);
          recorded = true;
        }
      };
      const builder: Record<string, unknown> = {
        select: () => {
          if (q.op === "select") q.op = "select";
          return builder;
        },
        insert: (payload: unknown) => {
          q.op = "insert";
          q.payload = payload;
          return builder;
        },
        update: (payload: unknown) => {
          q.op = "update";
          q.payload = payload;
          return builder;
        },
        delete: () => {
          q.op = "delete";
          return builder;
        },
        eq: (col: string, val: unknown) => {
          q.filters[col] = val;
          return builder;
        },
        in: (col: string, val: unknown) => {
          q.filters[`in:${col}`] = val;
          return builder;
        },
        neq: () => builder,
        is: () => builder,
        order: () => builder,
        range: () => builder,
        limit: () => builder,
        single: () => {
          q.filters.__single = true;
          return builder;
        },
        maybeSingle: () => {
          q.filters.__single = true;
          return builder;
        },
        then: (resolve: (r: unknown) => unknown, reject?: (e: unknown) => unknown) => {
          record();
          try {
            return Promise.resolve(resolve(respond(q)));
          } catch (e) {
            return reject ? Promise.resolve(reject(e)) : Promise.reject(e);
          }
        },
      };
      return builder;
    },
    storage: {
      from: () => ({
        upload: async (path: string) => {
          uploads.push(path);
          return { error: null };
        },
        remove: async () => ({ error: null }),
      }),
    },
  };
}

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb() }));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: vi.fn() }));
// Служебный ключ (отпечаток, уборка сирот) — вне этих тестов.
vi.mock("@/lib/briefings/seal-server", () => ({ recordSeal: async () => "f".repeat(64) }));
vi.mock("@/lib/auth/session", () => ({
  getSessionContext: async () => ({
    userId: "u1",
    profile: { locale: "ru" },
    organization: { id: "org-1", timezone: "Europe/Berlin" },
    membership: { module_access: {} },
    isPlatformAdmin: false,
  }),
  hasOrgContext: () => true,
  canEditModule: () => true,
  hasModuleAccess: () => true,
}));

const { createBriefing, recomposeParticipants, removePendingParticipant, signParticipant } = await import(
  "./briefings"
);

const E1 = "aaaaaaaa-0000-4000-8000-000000000001";
const E2 = "aaaaaaaa-0000-4000-8000-000000000002";
const ARCH = "aaaaaaaa-0000-4000-8000-000000000003";
const FOREIGN = "aaaaaaaa-0000-4000-8000-00000000000f";

const staff = [
  { id: E1, job_role: "office", is_active: true, birth_date: null, employed_since: null, internship_started_on: null, employed_until: null, archived_at: null },
  { id: E2, job_role: "driver", is_active: true, birth_date: null, employed_since: "2026-10-01", internship_started_on: null, employed_until: null, archived_at: null },
  { id: ARCH, job_role: "driver", is_active: true, birth_date: null, employed_since: null, internship_started_on: null, employed_until: null, archived_at: "2026-01-01T00:00:00Z" },
];

const base = {
  category: "datenschutz" as const,
  title: "Datenschutz",
  briefing_date: "2026-09-28",
  instructor_name: "Anna",
  job_roles: [],
  participant_mode: "people" as const,
};

let openHolders: { employee_id: string }[] = [];

beforeEach(() => {
  // «Сегодня» — день ведомостей в тестах (DT7: дата ведомости не позже сегодня).
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-09-28T10:00:00Z"));
  queries.length = 0;
  uploads.length = 0;
  openHolders = [];
  respond = (q) => {
    if (q.table === "employees" && q.op === "select") return { data: staff, error: null };
    if (q.table === "staff_briefing_participants" && q.op === "select") return { data: openHolders, error: null };
    if (q.table === "staff_briefings" && q.op === "insert") return { data: { id: "b-new" }, error: null };
    return { data: [], error: null };
  };
});

const inserts = (table: string) => queries.filter((q) => q.table === table && q.op === "insert");

describe("createBriefing — режим «Сотрудники»", () => {
  it("пустой список — отказ до базы", async () => {
    await expect(createBriefing({ ...base, employee_ids: [] })).rejects.toMatchObject({
      digest: "briefingPickNobodySelected",
    });
    expect(queries).toEqual([]);
  });

  it("больше 500 человек — отказ до базы", async () => {
    const many = Array.from({ length: 501 }, (_, i) => `aaaaaaaa-0000-4000-8000-${String(i).padStart(12, "0")}`);
    await expect(createBriefing({ ...base, employee_ids: many })).rejects.toMatchObject({
      digest: "errValueUnsupported",
    });
    expect(queries).toEqual([]);
  });

  it("чужой сотрудник — отказ, ведомость не заводится", async () => {
    await expect(createBriefing({ ...base, employee_ids: [E1, FOREIGN] })).rejects.toMatchObject({
      digest: "errNoRightsHere",
    });
    expect(inserts("staff_briefings")).toEqual([]);
  });

  it("архивный — отказ «уволен или в архиве» с именами (DT6)", async () => {
    await expect(createBriefing({ ...base, employee_ids: [ARCH] })).resolves.toMatchObject({
      ok: false,
      code: "briefingPickNotEligibleNames",
    });
    expect(inserts("staff_briefings")).toEqual([]);
  });

  it("тема уже в незакрытой ведомости у кого-то из выбранных — отказ с именами, без дубля", async () => {
    openHolders = [{ employee_id: E1, staff_briefings: { briefing_date: "2026-09-20" } } as never];
    await expect(createBriefing({ ...base, employee_ids: [E1, E2] })).resolves.toMatchObject({
      ok: false,
      code: "briefingAlreadyOpenNames",
    });
    expect(inserts("staff_briefings")).toEqual([]);
  });

  it("DT1: человек в ЗАБЫТОМ черновике (старше 60 дней) не блокируется", async () => {
    openHolders = [{ employee_id: E1, staff_briefings: { briefing_date: "2026-06-01" } } as never];
    respond = (q) => {
      if (q.table === "employees" && q.op === "select") return { data: staff, error: null };
      // Первый select участников — держатели черновиков; дальше — подписи (нет).
      if (q.table === "staff_briefing_participants" && q.op === "select") {
        return { data: "staff_briefings.status" in q.filters ? openHolders : [], error: null };
      }
      if (q.table === "staff_briefings" && q.op === "insert") return { data: { id: "b-new" }, error: null };
      return { data: [], error: null };
    };
    await expect(createBriefing({ ...base, employee_ids: [E1] })).resolves.toMatchObject({ ok: true });
  });

  it("DT4: разовая тема уже подписана в закрытой — отказ с именами, повтор не нужен", async () => {
    respond = (q) => {
      if (q.table === "employees" && q.op === "select") return { data: staff, error: null };
      if (q.table === "staff_briefing_participants" && q.op === "select" && "staff_briefings.category" in q.filters && !("staff_briefings.status" in q.filters)) {
        return {
          data: [
            {
              employee_id: E1,
              status: "signed",
              cycle_months: 12,
              job_role: "office",
              staff_briefings: { category: "datenschutz", briefing_date: "2026-09-01", status: "closed", variant: "" },
            },
          ],
          error: null,
        };
      }
      return { data: [], error: null };
    };
    await expect(createBriefing({ ...base, employee_ids: [E1] })).resolves.toMatchObject({
      ok: false,
      code: "briefingAlreadySignedNames",
    });
    expect(inserts("staff_briefings")).toEqual([]);
  });

  it("DT7: дата ведомости позже сегодняшней — отказ до базы", async () => {
    await expect(createBriefing({ ...base, briefing_date: "2026-09-29", employee_ids: [E1] })).rejects.toMatchObject({
      digest: "briefingDateFuture",
    });
    expect(inserts("staff_briefings")).toEqual([]);
  });

  it("BS6: слишком длинное содержание — отказ, а не молчаливая обрезка", async () => {
    await expect(
      createBriefing({ ...base, content_summary: "x".repeat(4001), employee_ids: [E1] }),
    ).rejects.toMatchObject({ digest: "briefingTextTooLong" });
  });

  it("успех: будущий новичок выбирается, режим и должности пишутся, строки — одной однородной вставкой", async () => {
    const res = await createBriefing({ ...base, employee_ids: [E2, E1, E1] });
    expect(res).toEqual({ ok: true, id: "b-new", participants: 2 });
    const [briefing] = inserts("staff_briefings");
    expect(briefing.payload).toMatchObject({
      participant_mode: "people",
      // Отсортированный набор должностей выбранных — колонка обязательна.
      job_roles: ["driver", "office"],
      variant: "",
    });
    const [rows] = inserts("staff_briefing_participants");
    const list = rows.payload as Record<string, unknown>[];
    expect(list.map((r) => r.employee_id).sort()).toEqual([E1, E2].sort());
    const keys = list.map((r) => Object.keys(r).sort().join(","));
    expect(new Set(keys).size).toBe(1);
  });

  it("Gesamt без образца поимённо одному водителю — бланк «driver» по должности", async () => {
    await createBriefing({ ...base, category: "gesamtunterweisung", employee_ids: [E2] });
    expect(inserts("staff_briefings")[0].payload).toMatchObject({ variant: "driver", participant_mode: "people" });
  });
});

describe("recomposeParticipants", () => {
  it("поимённую ведомость по должностям не пересобирают — отказ до первой записи", async () => {
    respond = (q) =>
      q.table === "staff_briefings"
        ? {
            data: { job_roles: ["driver"], briefing_date: "2026-09-28", status: "draft", hire_employee_id: null, participant_mode: "people" },
            error: null,
          }
        : { data: [], error: null };
    await expect(recomposeParticipants({ briefingId: "b1" })).rejects.toMatchObject({
      digest: "briefingPeopleNoRecompose",
    });
    expect(queries.some((q) => q.op === "delete" || q.op === "insert")).toBe(false);
  });
});

describe("removePendingParticipant", () => {
  it("подписанного (или чужого) убрать нельзя: ноль удалённых строк — отказ, а не «убрали»", async () => {
    respond = (q) => {
      if (q.table === "staff_briefings") return { data: { status: "draft", participant_mode: "people" }, error: null };
      if (q.op === "delete") return { data: [], error: null };
      return { data: [], error: null };
    };
    await expect(removePendingParticipant({ briefingId: "b1", participantId: "p1" })).rejects.toMatchObject({
      digest: "briefingParticipantNotRemovable",
    });
    const del = queries.find((q) => q.op === "delete")!;
    expect(del.filters).toMatchObject({ status: "pending", briefing_id: "b1", organization_id: "org-1" });
  });

  it("закрытая ведомость — отказ до удаления", async () => {
    respond = (q) => (q.table === "staff_briefings" ? { data: { status: "closed" }, error: null } : { data: [], error: null });
    await expect(removePendingParticipant({ briefingId: "b1", participantId: "p1" })).rejects.toMatchObject({
      digest: "briefingClosedImmutable",
    });
    expect(queries.some((q) => q.op === "delete")).toBe(false);
  });

  it("DT9: в ведомости по должностям по одному не убирают — отказ до удаления", async () => {
    respond = (q) =>
      q.table === "staff_briefings"
        ? { data: { status: "draft", participant_mode: "roles" }, error: null }
        : { data: [], error: null };
    await expect(removePendingParticipant({ briefingId: "b1", participantId: "p1" })).rejects.toMatchObject({
      digest: "briefingRemoveRolesMode",
    });
    expect(queries.some((q) => q.op === "delete")).toBe(false);
  });

  it("неотмеченного в черновике — убирает", async () => {
    respond = (q) => {
      if (q.table === "staff_briefings") return { data: { status: "draft", participant_mode: "people" }, error: null };
      if (q.op === "delete") return { data: [{ id: "p1", employee_id: E1 }], error: null };
      return { data: [], error: null };
    };
    await expect(removePendingParticipant({ briefingId: "b1", participantId: "p1" })).resolves.toBeUndefined();
  });
});

describe("авто-закрытие после подписи", () => {
  const PNG =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

  function run(participants: { status: string }[]) {
    respond = (q) => {
      if (q.table === "staff_briefing_participants" && q.op === "select" && q.filters.__single) {
        return {
          data: { employee_id: E1, status: "pending", employees: { full_name: "Anna" }, staff_briefings: { status: "draft" } },
          error: null,
        };
      }
      if (q.table === "staff_briefing_participants" && q.op === "update") return { data: [{ id: "p1" }], error: null };
      if (q.table === "staff_briefings" && q.op === "select") {
        return {
          data: {
            hire_employee_id: null,
            participant_mode: "people",
            status: "draft",
            category: "datenschutz",
            delivery_mode: "praesenz",
            comprehension_checked: false,
            questions_logged: false,
          },
          error: null,
        };
      }
      if (q.table === "staff_briefing_participants" && q.op === "select") return { data: participants, error: null };
      if (q.table === "staff_briefings" && q.op === "update") return { data: [{ id: "b1" }], error: null };
      return { data: [], error: null };
    };
    return signParticipant({ briefingId: "b1", participantId: "p1", dataUrl: PNG, locale: "ru" });
  }

  const closed = () => queries.some((q) => q.table === "staff_briefings" && q.op === "update");

  it("поимённая ведомость на ОДНОГО закрывается сама", async () => {
    await run([{ status: "signed" }]);
    expect(closed()).toBe(true);
  });

  it("групповая поимённая — нет: окно исправить подпись остаётся (находка F8)", async () => {
    await run([{ status: "signed" }, { status: "signed" }]);
    expect(closed()).toBe(false);
  });
});

describe("BS3: подпись проверяется ДО загрузки файла", () => {
  const PNG =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  it("строка уже подписана — отказ, в бакет ничего не легло", async () => {
    respond = (q) =>
      q.table === "staff_briefing_participants" && q.filters.__single
        ? {
            data: { employee_id: E1, status: "signed", employees: { full_name: "Anna" }, staff_briefings: { status: "draft" } },
            error: null,
          }
        : { data: [], error: null };
    await expect(signParticipant({ briefingId: "b1", participantId: "p1", dataUrl: PNG, locale: "ru" })).rejects.toMatchObject({
      digest: "briefingSignatureImmutable",
    });
    expect(uploads).toEqual([]);
  });
  it("ведомость уже закрыта — отказ, в бакет ничего не легло", async () => {
    respond = (q) =>
      q.table === "staff_briefing_participants" && q.filters.__single
        ? {
            data: { employee_id: E1, status: "pending", employees: { full_name: "Anna" }, staff_briefings: { status: "closed" } },
            error: null,
          }
        : { data: [], error: null };
    await expect(signParticipant({ briefingId: "b1", participantId: "p1", dataUrl: PNG, locale: "ru" })).rejects.toMatchObject({
      digest: "briefingClosedImmutable",
    });
    expect(uploads).toEqual([]);
  });
});
