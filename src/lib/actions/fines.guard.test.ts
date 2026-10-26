// Гард действий по штрафам: без права `incidents` ни одно действие не должно
// тронуть ни базу, ни бакет. Supabase — записывающая заглушка (образец —
// briefings.test.ts), права мокаются на уровне auth/session.
//
// Почему это сторож, а не формальность: чтение машин и людей здесь идёт
// СЛУЖЕБНЫМ клиентом (политики автопарка и кадров права `incidents` не знают).
// Служебный ключ RLS не спрашивает — значит единственное, что стоит между чужим
// вызовом и данными фирмы, это гард в начале каждого экшена. Забытый `await`
// перед проверкой не поймает ни сборка, ни типы.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Call = { table: string; op: string };
const calls: Call[] = [];
const storageCalls: string[] = [];

let canEdit = false;
let hasAccess = false;

/** Строка, которую заглушка отдаёт на любой запрос: свой штраф своей фирмы. */
const BASE_ROW = {
  id: "f1", vehicle_id: "v1", occurred_at: "2026-06-12T21:50:00Z", voided_at: null,
  amount: 60, estimated_dates: [] as string[], import_run_id: null, forwarded_on: null, driver_id: null,
};
let ROW: Record<string, unknown> = { ...BASE_ROW };
/** Что ушло в insert/update — чтобы проверять не только «дошло», но и «что записано». */
const writes: { op: string; payload: Record<string, unknown> }[] = [];

function fakeDb() {
  return {
    from(table: string) {
      const record = (op: string) => calls.push({ table, op });
      // `.maybeSingle()` отдаёт ОБЪЕКТ, остальное — массив: экшены различают эти
      // формы (`before.occurred_at` против `data[0].vehicle_id`), и заглушка,
      // которая везде отдаёт массив, молча проверяла бы не тот путь.
      let one = false;
      const builder = {
        select: () => { record("select"); return builder; },
        insert: (p: Record<string, unknown>) => { record("insert"); writes.push({ op: "insert", payload: p }); return builder; },
        update: (p: Record<string, unknown>) => { record("update"); writes.push({ op: "update", payload: p }); return builder; },
        delete: () => { record("delete"); return builder; },
        eq: () => builder,
        is: () => builder,
        not: () => builder,
        in: () => builder,
        order: () => builder,
        range: () => builder,
        single: () => { one = true; return builder; },
        maybeSingle: () => { one = true; return builder; },
        then: (resolve: (r: { data: unknown; error: null }) => unknown) =>
          resolve({ data: one ? ROW : [ROW], error: null }),
      };
      return builder;
    },
    storage: {
      from: () => ({
        upload: async () => { storageCalls.push("upload"); return { error: null }; },
        remove: async () => { storageCalls.push("remove"); return { error: null }; },
      }),
    },
  };
}

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => fakeDb() }));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: vi.fn() }));
vi.mock("@/lib/activity/track-server", () => ({ trackAction: vi.fn() }));
// Подсказку водителя подменяем: её собственный гард проверен в lookup-server,
// здесь важно, что до неё вообще не доходит вызов без права.
vi.mock("@/lib/incidents/lookup-server", async (importOriginal) => ({
  // Гарды раздела живут в этом же модуле — их берём настоящими, подменяем только чтение.
  ...(await importOriginal<typeof import("@/lib/incidents/lookup-server")>()),
  suggestDriverAt: vi.fn(async () => ({
    employeeId: null, source: null, candidates: [], historySince: null,
    explainKey: null, explainParams: {}, warningKey: null,
  })),
}));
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
  createFine,
  updateFine,
  setFineDriver,
  setFineStatusDate,
  setFineCharge,
  setFineHistory,
  voidFine,
  unvoidFine,
  deleteFine,
  addFineFile,
  deleteFineFile,
  suggestFineDriver,
} = await import("./fines");
// Гард раздела переехал из "use server"-файла: экспорт оттуда — публичный эндпоинт.
const { requireIncidentsRead } = await import("@/lib/incidents/lookup-server");

