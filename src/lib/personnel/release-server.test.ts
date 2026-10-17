import { beforeEach, describe, it, expect, vi } from "vitest";
import { releaseEmployeeHoldings } from "@/lib/personnel/release-server";
import { recomputeQuietly } from "@/lib/fuel-audit/recompute-server";
import { recomputeFindingsQuietly } from "@/lib/fuel-audit/findings-server";

// Пересчёт заправок — отдельный модуль со своим I/O; здесь проверяем, что его зовут и
// ЧТО именно просят пересчитать: полный проход под сервисным ключом запрещён (ревью
// безопасности, пункт 2), поэтому область — часть контракта, а не деталь.
vi.mock("@/lib/fuel-audit/recompute-server", () => ({
  recomputeQuietly: vi.fn(async () => {}),
}));
// Пересчёт находок — своё I/O сервисным ключом; в тесте подменён так же, только проверяем
// порядок (после привязки) и что провал одного не отменяет другой.
vi.mock("@/lib/fuel-audit/findings-server", () => ({
  recomputeFindingsQuietly: vi.fn(async () => {}),
  halvesForDates: vi.fn(() => []),
}));
const recompute = vi.mocked(recomputeQuietly);
const recomputeFindings = vi.mocked(recomputeFindingsQuietly);
beforeEach(() => {
  recompute.mockClear();
  recomputeFindings.mockClear();
});

// Поддельный клиент PostgREST. Записывает каждый запрос: таблицу, операцию,
// фильтры и тело — и отвечает по сценарию. Главное отличие от прежней подделки:
// умеет «ноль строк без ошибки», то есть отказ политики RLS (прогон 14.09b, C).
type Op = "select" | "update" | "insert";
interface Call {
  table: string;
  op: Op;
  filters: Record<string, unknown>;
  body?: Record<string, unknown>;
}
type Reply = { data: unknown; error: { message: string } | null };
type Script = (call: Call) => Reply;

const ORG = "org-1";
const EMP = "emp-1";

function fakeDb(script: Script) {
  const calls: Call[] = [];
  const chain = (call: Call) => {
    const run = () => {
      calls.push(call);
      return script(call);
    };
    const self: Record<string, unknown> = {
      eq: (k: string, v: unknown) => {
        call.filters[k] = v;
        return self;
      },
      is: (k: string, v: unknown) => {
        call.filters[k] = { is: v };
        return self;
      },
      not: (k: string, o: string, v: unknown) => {
        call.filters[k] = { not: [o, v] };
        return self;
      },
      select: () => self,
      order: () => self,
      limit: () => self,
      maybeSingle: () => {
        const r = run();
        const rows = r.data as unknown[] | null;
        return Promise.resolve({ data: rows?.[0] ?? null, error: r.error });
      },
      then: (res: (v: Reply) => void, rej: (e: unknown) => void) => {
        try {
          res(run());
        } catch (e) {
          rej(e);
        }
      },
    };
    return self;
  };
  const db = {
    from: (table: string) => ({
      select: () => chain({ table, op: "select", filters: {} }),
      update: (body: Record<string, unknown>) => chain({ table, op: "update", filters: {}, body }),
      insert: (body: Record<string, unknown>) => chain({ table, op: "insert", filters: {}, body }),
    }),
  };
  return { db: db as never, calls };
}

/** Сценарий «всё проходит»: сотрудник в архиве, за ним машины, туры и карты. */
function world(opts: {
  vehicles?: string[];
  tours?: string[];
  cards?: string[];
  archived?: boolean;
  /** Правка возвращает ноль строк без ошибки — отказ RLS. */
  refuse?: string[];
  /** Вставка в журнал передач падает. */
  journalFails?: boolean;
  revertFails?: boolean;
  /** Начало открытой записи истории (по умолчанию давно). */
  assignedAt?: string;
  /** Дата последней записи журнала карты (по умолчанию журнал пуст). */
  lastJournalOn?: string;
} = {}): Script {
  const rows = (ids: string[] = []) => ids.map((id) => ({ id }));
  return (c) => {
    const ok = (data: unknown): Reply => ({ data, error: null });
    if (c.table === "employees") return ok(opts.archived === false ? [] : [{ id: EMP }]);
    if (c.op === "select") {
      if (c.table === "vehicles") return ok(rows(opts.vehicles));
      if (c.table === "vehicle_assignments") return ok([{ id: `a-${String(c.filters.vehicle_id)}`, assigned_at: opts.assignedAt ?? "2026-09-01T08:00:00Z" }]);
      if (c.table === "fuel_cards") return ok(rows(opts.cards));
      if (c.table === "fuel_card_handovers") return ok(opts.lastJournalOn ? [{ occurred_on: opts.lastJournalOn }] : []);
    }
    if (c.op === "update") {
      if (opts.refuse?.includes(c.table)) return ok([]);
      if (c.table === "tours") return ok(rows(opts.tours));
      if (c.table === "fuel_cards" && c.body?.current_holder_id === EMP) {
        return opts.revertFails ? { data: null, error: { message: "boom" } } : ok([{ id: c.filters.id }]);
      }
      if (c.table === "vehicle_assignments") return ok([{ id: "a1" }]);
      return ok([{ id: c.filters.id }]);
    }
    if (c.op === "insert" && c.table === "fuel_card_handovers") {
      return opts.journalFails ? { data: null, error: { message: "insert refused" } } : ok([{ id: "h1" }]);
    }
    return ok([]);
  };
}

