// Привязка акта повреждений к ДТП (решение владельца 20.09): отметка повреждений
// — обязательный шаг ДТП и делается прямо из него, через `?accident=` на экране
// повреждений.
//
// Почему это сторож, а не формальность. Связь пишется СЛУЖЕБНЫМ клиентом: акт
// заводит человек с правом `inspection`/`fleet`, а политики 164 требуют
// `incidents`, и обычным клиентом вставка вернула бы ноль строк БЕЗ ОШИБКИ.
// Служебный ключ RLS не спрашивает — значит единственное, что стоит между
// параметром из адресной строки и чужими данными, это сверка ДТП по организации
// и машине прямо здесь. Второе: неудача связи не имеет права потерять акт —
// документ с подписями уже сохранён, и человеку надо сказать словами, а не
// откатить.
//
// Supabase — записывающая заглушка (образец — fines.guard.test.ts): она помнит,
// какой клиент какую таблицу трогал и с чем.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Call = { client: "user" | "admin"; table: string; op: string; payload?: unknown };
const calls: Call[] = [];

/** Строка ДТП, которую заглушка отдаёт на запрос `accidents`; null — «не нашлось». */
let accidentRow: Record<string, unknown> | null = null;
/** Вставка связи вернула ноль строк (так выглядит отказ политики). */
let linkInsertEmpty = false;

function fakeDb(client: "user" | "admin") {
  return {
    from(table: string) {
      let one = false;
      let op = "select";
      let payload: unknown;
      const builder = {
        select: () => builder,
        insert: (v: unknown) => {
          op = "insert";
          payload = v;
          return builder;
        },
        update: (v: unknown) => {
          op = "update";
          payload = v;
          return builder;
        },
        delete: () => {
          op = "delete";
          return builder;
        },
        eq: () => builder,
        is: () => builder,
        in: () => builder,
        order: () => builder,
        range: () => builder,
        single: () => {
          one = true;
          return builder;
        },
        maybeSingle: () => {
          one = true;
          return builder;
        },
        then: (resolve: (r: { data: unknown; error: null }) => unknown) => {
          calls.push({ client, table, op, payload });
          return resolve({ data: rowFor(table, op, one), error: null });
        },
      };
      return builder;
    },
    storage: {
      from: () => ({
        upload: async () => ({ error: null }),
      }),
    },
  };
}

function rowFor(table: string, op: string, one: boolean): unknown {
  if (op !== "select" && op !== "insert") return null;
  if (table === "accidents") return accidentRow;
  if (table === "accident_damage_inspections") return linkInsertEmpty ? [] : [{ id: "link-1" }];
  if (op === "insert") return one ? { id: "insp-1" } : null;
  if (table === "vehicles") return { id: "v1", fleet_number: "101", plate_number: "B-KW 101" };
  if (table === "employees") return { id: "e1", full_name: "Petru" };
  if (table === "organizations") return { timezone: "Europe/Berlin" };
  return one ? null : [];
}

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb("user") }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => fakeDb("admin") }));
vi.mock("@/lib/i18n/deepl", () => ({ translateNote: async () => null }));
vi.mock("@/lib/report/photo-data-urls", () => ({ photoDataUrls: async () => ({}) }));
vi.mock("@/lib/report/damage-report-html", () => ({
  buildInspectionReportFile: () => ({ html: "<html></html>", fileName: "a.html" }),
  buildRepairReportFile: () => ({ html: "<html></html>", fileName: "b.html" }),
}));
vi.mock("@/lib/auth/session", () => ({
  getSessionContext: async () => ({
    userId: "u1",
    profile: { locale: "ru", full_name: "Диспетчер" },
    organization: { id: "org-1", name: "KEP", timezone: "Europe/Berlin" },
    membership: { module_access: {} },
    isPlatformAdmin: false,
  }),
  canEditModule: () => true,
}));

const { submitVehicleInspection } = await import("./vehicle-inspection-actions");

/** Минимально валидный акт: одна метка + две обязательные подписи. */
function payload() {
  const png = "data:image/png;base64,AAAA";
  return {
    marks: [
      {
        view: "front" as const,
        zoneId: "bumper",
        label: "Бампер",
        damageType: "scratch" as const,
        markKind: "point" as const,
        points: [{ x: 10, y: 20 }],
      },
    ],
    culpritEmployeeId: null,
    culpritNote: null,
    signatures: [
      { role: "driver" as const, name: "Petru", dataUrl: png },
      { role: "inspector" as const, name: "Диспетчер", dataUrl: png },
    ],
    repairCostEstimate: 1200,
    estimateNote: "Бампер под замену",
  };
}

const linkCalls = () =>
  calls.filter((c) => c.table === "accident_damage_inspections" && c.op === "insert");

beforeEach(() => {
  calls.length = 0;
  linkInsertEmpty = false;
  accidentRow = { id: "acc-1" };
});

describe("акт из карточки ДТП привязывается к нему", () => {
  it("своё ДТП этой машины: связь записана служебным клиентом, linkFailed ложный", async () => {
    const result = await submitVehicleInspection("v1", payload(), "acc-1");

    expect(result.success).toBe(true);
    expect(result.linkFailed).toBe(false);
    const link = linkCalls();
    expect(link).toHaveLength(1);
    // Именно служебным: обычный клиент у человека без права `incidents` молча
    // записал бы ноль строк.
    expect(link[0].client).toBe("admin");
    expect(link[0].payload).toEqual({
      organization_id: "org-1",
      accident_id: "acc-1",
      inspection_id: "insp-1",
      linked_by: "u1",
    });
    // ДТП сверено до вставки — и тоже служебным клиентом.
    expect(calls.some((c) => c.table === "accidents" && c.client === "admin")).toBe(true);
  });

  it("без параметра ДТП вовсе не читается и связь не пишется", async () => {
    const result = await submitVehicleInspection("v1", payload());

    expect(result.success).toBe(true);
    expect(result.linkFailed).toBe(false);
    expect(calls.some((c) => c.table === "accidents")).toBe(false);
    expect(linkCalls()).toEqual([]);
  });

  it("чужое ДТП (или ДТП другой машины): связи нет, но акт сохранён", async () => {
    // Сверка идёт запросом с organization_id и vehicle_id — чужая строка просто
    // не находится.
    accidentRow = null;

    const result = await submitVehicleInspection("v1", payload(), "acc-чужое");

    expect(result.success).toBe(true);
    expect(result.inspectionId).toBe("insp-1");
    expect(result.linkFailed).toBe(true);
    expect(linkCalls()).toEqual([]);
  });

  it("вставка связи вернула ноль строк: акт всё равно сохранён, экран получает linkFailed", async () => {
    linkInsertEmpty = true;

    const result = await submitVehicleInspection("v1", payload(), "acc-1");

    expect(result.success).toBe(true);
    expect(result.inspectionId).toBe("insp-1");
    expect(result.linkFailed).toBe(true);
    // Акт не откатывали: строку осмотра никто не удалял.
    expect(calls.some((c) => c.table === "vehicle_damage_inspections" && c.op === "delete")).toBe(
      false,
    );
  });
});
