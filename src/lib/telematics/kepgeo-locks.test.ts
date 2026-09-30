import { describe, expect, it } from "vitest";
import { distinctSchedulesCount, isDaytimeLock, lockToWork, parseBulkResults, parseSchedulesList, replacedCount, sameSchedule, scheduleNote, startsLockingCount, workToLock } from "./kepgeo-locks";

const berlin = { enabled: true, tz: "Europe/Berlin" };

describe("окно блокировки ↔ рабочее время провайдера (прогулка 30.09, п. 1)", () => {
  it("«блокировать с 20:00 до 06:00» — провайдеру «работает с 06:00 до 20:00»", () => {
    expect(lockToWork({ lockFrom: "20:00", lockUntil: "06:00", workDays: [5, 1, 2] })).toEqual({ workFrom: "06:00", workUntil: "20:00", workDays: [1, 2, 5] });
  });

  it("обратно — то же окно", () => {
    expect(workToLock({ workFrom: "06:00", workUntil: "20:00", workDays: [1, 2, 3, 4, 5] })).toEqual({ lockFrom: "20:00", lockUntil: "06:00", workDays: [1, 2, 3, 4, 5] });
  });
});

describe("замена чужого графика видна до сохранения (п. 5)", () => {
  const target = { workFrom: "06:00", workUntil: "20:00", workDays: [1, 2, 3, 4, 5] };
  it("без графика и с тем же графиком — не замена; другой — замена", () => {
    const schedules = {
      a: null,
      b: { ...berlin, ...target },
      c: { ...berlin, workFrom: "07:00", workUntil: "19:00", workDays: [1, 2, 3, 4, 5] },
      d: { ...berlin, ...target, workDays: [1, 2, 3, 4, 5, 6] },
    };
    expect(replacedCount(["a", "b", "c", "d", "unknown"], schedules, target)).toBe(2);
  });

  it("sameSchedule не смотрит на пояс, null равен только null", () => {
    expect(sameSchedule(target, { ...target })).toBe(true);
    expect(sameSchedule(null, null)).toBe(true);
    expect(sameSchedule(target, null)).toBe(false);
  });
});

describe("разбор ответов массовых ручек", () => {
  it("список графиков: негодный — как отсутствующий, running=false доходит", () => {
    const r = parseSchedulesList({
      running: false,
      schedules: [
        { vehicleId: "veh_1", schedule: { enabled: true, tz: "Europe/Berlin", workFrom: "06:00", workUntil: "20:00", workDays: [1, 2] } },
        { vehicleId: "veh_2", schedule: null },
        { vehicleId: "veh_3", schedule: { workFrom: "06:00", workUntil: "06:00", workDays: [1] } },
        { schedule: null },
      ],
    });
    expect(r.running).toBe(false);
    expect(r.schedules).toEqual({ veh_1: { ...berlin, workFrom: "06:00", workUntil: "20:00", workDays: [1, 2] }, veh_2: null, veh_3: null });
  });

  it("итог по машинам: машина без строки в ответе — «не принято», повтор — один раз", () => {
    const r = parseBulkResults({ results: [{ vehicleId: "veh_1", ok: true }, { vehicleId: "veh_2", ok: false, reason: "upstream" }] }, ["veh_1", "veh_2", "veh_3", "veh_1"]);
    expect(r).toEqual([
      { vehicleId: "veh_1", ok: true, reason: null },
      { vehicleId: "veh_2", ok: false, reason: "upstream" },
      { vehicleId: "veh_3", ok: false, reason: "unknown" },
    ]);
  });
});

describe("QA 30.09: что было до массовой правки и чем она обернётся", () => {
  const work = { workFrom: "06:00", workUntil: "20:00", workDays: [1, 2, 3, 4, 5] };
  const schedules = {
    a: null,
    b: { ...berlin, ...work },
    c: { ...berlin, workFrom: "07:00", workUntil: "19:00", workDays: [1, 2, 3, 4, 5] },
  };

  it("прежний график словами для журнала: был / не было / не знаем", () => {
    expect(scheduleNote(work)).toBe("06:00-20:00 d=12345");
    expect(scheduleNote(null)).toBe("none");
    expect(scheduleNote(undefined)).toBe("unknown");
  });

  it("машины без графика начнут запираться — считаем только прочитанные", () => {
    expect(startsLockingCount(["a", "b", "c", "unread"], schedules)).toBe(1);
  });

  it("разные графики у выбранных — «Убрать» снимет все", () => {
    expect(distinctSchedulesCount(["a", "b", "c"], schedules)).toBe(2);
    expect(distinctSchedulesCount(["a", "b"], schedules)).toBe(1);
  });

  it("окно внутри дня даёт рабочее время через полночь — предупреждение", () => {
    expect(isDaytimeLock(lockToWork({ lockFrom: "08:00", lockUntil: "17:00", workDays: [1] }))).toBe(true);
    expect(isDaytimeLock(lockToWork({ lockFrom: "20:00", lockUntil: "06:00", workDays: [1] }))).toBe(false);
  });
});