const TZ = "Europe/Berlin";
const run = (db: never) => releaseEmployeeHoldings(db, ORG, EMP, "user-1", "2026-09-14", "Сотрудник в архиве", TZ);
/** Освобождение без человека: ночная задача по наступившей дате увольнения (161). */
const runAsSystem = (db: never) =>
  releaseEmployeeHoldings(db, ORG, EMP, null, "2026-09-14", "Сотрудник в архиве", TZ);

describe("releaseEmployeeHoldings", () => {
  it("снятый тур — событие unassigned в журнале тура (по нему жалобы определяют водителя)", async () => {
    const { db, calls } = fakeDb(world({ tours: ["t1", "t2"] }));
    await runAsSystem(db);
    const audit = calls.find((c) => c.table === "audit_log" && c.op === "insert");
    expect(audit?.body).toEqual(
      ["t1", "t2"].map((id) => ({
        organization_id: ORG,
        actor_id: null,
        entity_type: "tour",
        entity_id: id,
        action: "unassigned",
        payload: { employee_id: null, removed_employee_id: EMP, reason: "employee_released" },
      })),
    );
  });

  it("туров не было — журнал тура не пишется", async () => {
    const { db, calls } = fakeDb(world({ tours: [] }));
    await run(db);
    expect(calls.some((c) => c.table === "audit_log")).toBe(false);
  });

  it("снимает туры и карты и считает, сколько освободилось", async () => {
    const { db, calls } = fakeDb(world({ tours: ["t1"], cards: ["c1"] }));
    expect(await run(db)).toEqual({ tours: 1, cards: 1, failed: [] });
    const journal = calls.filter((c) => c.table === "fuel_card_handovers" && c.op === "insert");
    expect(journal).toHaveLength(1);
    expect(journal[0].body).toMatchObject({
      organization_id: ORG,
      card_id: "c1",
      action: "returned",
      employee_id: EMP,
      occurred_on: "2026-09-14",
      recorded_by: "user-1",
      // Источник проверяем вместе с автором: ограничение в схеме (161) требует их
      // согласия, и тест без этой пары пройдёт даже у кода, забывшего источник.
      source: "human",
    });
    // Возврат карты меняет привязку заправок — пересчёт тем же сервисным клиентом и
    // только по освобождённому: сам сотрудник и его карты.
    expect(recompute).toHaveBeenCalledTimes(1);
    expect(recompute).toHaveBeenCalledWith(ORG, TZ, "release", {
      scope: { employeeIds: [EMP], cardIds: ["c1"], vehicleIds: [] },
      client: db,
    });
    // Находки — ПОСЛЕ привязки, и только за половину даты возврата (`today`): держатель
    // карты на более ранние числа не меняется.
    expect(recomputeFindings).toHaveBeenCalledTimes(1);
    expect(recomputeFindings).toHaveBeenCalledWith(ORG, TZ, "release", expect.any(Object));
  });

  it("возврат не раньше последней записи журнала карты (выдача «завтра» по поясу, 195)", async () => {
    const { db, calls } = fakeDb(world({ cards: ["c1"], lastJournalOn: "2026-09-15" }));
    await run(db);
    const journal = calls.filter((c) => c.table === "fuel_card_handovers" && c.op === "insert");
    expect(journal).toHaveLength(1);
    expect(journal[0].body).toMatchObject({ card_id: "c1", occurred_on: "2026-09-15" });
  });

  it("освобождение без человека пишет системную строку без подписи", async () => {
    // Ночью карту возвращает программа: автора у неё нет, и строка обязана уйти в
    // журнал помеченной как системная — иначе ограничение схемы отвергнет вставку,
    // карта вернётся держателю, и уволенный останется с ней на руках.
    const { db, calls } = fakeDb(world({ cards: ["c1"] }));
    expect(await runAsSystem(db)).toMatchObject({ cards: 1, failed: [] });
    const journal = calls.filter((c) => c.table === "fuel_card_handovers" && c.op === "insert");
    expect(journal).toHaveLength(1);
    expect(journal[0].body).toMatchObject({ card_id: "c1", recorded_by: null, source: "system" });
  });

  it("карта не снята — пересчёт не зовём", async () => {
    const { db } = fakeDb(world({ vehicles: ["v1"], cards: ["c1"], journalFails: true }));
    await run(db);
    expect(recompute).not.toHaveBeenCalled();
    expect(recomputeFindings).not.toHaveBeenCalled();
  });

  it("провал пересчёта увольнение не отменяет", async () => {
    recompute.mockRejectedValueOnce(new Error("down"));
    const { db } = fakeDb(world({ cards: ["c1"] }));
    expect(await run(db)).toEqual({ tours: 0, cards: 1, failed: [] });
  });

  it("машину НЕ снимает (17.10): только акт возврата — найденная машина уходит в failed", async () => {
    // Вызывающие отказывают ДО архива, пока за человеком машина; сюда она доходит
    // лишь гонкой. Молча снять — значит оставить машину без акта сдачи.
    const { db, calls } = fakeDb(world({ vehicles: ["v1"], tours: ["t1"], cards: ["c1"] }));
    expect(await run(db)).toEqual({ tours: 1, cards: 1, failed: ["vehicles"] });
    expect(calls.some((c) => c.table === "vehicles" && c.op === "update")).toBe(false);
    expect(calls.some((c) => c.table === "vehicle_assignments")).toBe(false);
    const read = calls.find((c) => c.table === "vehicles" && c.op === "select");
    expect(read?.filters).toMatchObject({ organization_id: ORG, assigned_employee_id: EMP, is_archived: false });
  });

  it("машины не прочитались — тоже failed, а не «машин нет»", async () => {
    const { db } = fakeDb((c) =>
      c.table === "vehicles" ? { data: null, error: { message: "down" } } : world({ cards: ["c1"] })(c),
    );
    expect(await run(db)).toEqual({ tours: 0, cards: 1, failed: ["vehicles"] });
  });

  it("ничего не числится — ноль, а не ошибка", async () => {
    const { db } = fakeDb(world());
    expect(await run(db)).toEqual({ tours: 0, cards: 0, failed: [] });
  });

  it("сотрудник не в архиве или не этой организации — ничего не трогаем", async () => {
    const { db, calls } = fakeDb(world({ archived: false, vehicles: ["v1"], tours: ["t1"], cards: ["c1"] }));
    expect(await run(db)).toEqual({ tours: 0, cards: 0, failed: [] });
    expect(calls.filter((c) => c.op !== "select")).toEqual([]);
  });

  it("правка вернула ноль строк без ошибки — не считаем и не пишем возврат в журнал", async () => {
    const { db, calls } = fakeDb(
      world({ tours: ["t1"], cards: ["c1"], refuse: ["tours", "fuel_cards"] }),
    );
    const released = await run(db);
    expect(released.tours).toBe(0);
    expect(released.cards).toBe(0);
    expect(calls.some((c) => c.table === "fuel_card_handovers" && c.op === "insert")).toBe(false);
  });

  it("журнал передач не записался — карта не считается снятой, держатель возвращён", async () => {
    const { db, calls } = fakeDb(world({ cards: ["c1"], journalFails: true }));
    expect(await run(db)).toEqual({ tours: 0, cards: 0, failed: ["cards"] });
    const revert = calls.find((c) => c.table === "fuel_cards" && c.body?.current_holder_id === EMP);
    expect(revert?.filters).toMatchObject({ id: "c1", organization_id: ORG, current_holder_id: { is: null } });
  });

  it("журнал не записался и вернуть держателя не вышло — это отдельная дыра, о ней говорим", async () => {
    const { db } = fakeDb(world({ cards: ["c1"], journalFails: true, revertFails: true }));
    expect((await run(db)).failed).toEqual(["cardJournal"]);
  });

  it("ошибка базы на шаге попадает в failed, остальные шаги идут", async () => {
    const { db } = fakeDb((c) => {
      if (c.table === "tours") return { data: null, error: { message: "down" } };
      return world({ cards: ["c1"] })(c);
    });
    expect(await run(db)).toEqual({ tours: 0, cards: 1, failed: ["tours"] });
  });

  it("каждый запрос сервисного клиента адресован этой организации и этому сотруднику", async () => {
    const { db, calls } = fakeDb(
      world({ vehicles: ["v1"], tours: ["t1"], cards: ["c1"], journalFails: true }),
    );
    await run(db);
    expect(calls.length).toBeGreaterThan(0);
    for (const c of calls) {
      // Журнал тура — пачкой строк: каждая про эту организацию и снятого сотрудника.
      if (c.table === "audit_log") {
        for (const row of c.body as unknown as Record<string, unknown>[]) {
          expect(row.organization_id, "audit_log insert").toBe(ORG);
          expect((row.payload as Record<string, unknown>).removed_employee_id, "audit_log insert").toBe(EMP);
        }
        continue;
      }
      const scope = { ...c.filters, ...(c.body ?? {}) };
      expect(scope.organization_id, `${c.table} ${c.op}`).toBe(ORG);
      // Чтение даты последней записи журнала — по карте, найденной поиском по держателю.
      if (c.table === "fuel_card_handovers" && c.op === "select") {
        expect(c.filters.card_id, "fuel_card_handovers select").toBe("c1");
        continue;
      }
      const employee =
        c.table === "employees"
          ? scope.id
          : c.table === "vehicles" || c.table === "tours"
            ? c.filters.assigned_employee_id
            : c.table === "fuel_card_handovers"
              ? scope.employee_id
              : // fuel_cards: при снятии — фильтр, при возврате держателя — тело.
                c.filters.current_holder_id === EMP
                ? c.filters.current_holder_id
                : c.body?.current_holder_id;
      expect(employee, `${c.table} ${c.op}`).toBe(EMP);
    }
    // Правки по одной строке несут ещё и id, найденный этим же поиском; машин не правим вовсе.
    expect(calls.some((x) => x.op === "update" && x.table === "vehicles")).toBe(false);
    for (const c of calls.filter((x) => x.op === "update" && x.table === "fuel_cards")) {
      expect(c.filters.id).toBe("c1");
    }
  });
});

