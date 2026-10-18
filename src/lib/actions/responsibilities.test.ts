// Два ответственных на раздел (271). Заглушка держит таблицу org_responsibilities в
// памяти и, как база, отказывает уникальностью (organization_id, category, slot) и
// (organization_id, category, member_id) — так видно, ЧТО действие записало и что
// второго слота без первого не остаётся.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = { id: string; organization_id: string; category: string; slot: 1 | 2; member_id: string };
let rows: Row[] = [];
let nextId = 1;
const members = new Map<string, string>([
  ["m1", "org-1"],
  ["m2", "org-1"],
  ["m3", "org-1"],
  ["mx", "org-2"],
]);
/** Вставка чужим админом между чтением и записью — гонка двойного тапа. */
let beforeWrite: (() => void) | null = null;

function violation(r: Row, ignoreId?: string) {
  for (const o of rows) {
    if (o.id === ignoreId || o.organization_id !== r.organization_id || o.category !== r.category) continue;
    if (o.slot === r.slot) return "org_responsibilities_org_category_slot_key";
    if (o.member_id === r.member_id) return "org_responsibilities_org_category_member_key";
  }
  return null;
}
const dup = (name: string) => ({
  code: "23505",
  message: `duplicate key value violates unique constraint "${name}"`,
});

function fakeDb() {
  return {
    from(table: string) {
      const filters: [string, unknown][] = [];
      let op: "select" | "insert" | "update" | "delete" = "select";
      let payload: Record<string, unknown> = {};
      let single = false;
      const match = (r: Record<string, unknown>) => filters.every(([k, v]) => r[k] === v);
      const run = () => {
        if (table === "organization_members") {
          const found = [...members].filter(([id, org]) => match({ id, organization_id: org }));
          const data = found.map(([id]) => ({ id }));
          return { data: single ? (data[0] ?? null) : data, error: null };
        }
        if (op === "select") {
          const data = rows.filter(match).map((r) => ({ ...r }));
          return { data: single ? (data[0] ?? null) : data, error: null };
        }
        const hook = beforeWrite;
        beforeWrite = null;
        hook?.();
        if (op === "delete") {
          const gone = rows.filter(match);
          rows = rows.filter((r) => !match(r));
          return { data: gone.map((r) => ({ id: r.id })), error: null };
        }
        if (op === "update") {
          const hit = rows.filter(match);
          for (const r of hit) {
            const next = { ...r, ...payload } as Row;
            const bad = violation(next, r.id);
            if (bad) return { data: null, error: dup(bad) };
            Object.assign(r, payload);
          }
          return { data: hit.map((r) => ({ id: r.id })), error: null };
        }
        // insert: база отказывает уникальностью слота и участника
        const row = { id: `r${nextId++}`, ...(payload as Omit<Row, "id">) } as Row;
        const bad = violation(row);
        if (bad) return { data: null, error: dup(bad) };
        rows.push(row);
        return { data: null, error: null };
      };
      const builder = {
        select: () => builder,
        eq: (k: string, v: unknown) => {
          filters.push([k, v]);
          return builder;
        },
        maybeSingle: () => {
          single = true;
          return builder;
        },
        insert: (p: Record<string, unknown>) => {
          op = "insert";
          payload = p;
          return builder;
        },
        update: (p: Record<string, unknown>) => {
          op = "update";
          payload = p;
          return builder;
        },
        delete: () => {
          op = "delete";
          return builder;
        },
        then: (resolve: (r: unknown) => unknown) => resolve(run()),
      };
      return builder;
    },
  };
}

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb() }));
vi.mock("@/lib/auth/session", () => ({
  getSessionContext: async () => ({ userId: "u1", organization: { id: "org-1" } }),
  canEditModule: () => true,
  assertCanWrite: () => {},
}));

const { setResponsibility, clearResponsibility } = await import("./responsibilities");

const fleet = () =>
  rows
    .filter((r) => r.category === "fleet")
    .sort((a, b) => a.slot - b.slot)
    .map((r) => [r.slot, r.member_id]);
