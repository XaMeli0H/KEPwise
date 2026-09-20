import { beforeEach, describe, expect, it, vi } from "vitest";
import { ActionError } from "@/lib/actions/action-error";
import { actionErrorKey } from "@/lib/i18n/action-errors";
import { t } from "@/lib/i18n/messages";
import { recomputeQuietly } from "@/lib/fuel-audit/recompute-server";
import { recomputeFindingsQuietly } from "@/lib/fuel-audit/findings-server";
import { releasedAtFor, syncVehicleAssignment } from "./assignment-server";

// Пересчёт заправок ходит в базу — в тесте подменён: проверяем, что его зовут
// ровно там, где закрепление действительно изменилось.
vi.mock("@/lib/fuel-audit/recompute-server", () => ({
  recomputeQuietly: vi.fn(async () => {}),
}));
// Пересчёт находок — тоже в базу (сервисным ключом), тестам без него не обойтись бы
// без реального admin-клиента; здесь важно только то, что вызывается ПОСЛЕ привязки.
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

// Расхождение часов: строка открывается моментом БД (now() триггера 150), а
// закрываем её часами сервера. Если сервер отстал, released_at не должен
// оказаться раньше assigned_at — иначе страж update (150) отклонит закрытие
// (`released_at must not precede assigned_at`), и syncVehicleAssignment вставит
// вторую открытую строку поверх незакрытой.
describe("releasedAtFor", () => {
  it("берёт серверные часы, когда они позже начала строки", () => {
    const assignedAt = new Date("2026-09-01T00:00:00.000Z").toISOString();
    const now = new Date("2026-09-15T12:00:00.000Z");
    expect(releasedAtFor(assignedAt, now)).toBe(now.toISOString());
  });

  it("не уходит раньше assigned_at, если серверные часы отстали", () => {
    const assignedAt = new Date("2026-09-15T12:00:00.500Z").toISOString();
    const now = new Date("2026-09-15T12:00:00.000Z"); // сервер на полсекунды позади БД
    expect(releasedAtFor(assignedAt, now)).toBe(assignedAt);
  });

  it("момент в момент — тоже не раньше", () => {
    const assignedAt = new Date("2026-09-15T12:00:00.000Z").toISOString();
    expect(releasedAtFor(assignedAt, new Date(assignedAt))).toBe(assignedAt);
  });
});

type Result = { data: unknown; error: { message: string } | null };

/** Поддельный клиент: цепочка методов возвращает себя, await отдаёт заданный результат. */
function fakeSupabase(r: { open: unknown[]; closed?: Result; inserted?: Result }) {
  const ops: string[] = [];
  const chain = (op: string, result: Result | undefined) => {
    ops.push(op);
    const c: Record<string, unknown> = {};
    for (const m of ["select", "eq", "is", "order", "limit"]) c[m] = () => c;
    c.then = (resolve: (v: Result) => unknown) => Promise.resolve(result ?? { data: null, error: null }).then(resolve);
    return c;
  };
  const client = {
    from: () => ({
      select: () => chain("select", { data: r.open, error: null }),
      update: () => chain("update", r.closed),
      insert: () => chain("insert", r.inserted),
    }),
  };
  return { client: client as never, ops };
}

const caught = async (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e);

describe("syncVehicleAssignment — свой код ошибки (FR4)", () => {
  const open = [{ id: "row1", employee_id: "e1", assigned_at: "2026-09-01T00:00:00Z" }];

  it("закрытие отказало (0 строк) — errVehicleHistory, новая строка не вставляется", async () => {
    const { client, ops } = fakeSupabase({ open, closed: { data: [], error: null } });
    const e = await caught(syncVehicleAssignment(client, "org", "veh", "e2", "u1"));
    expect(e).toBeInstanceOf(ActionError);
    expect((e as ActionError).digest).toBe("errVehicleHistory");
    expect(ops).toEqual(["select", "update"]);
  });

  it("вставка отказала — errVehicleHistory", async () => {
    const { client } = fakeSupabase({ open: [], inserted: { data: null, error: { message: "denied" } } });
    const e = await caught(syncVehicleAssignment(client, "org", "veh", "e2", "u1"));
    expect((e as ActionError).digest).toBe("errVehicleHistory");
  });

  it("успех и «без изменений» — без ошибки, и «изменилось ли» видно вызывающему", async () => {
    const same = fakeSupabase({ open });
    await expect(syncVehicleAssignment(same.client, "org", "veh", "e1", "u1")).resolves.toBe(false);
    expect(same.ops).toEqual(["select"]);
    const ok = fakeSupabase({ open, closed: { data: [{ id: "row1" }], error: null }, inserted: { data: [{ id: "row2" }], error: null } });
    await expect(syncVehicleAssignment(ok.client, "org", "veh", "e2", "u1")).resolves.toBe(true);
    expect(ok.ops).toEqual(["select", "update", "insert"]);
  });

  // Спек § 5.1: машина заправки — производная от того, кто был за рулём. Смена
  // закрепления без пересчёта оставляет прошлые заправки за прежней машиной.
  // Область обязательна: полный проход читает всю таблицу заправок организации под
  // сервисным ключом, а права `fuel` у сменившего закрепление может не быть вовсе.
  // Поэтому проверяем не только «позвали один раз», но и ЧТО именно просили пересчитать:
  // прежнего и нового водителя (у них меняется машина) и саму машину.
  it("с поясом организации пересчитывает привязку заправок — один раз и только по затронутым", async () => {
    const ok = fakeSupabase({ open, closed: { data: [{ id: "row1" }], error: null }, inserted: { data: [{ id: "row2" }], error: null } });
    await syncVehicleAssignment(ok.client, "org", "veh", "e2", "u1", { tz: "Europe/Berlin" });
    expect(recompute).toHaveBeenCalledTimes(1);
    expect(recompute).toHaveBeenCalledWith("org", "Europe/Berlin", "fleet", {
      scope: { employeeIds: ["e1", "e2"], vehicleIds: ["veh"] },
    });
    // Находки — ПОСЛЕ привязки: правила читают уже пересчитанные колонки строки.
    expect(recomputeFindings).toHaveBeenCalledTimes(1);
    expect(recomputeFindings).toHaveBeenCalledWith("org", "Europe/Berlin", "fleet", expect.any(Object));
  });

  it("без изменений и без пояса не пересчитывает", async () => {
    const same = fakeSupabase({ open });
    await syncVehicleAssignment(same.client, "org", "veh", "e1", "u1", { tz: "Europe/Berlin" });
    const ok = fakeSupabase({ open, closed: { data: [{ id: "row1" }], error: null }, inserted: { data: [{ id: "row2" }], error: null } });
    // Батч (импорт, откат) пояс не передаёт: он зовёт пересчёт сам, один раз в конце.
    await syncVehicleAssignment(ok.client, "org", "veh", "e2", "u1");
    expect(recompute).not.toHaveBeenCalled();
    expect(recomputeFindings).not.toHaveBeenCalled();
  });

  it("код известен клиенту и переведён во всех языках", () => {
    expect(actionErrorKey("errVehicleHistory")).toBe("errVehicleHistory");
    for (const l of ["de", "ru", "ro", "en", "tr", "pl"] as const) expect(t(l, "errVehicleHistory")).not.toBe("errVehicleHistory");
  });
});