// T3 (/qa 28.09): увольнение задним числом — день после ухода, если журнал позже него пуст.
describe("releaseEmployeeHoldings: увольнение задним числом", () => {
  const back = { releaseOn: "2026-09-10", lateNote: "последний день 09.09" };
  const runBack = (db: never) =>
    releaseEmployeeHoldings(db, ORG, EMP, "user-1", "2026-09-14", "Сотрудник в архиве", TZ, back);

  it("карта возвращается днём после ухода", async () => {
    const { db, calls } = fakeDb(world({ cards: ["c1"], lastJournalOn: "2026-09-05" }));
    const r = await runBack(db);
    expect(r).toEqual({ tours: 0, cards: 1, failed: [] });
    const journal = calls.find((c) => c.table === "fuel_card_handovers" && c.op === "insert");
    expect(journal?.body).toMatchObject({ occurred_on: "2026-09-10", note: "Сотрудник в архиве" });
  });

  it("в журнале карты уже есть запись позже дня ухода — сегодня и пометка", async () => {
    const { db, calls } = fakeDb(world({ cards: ["c1"], lastJournalOn: "2026-09-12" }));
    const r = await runBack(db);
    expect(r.datedToday).toEqual(["cards"]);
    const journal = calls.find((c) => c.table === "fuel_card_handovers" && c.op === "insert");
    expect(journal?.body).toMatchObject({ occurred_on: "2026-09-14", note: "Сотрудник в архиве · последний день 09.09" });
  });

  it("прошлую дату база отвергла — повтор сегодняшней датой с пометкой, карта не остаётся за уволенным", async () => {
    let first = true;
    const { db, calls } = fakeDb((c) => {
      if (c.op === "insert" && c.table === "fuel_card_handovers" && first) {
        first = false;
        return { data: null, error: { message: "handover_before_last" } };
      }
      return world({ cards: ["c1"] })(c);
    });
    const r = await runBack(db);
    expect(r).toMatchObject({ cards: 1, failed: [], datedToday: ["cards"] });
    const inserts = calls.filter((c) => c.table === "fuel_card_handovers" && c.op === "insert");
    expect(inserts.map((c) => c.body?.occurred_on)).toEqual(["2026-09-10", "2026-09-14"]);
  });

  it("без возврата карт пересчёта нет — машину освобождение больше не снимает (17.10)", async () => {
    const { db } = fakeDb(world({ vehicles: ["v1"] }));
    await runBack(db);
    expect(recompute).not.toHaveBeenCalled();
  });

  it("без даты ухода — как раньше: сегодня, без пометки", async () => {
    const { db, calls } = fakeDb(world({ cards: ["c1"] }));
    const r = await run(db);
    expect(r.datedToday).toBeUndefined();
    const journal = calls.find((c) => c.table === "fuel_card_handovers" && c.op === "insert");
    expect(journal?.body).toMatchObject({ occurred_on: "2026-09-14", note: "Сотрудник в архиве" });
  });
});