const code = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return (e as { digest?: string }).digest;
  }
  return "no error";
};

beforeEach(() => {
  rows = [];
  nextId = 1;
  beforeWrite = null;
});

describe("setResponsibility", () => {
  it("первый ответственный — слот 1", async () => {
    await setResponsibility({ category: "fleet", slot: 1, memberId: "m1", expectedMemberId: null });
    expect(fleet()).toEqual([[1, "m1"]]);
  });

  it("второй слот при пустом первом ставит в слот 1 — второго без первого не бывает", async () => {
    await setResponsibility({ category: "fleet", slot: 2, memberId: "m2", expectedMemberId: null });
    expect(fleet()).toEqual([[1, "m2"]]);
  });

  it("двое — слоты 1 и 2; замена в слоте меняет только его", async () => {
    await setResponsibility({ category: "fleet", slot: 1, memberId: "m1", expectedMemberId: null });
    await setResponsibility({ category: "fleet", slot: 2, memberId: "m2", expectedMemberId: null });
    await setResponsibility({ category: "fleet", slot: 2, memberId: "m3", expectedMemberId: "m2" });
    expect(fleet()).toEqual([
      [1, "m1"],
      [2, "m3"],
    ]);
  });

  it("тот же человек в оба слота — respSameMemberTwice, ничего не записано", async () => {
    await setResponsibility({ category: "fleet", slot: 1, memberId: "m1", expectedMemberId: null });
    expect(await code(setResponsibility({ category: "fleet", slot: 2, memberId: "m1", expectedMemberId: null }))).toBe(
      "respSameMemberTwice",
    );
    expect(fleet()).toEqual([[1, "m1"]]);
  });

  it("повторный выбор того же человека в его же слот — без ошибки", async () => {
    await setResponsibility({ category: "fleet", slot: 1, memberId: "m1", expectedMemberId: null });
    await setResponsibility({ category: "fleet", slot: 1, memberId: "m1", expectedMemberId: "m1" });
    expect(fleet()).toEqual([[1, "m1"]]);
  });

  it("гонка: второй админ успел поставить того же человека — respSameMemberTwice, одна строка", async () => {
    await setResponsibility({ category: "fleet", slot: 1, memberId: "m1", expectedMemberId: null });
    beforeWrite = () => rows.push({ id: "race", organization_id: "org-1", category: "fleet", slot: 2, member_id: "m2" });
    expect(await code(setResponsibility({ category: "fleet", slot: 1, memberId: "m2", expectedMemberId: "m1" }))).toBe(
      "respSameMemberTwice",
    );
    expect(fleet()).toEqual([
      [1, "m1"],
      [2, "m2"],
    ]);
  });

  it("двойной тап при пустом разделе — одна строка", async () => {
    await Promise.all([
      setResponsibility({ category: "fleet", slot: 2, memberId: "m2", expectedMemberId: null }),
      setResponsibility({ category: "fleet", slot: 2, memberId: "m2", expectedMemberId: null }),
    ]);
    expect(fleet()).toEqual([[1, "m2"]]);
  });

  it("одинокий второй слот (первый снят каскадом) — правка второго заменяет его, а не добавляет", async () => {
    rows.push({ id: "lone", organization_id: "org-1", category: "fleet", slot: 2, member_id: "m2" });
    await setResponsibility({ category: "fleet", slot: 2, memberId: "m3", expectedMemberId: "m2" });
    expect(fleet()).toEqual([[2, "m3"]]);
  });

  it("одинокий второй слот — первый заполняется отдельно, второй на месте", async () => {
    rows.push({ id: "lone", organization_id: "org-1", category: "fleet", slot: 2, member_id: "m2" });
    await setResponsibility({ category: "fleet", slot: 1, memberId: "m1", expectedMemberId: null });
    expect(fleet()).toEqual([
      [1, "m1"],
      [2, "m2"],
    ]);
  });

  it("гонка: два админа заполняют одно пустое место — второй получает respSlotTaken", async () => {
    await setResponsibility({ category: "fleet", slot: 1, memberId: "m1", expectedMemberId: null });
    beforeWrite = () => rows.push({ id: "race", organization_id: "org-1", category: "fleet", slot: 2, member_id: "m2" });
    expect(
      await code(setResponsibility({ category: "fleet", slot: 2, memberId: "m3", expectedMemberId: null })),
    ).toBe("respSlotTaken");
    expect(fleet()).toEqual([
      [1, "m1"],
      [2, "m2"],
    ]);
  });

  it("гонка: место заменили, пока форма была открыта — respSlotTaken, чужая замена остаётся", async () => {
    await setResponsibility({ category: "fleet", slot: 1, memberId: "m1", expectedMemberId: null });
    beforeWrite = () => {
      rows.find((r) => r.slot === 1)!.member_id = "m2";
    };
    expect(
      await code(setResponsibility({ category: "fleet", slot: 1, memberId: "m3", expectedMemberId: "m1" })),
    ).toBe("respSlotTaken");
    expect(fleet()).toEqual([[1, "m2"]]);
  });

  it("место уже заняли до чтения — форма видела пусто: respSlotTaken", async () => {
    await setResponsibility({ category: "fleet", slot: 1, memberId: "m1", expectedMemberId: null });
    expect(
      await code(setResponsibility({ category: "fleet", slot: 1, memberId: "m2", expectedMemberId: null })),
    ).toBe("respSlotTaken");
    expect(fleet()).toEqual([[1, "m1"]]);
  });

  it("участник чужой организации — notFound", async () => {
    expect(await code(setResponsibility({ category: "fleet", slot: 1, memberId: "mx", expectedMemberId: null }))).toBe("notFound");
    expect(rows).toEqual([]);
  });
});