/** Заполненная форма нового штрафа — чтобы отказ был точно по праву, а не по полям. */
function fineForm(): FormData {
  const form = new FormData();
  form.set("vehicle_id", "v1");
  form.set("occurred_at", "2026-06-12T23:50");
  form.set("kind", "speed");
  form.set("amount", "60");
  return form;
}

beforeEach(() => {
  calls.length = 0;
  writes.length = 0;
  ROW = { ...BASE_ROW };
  storageCalls.length = 0;
  canEdit = false;
  hasAccess = false;
});

describe("без права «ДТП и штрафы» действие не трогает данные", () => {
  it("запись отказывает с Forbidden и не зовёт ни базу, ни бакет", async () => {
    const writeCalls: Array<() => Promise<unknown>> = [
      () => createFine(fineForm()),
      () => updateFine("f1", fineForm()),
      () => setFineDriver("f1", "e1", false),
      () => setFineStatusDate("f1", "paid_on", "2026-06-13"),
      () => setFineCharge("f1", new FormData()),
      () => setFineHistory("f1", true),
      () => voidFine("f1", "не та машина"),
      () => unvoidFine("f1"),
      () => deleteFine("f1"),
      () => addFineFile("f1", new FormData()),
      () => deleteFineFile("ff1", "f1"),
    ];
    for (const call of writeCalls) {
      await expect(call()).rejects.toMatchObject({ digest: "Forbidden" });
    }
    expect(calls).toEqual([]);
    expect(storageCalls).toEqual([]);
  });

  it("подсказка водителя без модуля тоже отказывает", async () => {
    await expect(suggestFineDriver("v1", "2026-06-12T23:50")).rejects.toMatchObject({
      digest: "Forbidden",
    });
    await expect(requireIncidentsRead()).rejects.toMatchObject({ digest: "Forbidden" });
    expect(calls).toEqual([]);
  });
});

describe("права «просмотр» хватает на чтение и не хватает на запись", () => {
  beforeEach(() => {
    hasAccess = true;
    canEdit = false;
  });

  it("любая запись — Forbidden, база не тронута", async () => {
    await expect(createFine(fineForm())).rejects.toMatchObject({ digest: "Forbidden" });
    await expect(voidFine("f1", "ошибка")).rejects.toMatchObject({ digest: "Forbidden" });
    await expect(setFineStatusDate("f1", "paid_on", null)).rejects.toMatchObject({
      digest: "Forbidden",
    });
    expect(calls).toEqual([]);
  });

  it("подсказка водителя проходит", async () => {
    await expect(suggestFineDriver("v1", "2026-06-12T23:50")).resolves.toMatchObject({
      employeeId: null,
    });
  });
});

describe("с правом правки действие доходит до базы", () => {
  beforeEach(() => {
    hasAccess = true;
    canEdit = true;
  });

  it("дата исхода обновляет строку", async () => {
    await setFineStatusDate("f1", "paid_on", "2026-06-13");
    expect(calls.some((c) => c.table === "fines" && c.op === "update")).toBe(true);
  });

  it("выдуманное поле даты до базы не доходит", async () => {
    await expect(
      setFineStatusDate("f1", "voided_at" as never, "2026-06-13"),
    ).rejects.toMatchObject({ digest: "invalid_field" });
    expect(calls).toEqual([]);
  });

  it("водитель и «не установлен» вместе — отказ, а не сохранение наполовину", async () => {
    await expect(setFineDriver("f1", "e1", true)).rejects.toMatchObject({
      digest: "driver_conflict",
    });
    expect(calls).toEqual([]);
  });

  it("пометка «ошибочный» без причины — отказ", async () => {
    await expect(voidFine("f1", "   ")).rejects.toMatchObject({ digest: "reason_required" });
    expect(calls).toEqual([]);
  });

  // Обратный путь у пометки. Без него «пометил по чужой подсказке» означало бы
  // навсегда: завести штраф заново — потерять файлы, даты исхода и переписку.
  it("возврат в работу доходит до базы", async () => {
    await unvoidFine("f1");
    expect(calls.some((c) => c.table === "fines" && c.op === "update")).toBe(true);
  });
});

