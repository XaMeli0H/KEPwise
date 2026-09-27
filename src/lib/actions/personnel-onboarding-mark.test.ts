// setOnboardingItem: пять быстрых галочек подряд — все пять в базе (жалоба владельца 28.09).
//
// Причина потерь была в записи «прочитать jsonb → поменять ключ в JS → записать целиком»:
// параллельные нажатия читали одно состояние, и последняя запись стирала остальные. С 204
// действие меняет ОДИН ключ функцией базы `set_onboarding_mark`. Здесь база смоделирована
// так, как её ведёт Postgres: каждый вызов функции — атомарная правка одного ключа, а
// чтение и запись jsonb целиком в действии запрещены (любой `update` employees роняет тест).
import { beforeEach, describe, expect, it, vi } from "vitest";

/** jsonb onboarding одного сотрудника в «базе». */
let row: Record<string, unknown> = {};
const rpcCalls: { fn: string; args: Record<string, unknown> }[] = [];
let rpcAnswer: { data: unknown; error: { message: string } | null } | null = null;

function fakeDb() {
  return {
    from(table: string) {
      const builder = {
        select: () => builder,
        eq: () => builder,
        maybeSingle: () => builder,
        single: () => builder,
        update: () => {
          throw new Error(`update ${table}: onboarding пишется только через set_onboarding_mark`);
        },
        then: (resolve: (r: { data: unknown; error: null }) => unknown) =>
          resolve({ data: table === "onboarding_items" ? { is_active: true } : null, error: null }),
      };
      return builder;
    },
    async rpc(fn: string, args: Record<string, unknown>) {
      rpcCalls.push({ fn, args });
      // Сеть: ответы приходят вперемешку — как у пяти запросов из одной карточки.
      await new Promise((r) => setTimeout(r, Math.random() * 5));
      if (rpcAnswer) return rpcAnswer;
      const key = args.p_key as string;
      if (args.p_mark === null) {
        const next = { ...row };
        delete next[key];
        row = next;
      } else {
        row = { ...row, [key]: args.p_mark };
      }
      return { data: true, error: null };
    },
  };
}

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/auth/session", () => ({
  getSessionContext: async () => ({
    userId: "u1",
    profile: { locale: "ru", full_name: "Анна Кадры" },
    organization: { id: "org-1", timezone: "Europe/Berlin" },
    isPlatformAdmin: false,
  }),
  hasOrgContext: () => true,
  canEditModule: () => true,
  canWrite: () => true,
  isAdmin: () => false,
}));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: vi.fn() }));
vi.mock("@/lib/activity/track-server", () => ({ trackAction: async () => {} }));

const { setOnboardingItem } = await import("./personnel");
const { revalidatePath } = await import("next/cache");

beforeEach(() => {
  row = {};
  rpcCalls.length = 0;
  rpcAnswer = null;
  vi.mocked(revalidatePath).mockClear();
});

describe("setOnboardingItem — одна галочка, один ключ", () => {
  it("пять нажатий одновременно — в базе все пять", async () => {
    const keys = ["contract", "id", "scanner", "tour", "vehicle"];
    await Promise.all(keys.map((item) => setOnboardingItem({ employee_id: "emp-1", item, done: true })));
    expect(Object.keys(row).sort()).toEqual([...keys].sort());
    expect(rpcCalls.every((c) => c.fn === "set_onboarding_mark")).toBe(true);
    expect(rpcCalls.map((c) => c.args.p_org)).toEqual(Array(5).fill("org-1"));
  });

  it("снятие одной галочки не трогает соседние", async () => {
    row = { contract: { at: "2026-09-01T00:00:00Z", by: "u0" }, id: true };
    await setOnboardingItem({ employee_id: "emp-1", item: "contract", done: false });
    expect(row).toEqual({ id: true });
    expect(rpcCalls[0].args.p_mark).toBeNull();
  });

  it("отметка — кто и когда, подпись под галочкой возвращается готовой", async () => {
    const res = await setOnboardingItem({ employee_id: "emp-1", item: "scanner", done: true });
    expect(row.scanner).toMatchObject({ by: "u1" });
    expect(res.label).toMatch(/^Анна Кадры · \d{2}\.\d{2}\.\d{4}/);
  });

  it("карточку целиком на каждое нажатие не перерисовываем", async () => {
    await setOnboardingItem({ employee_id: "emp-1", item: "tour", done: true });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("ноль строк (отказ политики) — отказ словами, а не «сохранено»", async () => {
    rpcAnswer = { data: false, error: null };
    await expect(setOnboardingItem({ employee_id: "emp-1", item: "tour", done: true })).rejects.toMatchObject({
      digest: "errNoRightsHere",
    });
  });
});