describe("clearResponsibility", () => {
  it("снятие второго удаляет ровно его", async () => {
    await setResponsibility({ category: "fleet", slot: 1, memberId: "m1", expectedMemberId: null });
    await setResponsibility({ category: "fleet", slot: 2, memberId: "m2", expectedMemberId: null });
    await clearResponsibility({ category: "fleet", slot: 2 });
    expect(fleet()).toEqual([[1, "m1"]]);
  });

  it("снятие первого при заполненном втором — второй переезжает в слот 1", async () => {
    await setResponsibility({ category: "fleet", slot: 1, memberId: "m1", expectedMemberId: null });
    await setResponsibility({ category: "fleet", slot: 2, memberId: "m2", expectedMemberId: null });
    await clearResponsibility({ category: "fleet", slot: 1 });
    expect(fleet()).toEqual([[1, "m2"]]);
  });

  it("другие разделы не трогает", async () => {
    await setResponsibility({ category: "fleet", slot: 1, memberId: "m1", expectedMemberId: null });
    await setResponsibility({ category: "hr", slot: 1, memberId: "m1", expectedMemberId: null });
    await clearResponsibility({ category: "fleet", slot: 1 });
    expect(rows.map((r) => [r.category, r.slot, r.member_id])).toEqual([["hr", 1, "m1"]]);
  });

  it("пустой слот — notFound", async () => {
    expect(await code(clearResponsibility({ category: "fleet", slot: 1 }))).toBe("notFound");
  });

  it("слот 1 заняли между удалением и переездом — respSlotTaken, второй остаётся на месте", async () => {
    await setResponsibility({ category: "fleet", slot: 1, memberId: "m1", expectedMemberId: null });
    await setResponsibility({ category: "fleet", slot: 2, memberId: "m2", expectedMemberId: null });
    // Первая запись — удаление слота 1; перед второй (переезд) чужой админ ставит m3 в слот 1.
    beforeWrite = () => {
      beforeWrite = () =>
        rows.push({ id: "race", organization_id: "org-1", category: "fleet", slot: 1, member_id: "m3" });
    };
    expect(await code(clearResponsibility({ category: "fleet", slot: 1 }))).toBe("respSlotTaken");
    expect(fleet()).toEqual([
      [1, "m3"],
      [2, "m2"],
    ]);
  });
});