describe("штраф под новую схему: без машины, оплата с суммой, неточные даты", () => {
  beforeEach(() => {
    hasAccess = true;
    canEdit = true;
  });

  it("без машины и без номера по письму — отказ vehicle_or_plate_required", async () => {
    const form = fineForm();
    form.set("vehicle_id", "");
    await expect(createFine(form)).rejects.toMatchObject({ digest: "vehicle_or_plate_required" });
    expect(calls).toEqual([]);
  });

  it("номер по письму без машины — сохраняется с vehicle_id null", async () => {
    const form = fineForm();
    form.set("vehicle_id", "");
    form.set("plate_text", "  B-XY 123 ");
    form.set("driver_name", " Иван Петров ");
    await createFine(form);
    const ins = writes.find((w) => w.op === "insert")!;
    expect(ins.payload).toMatchObject({ plate_text: "B-XY 123", driver_name: "Иван Петров" });
    expect(ins.payload.vehicle_id ?? null).toBeNull();
  });

  it("«Оплачен» без суммы — отказ amount_required_to_pay, база не тронута", async () => {
    ROW = { ...BASE_ROW, amount: null };
    await expect(setFineStatusDate("f1", "paid_on", "2026-06-13")).rejects.toMatchObject({
      digest: "amount_required_to_pay",
    });
    expect(writes).toEqual([]);
  });

  it("дата исхода снимает своё имя из estimated_dates", async () => {
    ROW = { ...BASE_ROW, estimated_dates: ["paid_on", "forwarded_on"] };
    await setFineStatusDate("f1", "paid_on", "2026-06-13");
    const upd = writes.find((w) => w.op === "update")!;
    expect(upd.payload).toMatchObject({ paid_on: "2026-06-13", estimated_dates: ["forwarded_on"] });
  });

  it("перенесённый штраф (import_run_id) с forwarded_on — машину менять можно", async () => {
    ROW = { ...BASE_ROW, import_run_id: "run1", forwarded_on: "2026-06-14" };
    const form = fineForm();
    form.set("vehicle_id", "v2");
    await updateFine("f1", form);
    expect(writes.some((w) => w.op === "update")).toBe(true);
  });

  it("ручной штраф с forwarded_on — смена машины по-прежнему vehicle_locked", async () => {
    ROW = { ...BASE_ROW, forwarded_on: "2026-06-14" };
    const form = fineForm();
    form.set("vehicle_id", "v2");
    await expect(updateFine("f1", form)).rejects.toMatchObject({ digest: "vehicle_locked" });
    expect(writes).toEqual([]);
  });

  it("второе нарушение равно первому — отказ secondary_kind_same", async () => {
    const form = fineForm();
    form.set("secondary_kind", "speed");
    await expect(createFine(form)).rejects.toMatchObject({ digest: "secondary_kind_same" });
    expect(calls).toEqual([]);
  });

  it("правка оплаченного штрафа с пустой суммой — отказ amount_required_to_pay, база не тронута", async () => {
    ROW = { ...BASE_ROW, paid_on: "2026-06-13", amount: 60 };
    const form = fineForm();
    form.set("amount", "");
    await expect(updateFine("f1", form)).rejects.toMatchObject({ digest: "amount_required_to_pay" });
    expect(writes).toEqual([]);
  });

  it("правка неоплаченного штрафа с пустой суммой проходит", async () => {
    ROW = { ...BASE_ROW, paid_on: null, amount: 60 };
    const form = fineForm();
    form.set("amount", "");
    await updateFine("f1", form);
    expect(writes.some((w) => w.op === "update")).toBe(true);
  });

  it("правка не пишет driver_name", async () => {
    const form = fineForm();
    form.set("driver_name", "Кто-то");
    await updateFine("f1", form);
    const upd = writes.find((w) => w.op === "update")!;
    expect("driver_name" in upd.payload).toBe(false);
  });
});
