import { describe, expect, it } from "vitest";
import { insertOdometerPoint, insertOdometerPointWithId, needsOdometerPoint } from "./odometer-point";

/**
 * Правило владельца: любой километраж, который человек или прибор ввёл в
 * систему, становится строкой журнала `vehicle_odometer_entries`, а
 * `vehicles.current_odometer` — производная от него (триггер 157).
 *
 * Здесь проверяется то, на чём это правило держится в коде: когда точку писать
 * надо, а когда нет, и что отказ записи не выглядит успехом.
 */
describe("нужна ли точка журнала", () => {
  it("показание из формы заводит точку", () => {
    expect(needsOdometerPoint(120_000)).toBe(true);
  });

  it("ноль — это незаполненное поле, а не заводской пробег", () => {
    // Поле в форме машины подставляется нулём. Точка «0 км» сделала бы первым
    // интервалом расхода весь пробег машины — сотни литров на 100 км в аудите.
    expect(needsOdometerPoint(0)).toBe(false);
  });

  it("пусто и мусор точку не заводят", () => {
    expect(needsOdometerPoint(null)).toBe(false);
    expect(needsOdometerPoint(undefined)).toBe(false);
    expect(needsOdometerPoint(Number.NaN)).toBe(false);
    expect(needsOdometerPoint(-5)).toBe(false);
  });

  it("повторное сохранение карточки без правки пробега точку не плодит", () => {
    // Две точки с одним числом в разные дни — интервал «ноль километров за
    // неделю», готовая находка аудита на пустом месте.
    expect(needsOdometerPoint(120_000, 120_000)).toBe(false);
    expect(needsOdometerPoint(120_000.4, 120_000)).toBe(false);
  });

  it("изменённое показание точку заводит", () => {
    expect(needsOdometerPoint(121_000, 120_000)).toBe(true);
    // Вниз — тоже точка: число ввёл человек, а поднимать счётчик или нет,
    // решает триггер (вставка назад пробег не тянет, решение 30).
    expect(needsOdometerPoint(119_000, 120_000)).toBe(true);
  });
});

type Reply = { data: unknown; error: { message: string } | null };

/** Поддельный PostgREST: запоминает таблицу, тело вставки и факт `.select()`. */
function fakeDb(reply: Reply) {
  const calls: { table: string; body: Record<string, unknown>; selected: boolean }[] = [];
  const client = {
    from: (table: string) => ({
      insert: (body: Record<string, unknown>) => {
        const call = { table, body, selected: false };
        const chain: Record<string, unknown> = {
          select: () => {
            call.selected = true;
            return chain;
          },
          then: (res: (v: Reply) => unknown) => {
            calls.push(call);
            return Promise.resolve(reply).then(res);
          },
        };
        return chain;
      },
    }),
  };
  return { client: client as never, calls };
}

describe("запись точки журнала", () => {
  const point = {
    orgId: "org-1",
    vehicleId: "veh-1",
    odometer: 120_000.6,
    recordedBy: "user-1",
  };

  it("пишет в журнал с организацией, автором и источником manual", async () => {
    const { client, calls } = fakeDb({ data: [{ id: "p1" }], error: null });
    expect(await insertOdometerPoint(client, point)).toBeNull();
    expect(calls).toHaveLength(1);
    expect(calls[0].table).toBe("vehicle_odometer_entries");
    expect(calls[0].body).toMatchObject({
      organization_id: "org-1",
      vehicle_id: "veh-1",
      odometer: 120_001, // дробное показание округляем: колонка integer
      recorded_by: "user-1",
      source: "manual",
      comment: "",
    });
  });

  it("результат вставки проверяется через select(\"id\")", async () => {
    const { client, calls } = fakeDb({ data: [{ id: "p1" }], error: null });
    await insertOdometerPoint(client, point);
    expect(calls[0].selected, "без select(\"id\") отказ RLS не отличить от успеха").toBe(true);
  });

  it("ноль строк без ошибки — это отказ RLS, а не успех", async () => {
    // Самая тихая из поломок: право fleet: edit отозвали между открытием формы
    // и сохранением. Без этой проверки экран сказал бы «сохранено».
    const { client } = fakeDb({ data: [], error: null });
    expect(await insertOdometerPoint(client, point)).toBe("odometer_point_refused");
  });

  it("ошибка базы возвращается вызывающему, а не теряется", async () => {
    const { client } = fakeDb({ data: null, error: { message: "boom" } });
    expect(await insertOdometerPoint(client, point)).toBe("boom");
  });

  it("источник и комментарий передаются как есть", async () => {
    const { client, calls } = fakeDb({ data: [{ id: "p1" }], error: null });
    await insertOdometerPoint(client, {
      ...point,
      recordedBy: null,
      source: "telematics",
      comment: "GPS",
    });
    expect(calls[0].body).toMatchObject({ source: "telematics", comment: "GPS", recorded_by: null });
  });

  it("insertOdometerPointWithId возвращает id вставленной строки", async () => {
    const { client } = fakeDb({ data: [{ id: "p1" }], error: null });
    expect(await insertOdometerPointWithId(client, point)).toEqual({ error: null, id: "p1" });
    const refused = fakeDb({ data: [], error: null });
    expect(await insertOdometerPointWithId(refused.client, point)).toEqual({
      error: "odometer_point_refused",
      id: null,
    });
  });
});
