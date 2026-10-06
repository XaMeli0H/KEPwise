// Движок правил аудита топлива, § 5.4 спека.
//
// Цена ошибки здесь двусторонняя и обе стороны дорогие. Ложная находка стоит
// разговора с водителем, которого не в чем упрекнуть: пара таких — и весь
// аудит перестают читать. Пропущенная находка стоит тех самых литров, ради
// которых модуль и строится. Поэтому у каждого правила проверяем три вещи:
// что оно срабатывает, что оно НЕ срабатывает на шаг от границы, и что оно
// молчит, когда данных для вывода нет (бак, норма, земля не заданы).
import { describe, it, expect } from "vitest";
import { DEFAULT_AUDIT_SETTINGS } from "./audit-settings";
import { buildIntervals } from "./consumption";
import { halfKeyFor, runRules, type Finding, type RuleContext, type RuleTransaction, type RuleVehicle } from "./rules";

const S = DEFAULT_AUDIT_SETTINGS;

// 2026-09-17 — четверг, 2026-09-20 — воскресенье, 2026-10-03 — суббота (День единства).
const tx = (over: Partial<RuleTransaction> = {}): RuleTransaction => ({
  txKey: "hoyer:482682:2026-09-17T08:10:50.00",
  id: "tx-1",
  cardNumber: "482682",
  cardId: "card-1",
  employeeId: "emp-1",
  vehicleId: "veh-1",
  resolution: "resolved",
  occurredAt: "2026-09-17T06:10:00.000Z", // 08:10 по Берлину
  occurredLocal: "2026-09-17T08:10",
  liters: 50,
  product: "diesel",
  priceId: "price-1",
  ...over,
});

const vehicle = (over: Partial<RuleVehicle> = {}): RuleVehicle => ({
  id: "veh-1",
  status: "active",
  fuelType: "diesel",
  tankLiters: 80,
  adblueTankLiters: 20,
  batteryKwh: null,
  avgFuelConsumption: 10,
  avgKwhConsumption: null,
  avgAdblueConsumption: 1.5,
  ...over,
});

const ctx = (over: Partial<RuleContext> = {}): RuleContext => ({
  period: {
    from: "2026-09-16",
    to: "2026-09-30",
    half: "2026-09-H2",
    fromAt: "2026-09-16T00:00:00+02:00",
    toAt: "2026-10-01T00:00:00+02:00",
  },
  transactions: [tx()],
  vehicles: [vehicle()],
  statusEvents: {},
  handovers: [],
  holidays: new Map(),
  intervals: {},
  tz: "Europe/Berlin",
  ...over,
});

const only = (out: Finding[], rule: Finding["rule"]) => out.filter((f) => f.rule === rule);

describe("halfKeyFor", () => {
  it("половина счёта в ключе — «2026-09-H2», а не дата", () => {
    // Ключ живёт в базе годами: по нему находка узнаёт себя после пересчёта.
    expect(halfKeyFor("2026-09-20")).toBe("2026-09-H2");
    expect(halfKeyFor("2026-09-15")).toBe("2026-09-H1");
    expect(halfKeyFor("2026-09-16")).toBe("2026-09-H2");
  });
});

describe("runRules — общее", () => {
  it("ключи находок одного прогона не повторяются", () => {
    // Пересчёт делает upsert по (организация, dedupe_key): два разных
    // отклонения с одним ключом затрут друг друга, и одно исчезнет молча.
    const out = runRules(
      ctx({
        transactions: [
          tx({ txKey: "k1", liters: 9, occurredLocal: "2026-09-20T04:00", occurredAt: "2026-09-20T02:00:00.000Z", priceId: null }),
          tx({ txKey: "k2", id: "tx-2", liters: 95, occurredLocal: "2026-09-20T04:30", occurredAt: "2026-09-20T02:30:00.000Z", resolution: "no_holder", vehicleId: null }),
        ],
      }),
      S,
    );
    const keys = out.map((f) => f.dedupeKey);
    expect(new Set(keys).size).toBe(keys.length);
    expect(out.length).toBeGreaterThan(0);
  });

  it("заправок нет — находок нет, а не пустые заготовки", () => {
    expect(runRules(ctx({ transactions: [] }), S)).toEqual([]);
  });
});

describe("A1 — две заправки одной карты подряд", () => {
  it("две заправки одной карты внутри 6 часов — находка на ВТОРУЮ", () => {
    const out = only(
      runRules(
        ctx({
          transactions: [
            tx({ txKey: "k1", occurredAt: "2026-09-17T06:00:00.000Z", occurredLocal: "2026-09-17T08:00" }),
            tx({ txKey: "k2", id: "tx-2", occurredAt: "2026-09-17T09:00:00.000Z", occurredLocal: "2026-09-17T11:00" }),
          ],
        }),
        S,
      ),
      "A1",
    );
    expect(out).toHaveLength(1);
    expect(out[0].dedupeKey).toBe("A1:tx:k2");
    expect(out[0].severity).toBe("soft");
    expect(out[0].subjectKind).toBe("transaction");
    expect(out[0].details.hoursSince).toBe(3);
  });

  it("ровно 6 часов — находки нет", () => {
    const out = only(
      runRules(
        ctx({
          transactions: [
            tx({ txKey: "k1", occurredAt: "2026-09-17T06:00:00.000Z" }),
            tx({ txKey: "k2", id: "tx-2", occurredAt: "2026-09-17T12:00:00.000Z" }),
          ],
        }),
        S,
      ),
      "A1",
    );
    expect(out).toEqual([]);
  });

  it("дизель и AdBlue в тот же промежуток — это не «две заправки подряд» (решение 1)", () => {
    // Водитель долил мочевину сразу после солярки — обычный порядок действий
    // на одной колонке, и находка здесь была бы упрёком ни за что.
    const out = only(
      runRules(
        ctx({
          transactions: [
            tx({ txKey: "k1", product: "diesel", occurredAt: "2026-09-17T06:00:00.000Z" }),
            tx({ txKey: "k2", id: "tx-2", product: "adblue", liters: 10, occurredAt: "2026-09-17T06:05:00.000Z" }),
          ],
        }),
        S,
      ),
      "A1",
    );
    expect(out).toEqual([]);
  });

  it("разные карты в тот же промежуток — разные люди, находки нет", () => {
    const out = only(
      runRules(
        ctx({
          transactions: [
            tx({ txKey: "k1", cardNumber: "482682" }),
            tx({ txKey: "k2", id: "tx-2", cardNumber: "482683", occurredAt: "2026-09-17T06:30:00.000Z" }),
          ],
        }),
        S,
      ),
      "A1",
    );
    expect(out).toEqual([]);
  });
});

describe("A1 — пара попёрек границы половины счёта", () => {
  // 23:40 пятнадцатого и 02:10 шестнадцатого — одна карта, один продукт, три часа.
  // Ровно та форма, которой прячут вторую заправку: граница половины счёта делила
  // пару пополам, и ни один прогон не видел обеих строк сразу.
  const before = (over: Partial<RuleTransaction> = {}) =>
    tx({ txKey: "prev", id: "tx-prev", occurredAt: "2026-09-15T21:40:00.000Z", occurredLocal: "2026-09-15T23:40", ...over });
  const after = (over: Partial<RuleTransaction> = {}) =>
    tx({ txKey: "next", id: "tx-next", occurredAt: "2026-09-16T00:10:00.000Z", occurredLocal: "2026-09-16T02:10", ...over });

  it("пара через границу — ОДНА находка, и она в половине ВТОРОЙ заправки", () => {
    // Находка обязана лечь в ту половину, которую показывает экран: половина
    // первой строки уже закрыта, и там её никто не увидит.
    const out = only(
      runRules(ctx({ transactions: [after()], lookbackTransactions: [before()] }), S),
      "A1",
    );
    expect(out).toHaveLength(1);
    expect(out[0].dedupeKey).toBe("A1:tx:next");
    expect(out[0].transactionId).toBe("tx-next");
    expect(out[0].periodFrom).toBe("2026-09-16");
    expect(out[0].periodTo).toBe("2026-09-30");
    expect(out[0].details.hoursSince).toBe(2.5);
    expect(out[0].details.previousAt).toBe("2026-09-15T23:40");
  });

  it("пара целиком в ПРОШЛОЙ половине — второй находки не появляется", () => {
    // Эту пару разобрал прогон своей половины. Вторая находка на ту же строку
    // легла бы в половину, где строки нет вовсе.
    const out = only(
      runRules(
        ctx({
          transactions: [tx()],
          lookbackTransactions: [
            before({ txKey: "p1", id: "tx-p1", occurredAt: "2026-09-15T18:00:00.000Z", occurredLocal: "2026-09-15T20:00" }),
            before({ txKey: "p2", id: "tx-p2", occurredAt: "2026-09-15T20:00:00.000Z", occurredLocal: "2026-09-15T22:00" }),
          ],
        }),
        S,
      ),
      "A1",
    );
    expect(out).toEqual([]);
  });

  it("через границу, но семь часов — порог есть порог", () => {
    const out = only(
      runRules(
        ctx({
          transactions: [after({ occurredAt: "2026-09-16T04:40:00.000Z", occurredLocal: "2026-09-16T06:40" })],
          lookbackTransactions: [before()],
        }),
        S,
      ),
      "A1",
    );
    expect(out).toEqual([]);
  });

  it("через границу, но разные продукты — не «две заправки подряд» (решение 1)", () => {
    const out = only(
      runRules(
        ctx({
          transactions: [after({ product: "adblue", liters: 10 })],
          lookbackTransactions: [before({ product: "diesel" })],
        }),
        S,
      ),
      "A1",
    );
    expect(out).toEqual([]);
  });

  it("строки разбега не видит НИ ОДНО правило, кроме A1", () => {
    // Разбег — это чужая половина. Попади он в общий список, A3, A6 и A10
    // выдали бы находки на строки, которых на экране этой половины нет.
    const leaky = before({ liters: 5, priceId: null, occurredAt: "2026-09-15T01:00:00.000Z", occurredLocal: "2026-09-15T03:00" });
    const out = runRules(ctx({ transactions: [tx()], lookbackTransactions: [leaky] }), S);
    expect(out.filter((f) => f.transactionId === "tx-prev")).toEqual([]);
    expect(out.filter((f) => f.dedupeKey.includes("prev"))).toEqual([]);
    expect(only(out, "A3")).toEqual([]);
    expect(only(out, "A6")).toEqual([]);
    expect(only(out, "A10")).toEqual([]);
  });

  it("разбег не подан — правило работает как прежде", () => {
    expect(only(runRules(ctx({ transactions: [after()] }), S), "A1")).toEqual([]);
  });
});

describe("A2 — залито больше бака", () => {
  it("литров больше бака — hard с литрами и ёмкостью в деталях", () => {
    const out = only(runRules(ctx({ transactions: [tx({ liters: 90 })] }), S), "A2");
    expect(out).toHaveLength(1);
    expect(out[0].severity).toBe("hard");
    expect(out[0].details).toMatchObject({ liters: 90, capacity: 80, product: "diesel" });
  });

  it("ровно бак — находки нет", () => {
    expect(only(runRules(ctx({ transactions: [tx({ liters: 80 })] }), S), "A2")).toEqual([]);
  });

  it("бак не задан — ОДНА info на машину, а не находка на каждую заправку (решение 16)", () => {
    // Первый месяц без заполненных баков иначе даёт сотни одинаковых строк, и
    // настоящие отклонения в них тонут.
    const out = only(
      runRules(
        ctx({
          vehicles: [vehicle({ tankLiters: null })],
          transactions: [tx({ txKey: "k1", liters: 90 }), tx({ txKey: "k2", id: "tx-2", liters: 95 })],
        }),
        S,
      ),
      "A2",
    );
    expect(out).toHaveLength(1);
    expect(out[0].severity).toBe("info");
    expect(out[0].subjectKind).toBe("vehicle_period");
    expect(out[0].dedupeKey).toBe("A2:veh:veh-1:no_tank");
  });

  it("AdBlue сравнивается со своим баком, а не с дизельным (решение 1)", () => {
    const out = only(
      runRules(ctx({ transactions: [tx({ product: "adblue", liters: 25 })] }), S),
      "A2",
    );
    expect(out).toHaveLength(1);
    expect(out[0].details).toMatchObject({ capacity: 20, product: "adblue" });
  });

  it("машина не привязана — правило молчит: не с чем сравнивать", () => {
    const out = only(
      runRules(ctx({ transactions: [tx({ vehicleId: null, resolution: "no_vehicle", liters: 300 })] }), S),
      "A2",
    );
    expect(out).toEqual([]);
  });
});

describe("A3 — слишком мало литров", () => {
  it("меньше порога — soft", () => {
    const out = only(runRules(ctx({ transactions: [tx({ liters: 9 })] }), S), "A3");
    expect(out).toHaveLength(1);
    expect(out[0].severity).toBe("soft");
    expect(out[0].details).toMatchObject({ liters: 9, threshold: 15 });
  });

  it("ровно порог — находки нет", () => {
    expect(only(runRules(ctx({ transactions: [tx({ liters: 15 })] }), S), "A3")).toEqual([]);
  });

  it("порог из настроек, а не из кода", () => {
    const out = only(runRules(ctx({ transactions: [tx({ liters: 9 })] }), { ...S, a3MinLiters: 5 }), "A3");
    expect(out).toEqual([]);
  });
});

describe("A4 — нерабочий день недели", () => {
  it("воскресенье при рабочих пн–сб — soft", () => {
    const out = only(
      runRules(ctx({ transactions: [tx({ occurredLocal: "2026-09-20T10:00", occurredAt: "2026-09-20T08:00:00.000Z" })] }), S),
      "A4",
    );
    expect(out).toHaveLength(1);
    expect(out[0].severity).toBe("soft");
    expect(out[0].details).toMatchObject({ date: "2026-09-20", weekday: 7 });
  });

  it("суббота при рабочих пн–сб — находки нет", () => {
    // 2026-09-19 — суббота; для курьерской фирмы это обычный день.
    const out = only(
      runRules(ctx({ transactions: [tx({ occurredLocal: "2026-09-19T10:00", occurredAt: "2026-09-19T08:00:00.000Z" })] }), S),
      "A4",
    );
    expect(out).toEqual([]);
  });

  it("та же суббота при рабочих пн–пт — находка: список дней настраивается", () => {
    const out = only(
      runRules(
        ctx({ transactions: [tx({ occurredLocal: "2026-09-19T10:00", occurredAt: "2026-09-19T08:00:00.000Z" })] }),
        { ...S, workDays: [1, 2, 3, 4, 5] },
      ),
      "A4",
    );
    expect(out).toHaveLength(1);
  });
});

describe("A5 — праздник федеральной земли", () => {
  const octoberCtx = (over: Partial<RuleContext> = {}) =>
    ctx({
      period: {
        from: "2026-10-01",
        to: "2026-10-15",
        half: "2026-10-H1",
        fromAt: "2026-10-01T00:00:00+02:00",
        toAt: "2026-10-16T00:00:00+02:00",
      },
      transactions: [tx({ occurredLocal: "2026-10-03T10:00", occurredAt: "2026-10-03T08:00:00.000Z" })],
      ...over,
    });

  it("заправка в День единства — soft с названием праздника в деталях", () => {
    const out = only(runRules(octoberCtx({ holidays: new Map([["2026-10-03", "germanUnity"]]) }), S), "A5");
    expect(out).toHaveLength(1);
    expect(out[0].severity).toBe("soft");
    expect(out[0].details).toMatchObject({ date: "2026-10-03", holiday: "germanUnity" });
  });

  it("земля не задана (карта праздников пуста) — правило МОЛЧИТ", () => {
    // Молчание здесь верно, а выдуманная находка — нет: экран аудита отдельно
    // пишет, что праздники не проверяются, и ведёт в настройки (решение 37).
    expect(only(runRules(octoberCtx({ holidays: new Map() }), S), "A5")).toEqual([]);
  });

  it("обычный день при заданной земле — находки нет", () => {
    const out = only(
      runRules(
        octoberCtx({
          holidays: new Map([["2026-10-03", "germanUnity"]]),
          transactions: [tx({ occurredLocal: "2026-10-02T10:00", occurredAt: "2026-10-02T08:00:00.000Z" })],
        }),
        S,
      ),
      "A5",
    );
    expect(out).toEqual([]);
  });
});

describe("A5 — земля локации машины (230: один пересчёт на компанию)", () => {
  // Голова в Бранденбурге без праздника 03.10 в карте, депо машины — с ним: проход один на
  // фирму, а праздник — свойство земли, где стоит машина (прогулка п. 7).
  const unity = new Map([["2026-10-03", "germanUnity"]]);
  const oct = (over: Partial<RuleContext> = {}) =>
    ctx({
      period: {
        from: "2026-10-01", to: "2026-10-15", half: "2026-10-H1",
        fromAt: "2026-10-01T00:00:00+02:00", toAt: "2026-10-16T00:00:00+02:00",
      },
      transactions: [tx({ occurredLocal: "2026-10-03T10:00", occurredAt: "2026-10-03T08:00:00.000Z" })],
      ...over,
    });

  it("праздник есть у земли депо машины, у головы нет — находка есть", () => {
    const out = only(runRules(oct({ holidays: new Map(), vehicleHolidays: { "veh-1": unity } }), S), "A5");
    expect(out).toHaveLength(1);
    expect(out[0].details).toMatchObject({ holiday: "germanUnity" });
  });

  it("земля депо машины не задана — молчит, даже если у головы праздник", () => {
    expect(only(runRules(oct({ holidays: unity, vehicleHolidays: { "veh-1": new Map() } }), S), "A5")).toEqual([]);
  });

  it("заправка без машины — по земле головной", () => {
    const noVehicle = [tx({ vehicleId: null, occurredLocal: "2026-10-03T10:00", occurredAt: "2026-10-03T08:00:00.000Z" })];
    const out = only(runRules(oct({ transactions: noVehicle, holidays: unity, vehicleHolidays: { "veh-1": new Map() } }), S), "A5");
    expect(out).toHaveLength(1);
  });
});

describe("A6 — время вне рабочего окна", () => {
  it("заправка в 04:12 — soft", () => {
    const out = only(
      runRules(ctx({ transactions: [tx({ occurredLocal: "2026-09-17T04:12", occurredAt: "2026-09-17T02:12:00.000Z" })] }), S),
      "A6",
    );
    expect(out).toHaveLength(1);
    expect(out[0].details).toMatchObject({ time: "04:12", from: "05:00", to: "19:00" });
  });

  it("ровно на границах окна — находки нет", () => {
    const at5 = only(runRules(ctx({ transactions: [tx({ occurredLocal: "2026-09-17T05:00" })] }), S), "A6");
    const at19 = only(runRules(ctx({ transactions: [tx({ occurredLocal: "2026-09-17T19:00" })] }), S), "A6");
    expect(at5).toEqual([]);
    expect(at19).toEqual([]);
  });

  it("минутой позже окна — находка", () => {
    const out = only(runRules(ctx({ transactions: [tx({ occurredLocal: "2026-09-17T19:01" })] }), S), "A6");
    expect(out).toHaveLength(1);
  });
});

describe("A7 — машина не на ходу", () => {
  it("заправка в минуту начала ремонта — hard", () => {
    // Момент события входит в его собственный статус: машина уже в ремонте.
    const out = only(
      runRules(
        ctx({
          statusEvents: {
            "veh-1": [{ createdAt: "2026-09-17T06:10:00.000Z", previousStatus: "active", newStatus: "in_maintenance" }],
          },
        }),
        S,
      ),
      "A7",
    );
    expect(out).toHaveLength(1);
    expect(out[0].severity).toBe("hard");
    expect(out[0].details).toMatchObject({ status: "in_maintenance" });
  });

  it("за минуту до начала ремонта — находки нет", () => {
    const out = only(
      runRules(
        ctx({
          statusEvents: {
            "veh-1": [{ createdAt: "2026-09-17T06:11:00.000Z", previousStatus: "active", newStatus: "in_maintenance" }],
          },
        }),
        S,
      ),
      "A7",
    );
    expect(out).toEqual([]);
  });

  it("заправка внутри окна ±2 ч вокруг поданного акта передачи — hard", () => {
    const out = only(
      runRules(ctx({ handovers: [{ vehicleId: "veh-1", submittedAt: "2026-09-17T07:00:00.000Z" }] }), S),
      "A7",
    );
    expect(out).toHaveLength(1);
    expect(out[0].details.reason).toBe("handover");
  });

  it("акт двумя часами и минутой позже — уже вне окна", () => {
    const out = only(
      runRules(ctx({ handovers: [{ vehicleId: "veh-1", submittedAt: "2026-09-17T08:11:00.000Z" }] }), S),
      "A7",
    );
    expect(out).toEqual([]);
  });

  it("истории статусов нет — правило молчит, а не считает машину сломанной", () => {
    expect(only(runRules(ctx(), S), "A7")).toEqual([]);
  });
});

describe("A8 — за день по карте залито больше бака", () => {
  it("три заправки за день сверх бака — одна hard на карту и день", () => {
    const out = only(
      runRules(
        ctx({
          transactions: [
            tx({ txKey: "k1", liters: 30, occurredLocal: "2026-09-17T06:00", occurredAt: "2026-09-17T04:00:00.000Z" }),
            tx({ txKey: "k2", id: "tx-2", liters: 30, occurredLocal: "2026-09-17T12:00", occurredAt: "2026-09-17T10:00:00.000Z" }),
            tx({ txKey: "k3", id: "tx-3", liters: 30, occurredLocal: "2026-09-17T18:00", occurredAt: "2026-09-17T16:00:00.000Z" }),
          ],
        }),
        S,
      ),
      "A8",
    );
    expect(out).toHaveLength(1);
    expect(out[0].dedupeKey).toBe("A8:card:card-1:2026-09-17");
    expect(out[0].severity).toBe("hard");
    expect(out[0].details).toMatchObject({ liters: 90, capacity: 80, count: 3 });
  });

  it("ровно бак за день — находки нет", () => {
    const out = only(
      runRules(
        ctx({
          transactions: [
            tx({ txKey: "k1", liters: 40, occurredLocal: "2026-09-17T06:00" }),
            tx({ txKey: "k2", id: "tx-2", liters: 40, occurredLocal: "2026-09-17T18:00" }),
          ],
        }),
        S,
      ),
      "A8",
    );
    expect(out).toEqual([]);
  });

  it("дизель и AdBlue за день не складываются (решение 1)", () => {
    const out = only(
      runRules(
        ctx({
          transactions: [
            tx({ txKey: "k1", product: "diesel", liters: 60, occurredLocal: "2026-09-17T06:00" }),
            tx({ txKey: "k2", id: "tx-2", product: "adblue", liters: 15, occurredLocal: "2026-09-17T18:00" }),
          ],
        }),
        S,
      ),
      "A8",
    );
    expect(out).toEqual([]);
  });

  it("бак не задан — молчит (об этом говорит info A2, а не hard на карту)", () => {
    const out = only(
      runRules(
        ctx({
          vehicles: [vehicle({ tankLiters: null })],
          transactions: [
            tx({ txKey: "k1", liters: 60, occurredLocal: "2026-09-17T06:00" }),
            tx({ txKey: "k2", id: "tx-2", liters: 60, occurredLocal: "2026-09-17T18:00" }),
          ],
        }),
        S,
      ),
      "A8",
    );
    expect(out).toEqual([]);
  });
});

describe("A9 — заправки без привязки", () => {
  it("непривязанные заправки карты — одна hard на карту и период с их числом", () => {
    const out = only(
      runRules(
        ctx({
          transactions: [
            tx({ txKey: "k1", resolution: "no_holder", vehicleId: null, employeeId: null }),
            tx({ txKey: "k2", id: "tx-2", resolution: "no_vehicle", vehicleId: null }),
          ],
        }),
        S,
      ),
      "A9",
    );
    expect(out).toHaveLength(1);
    expect(out[0].dedupeKey).toBe("A9:card:482682:2026-09-H2");
    expect(out[0].severity).toBe("hard");
    expect(out[0].details.count).toBe(2);
    expect(out[0].subjectKind).toBe("card_period");
  });

  it("привязанные и ручные — находки нет", () => {
    const out = only(
      runRules(
        ctx({
          transactions: [
            tx({ txKey: "k1", resolution: "resolved" }),
            tx({ txKey: "k2", id: "tx-2", resolution: "override" }),
          ],
        }),
        S,
      ),
      "A9",
    );
    expect(out).toEqual([]);
  });

  it("две карты без привязки — две находки, по одной на карту", () => {
    const out = only(
      runRules(
        ctx({
          transactions: [
            tx({ txKey: "k1", cardNumber: "482682", cardId: null, resolution: "no_card", vehicleId: null }),
            tx({ txKey: "k2", id: "tx-2", cardNumber: "482683", cardId: null, resolution: "no_card", vehicleId: null }),
          ],
        }),
        S,
      ),
      "A9",
    );
    expect(out).toHaveLength(2);
    expect(out.map((f) => f.dedupeKey).sort()).toEqual(["A9:card:482682:2026-09-H2", "A9:card:482683:2026-09-H2"]);
  });
});

describe("A10 — нет договорной цены", () => {
  it("цены нет — info на заправку", () => {
    const out = only(runRules(ctx({ transactions: [tx({ priceId: null })] }), S), "A10");
    expect(out).toHaveLength(1);
    expect(out[0].severity).toBe("info");
    expect(out[0].dedupeKey).toBe("A10:tx:hoyer:482682:2026-09-17T08:10:50.00");
  });

  it("цена есть — находки нет", () => {
    expect(only(runRules(ctx(), S), "A10")).toEqual([]);
  });

  it("строку подтвердил счёт — сумму назвал документ, «нет цены» не выпадает (ночной аудит 27.09)", () => {
    expect(only(runRules(ctx({ transactions: [tx({ priceId: null, docPriced: true })] }), S), "A10")).toEqual([]);
  });

  it("цены нет у двух строк — две находки, по строке на каждую", () => {
    const out = only(
      runRules(
        ctx({ transactions: [tx({ txKey: "k1", priceId: null }), tx({ txKey: "k2", id: "tx-2", priceId: null })] }),
        S,
      ),
      "A10",
    );
    expect(out).toHaveLength(2);
  });
});

describe("P — мусор в данных одометра", () => {
  // Интервалы строим настоящей buildIntervals: правило обязано работать на том,
  // что ему реально приносит вызывающий, а не на удобной выдумке.
  const intervalsFor = (points: { recordedAt: string; odometer: number }[], rows: { occurredAt: string; liters: number; product: "diesel" | "adblue" }[]) =>
    buildIntervals(points.map((p) => ({ ...p, source: "monthly_round" })), rows);

  it("1200 л/100 км на длинном интервале — hard", () => {
    const intervals = intervalsFor(
      [
        { recordedAt: "2026-09-16T00:00:00+02:00", odometer: 100_000 },
        { recordedAt: "2026-09-26T00:00:00+02:00", odometer: 100_300 },
      ],
      [{ occurredAt: "2026-09-20T10:00:00+02:00", liters: 3600, product: "diesel" }],
    );
    const out = only(runRules(ctx({ intervals: { "veh-1": intervals } }), S), "P");
    expect(out).toHaveLength(1);
    expect(out[0].severity).toBe("hard");
    expect(out[0].dedupeKey).toBe("P:veh:veh-1:2026-09-H2");
    expect(out[0].details).toMatchObject({ reason: "corridor", km: 300 });
  });

  it("короткий интервал (день, 5 км) — молчит, даже если расход абсурден (решение 33)", () => {
    // Телематика пишет десятки точек в месяц; на таком интервале коридор 5–35
    // даёт hard каждый день, и шум хоронит настоящие находки.
    const intervals = intervalsFor(
      [
        { recordedAt: "2026-09-20T08:00:00+02:00", odometer: 100_000 },
        { recordedAt: "2026-09-21T08:00:00+02:00", odometer: 100_005 },
      ],
      [{ occurredAt: "2026-09-20T18:00:00+02:00", liters: 60, product: "diesel" }],
    );
    expect(only(runRules(ctx({ intervals: { "veh-1": intervals } }), S), "P")).toEqual([]);
  });

  it("длинный интервал, но меньше p_min_km — молчит", () => {
    const intervals = intervalsFor(
      [
        { recordedAt: "2026-09-16T00:00:00+02:00", odometer: 100_000 },
        { recordedAt: "2026-09-26T00:00:00+02:00", odometer: 100_150 },
      ],
      [{ occurredAt: "2026-09-20T10:00:00+02:00", liters: 600, product: "diesel" }],
    );
    expect(only(runRules(ctx({ intervals: { "veh-1": intervals } }), S), "P")).toEqual([]);
  });

  it("показание не растёт на длинном интервале — hard (решение 30)", () => {
    // Порог километров сюда не применяем: у такого интервала км по определению
    // не больше нуля, и правило, которое его ждёт, не сработает никогда — а
    // чинят такую ошибку как раз вводом нового показания.
    const intervals = intervalsFor(
      [
        { recordedAt: "2026-09-16T00:00:00+02:00", odometer: 100_000 },
        { recordedAt: "2026-09-26T00:00:00+02:00", odometer: 99_000 },
      ],
      [],
    );
    const out = only(runRules(ctx({ intervals: { "veh-1": intervals } }), S), "P");
    expect(out).toHaveLength(1);
    expect(out[0].details).toMatchObject({ reason: "not_growing", km: -1000 });
  });

  it("расход внутри коридора — находки нет", () => {
    const intervals = intervalsFor(
      [
        { recordedAt: "2026-09-16T00:00:00+02:00", odometer: 100_000 },
        { recordedAt: "2026-09-26T00:00:00+02:00", odometer: 103_000 },
      ],
      [{ occurredAt: "2026-09-20T10:00:00+02:00", liters: 300, product: "diesel" }],
    );
    expect(only(runRules(ctx({ intervals: { "veh-1": intervals } }), S), "P")).toEqual([]);
  });

  it("AdBlue вне коридора 5–35 — не находка: коридор задан для дизеля и бензина", () => {
    // Мочевины уходит около 1,5 л/100 км — по дизельному коридору это «мусор»
    // на каждой машине парка.
    const intervals = intervalsFor(
      [
        { recordedAt: "2026-09-16T00:00:00+02:00", odometer: 100_000 },
        { recordedAt: "2026-09-26T00:00:00+02:00", odometer: 103_000 },
      ],
      [{ occurredAt: "2026-09-20T10:00:00+02:00", liters: 45, product: "adblue" }],
    );
    expect(only(runRules(ctx({ intervals: { "veh-1": intervals } }), S), "P")).toEqual([]);
  });

  it("точек одометра нет — правило молчит", () => {
    expect(only(runRules(ctx({ intervals: {} }), S), "P")).toEqual([]);
  });
});

describe("N — перерасход против нормы машины", () => {
  const withLiters = (liters: number, product: "diesel" | "electric" = "diesel") =>
    buildIntervals(
      [
        { recordedAt: "2026-09-16T00:00:00+02:00", odometer: 100_000, source: "monthly_round" },
        { recordedAt: "2026-09-30T00:00:00+02:00", odometer: 101_000, source: "monthly_round" },
      ],
      [{ occurredAt: "2026-09-20T10:00:00+02:00", liters, product }],
    );

  it("150 л на 1000 км при норме 10 — soft с нормой и фактом в деталях", () => {
    const out = only(runRules(ctx({ intervals: { "veh-1": withLiters(150) } }), S), "N");
    expect(out).toHaveLength(1);
    expect(out[0].severity).toBe("soft");
    expect(out[0].dedupeKey).toBe("N:veh:veh-1:2026-09-H2");
    expect(out[0].details).toMatchObject({ product: "diesel", norm: 10, tolerancePercent: 15 });
    expect(Number(out[0].details.consumption)).toBeCloseTo(15, 6);
  });

  it("ровно на границе допуска (115 л при теории 100 и 15 %) — находки нет", () => {
    expect(only(runRules(ctx({ intervals: { "veh-1": withLiters(115) } }), S), "N")).toEqual([]);
  });

  it("на цент выше границы — находка есть", () => {
    const out = only(runRules(ctx({ intervals: { "veh-1": withLiters(115.01) } }), S), "N");
    expect(out).toHaveLength(1);
  });

  it("норма не задана — находки нет (решение 23)", () => {
    // Пустая норма — это незаполненная настройка автопарка, а не упрёк
    // водителю; она видна в блоке «почему расхода ещё нет» (решение 34).
    const out = only(
      runRules(ctx({ vehicles: [vehicle({ avgFuelConsumption: null })], intervals: { "veh-1": withLiters(300) } }), S),
      "N",
    );
    expect(out).toEqual([]);
  });

  it("у электро норма берётся своя, в кВт·ч (решение 28)", () => {
    const out = only(
      runRules(
        ctx({
          vehicles: [vehicle({ fuelType: "electric", avgFuelConsumption: 10, avgKwhConsumption: 25, batteryKwh: 70 })],
          intervals: { "veh-1": withLiters(400, "electric") },
        }),
        S,
      ),
      "N",
    );
    expect(out).toHaveLength(1);
    expect(out[0].details).toMatchObject({ product: "electric", norm: 25 });
  });

  it("интервалов нет — расход не посчитан, находки нет", () => {
    expect(only(runRules(ctx({ intervals: {} }), S), "N")).toEqual([]);
  });
});

describe("A11 — расход выше своей группы", () => {
  /** 1000 км ровно по границам половины: расход машины = литры / 10. */
  const perKm = (liters: number, product: "diesel" | "electric" = "diesel") =>
    buildIntervals(
      [
        { recordedAt: "2026-09-16T00:00:00+02:00", odometer: 100_000, source: "monthly_round" },
        { recordedAt: "2026-10-01T00:00:00+02:00", odometer: 101_000, source: "monthly_round" },
      ],
      [{ occurredAt: "2026-09-20T10:00:00+02:00", liters, product }],
    );

  const grouped = (id: string, over: Partial<RuleVehicle> = {}): RuleVehicle =>
    vehicle({ id, make: "Mercedes", model: "Sprinter", vehicleType: "van", locationId: "org-1", routeType: "via_depot", ...over });

  /** Парк с заданными расходами (л/100 км) — по машине на значение. */
  const fleet = (consumptions: number[], over: (i: number) => Partial<RuleVehicle> = () => ({})) => {
    const vehicles = consumptions.map((_, i) => grouped(`veh-${i + 1}`, over(i)));
    const intervals: Record<string, ReturnType<typeof buildIntervals>> = {};
    consumptions.forEach((c, i) => {
      intervals[vehicles[i].id] = perKm(c * 10, vehicles[i].fuelType === "electric" ? "electric" : "diesel");
    });
    return { vehicles, intervals, transactions: [] };
  };

  it("выброс группы — soft на машину с границей и медианой в деталях", () => {
    const out = only(runRules(ctx(fleet([10, 10, 10, 11, 11, 25])), S), "A11");
    expect(out).toHaveLength(1);
    expect(out[0].vehicleId).toBe("veh-6");
    expect(out[0].severity).toBe("soft");
    expect(out[0].dedupeKey).toBe("A11:veh:veh-6:2026-09-H2");
    // Q1 = 10, Q3 = 11, IQR = 1 → граница 12,5; медиана шести значений — 10,5.
    expect(out[0].details).toMatchObject({ reason: "group", product: "diesel", bound: 12.5, median: 10.5, count: 6 });
  });

  it("группа ровно из group_min_size сравнивается сама с собой, а не с прошлым годом", () => {
    // Шесть — наименьшая группа, где граница вообще достижима: на 4–5 машинах Q3
    // встаёт ровно на самой прожорливой, и перешагнуть себя она не может. Поэтому
    // порог и поднят до шести — иначе настройка обещала бы сравнение, которого нет.
    // Здесь группа набралась, выброс виден, и прошлый год НЕ подключается.
    const out = only(
      runRules(
        ctx({
          ...fleet([10, 10, 10, 10, 11, 25]),
          lastYearConsumption: { "veh-6": { diesel: 10 } },
        }),
        S,
      ),
      "A11",
    );
    expect(S.groupMinSize).toBe(6);
    expect(out).toHaveLength(1);
    expect(out[0].vehicleId).toBe("veh-6");
    expect(out[0].details).toMatchObject({ reason: "group" });
  });

  it("группа меньше порога — сравниваем с тем же периодом прошлого года × 1,2 (решение 53)", () => {
    const out = only(
      runRules(ctx({ ...fleet([10, 10, 13]), lastYearConsumption: { "veh-3": { diesel: 10 } } }), S),
      "A11",
    );
    expect(out).toHaveLength(1);
    expect(out[0].vehicleId).toBe("veh-3");
    expect(out[0].details).toMatchObject({ reason: "lastYear", lastYear: 10, limit: 12, minSize: 6, groupSize: 3 });
  });

  it("прошлого года ровно по границе (12 при 10 × 1,2) — находки нет", () => {
    const out = only(
      runRules(ctx({ ...fleet([10, 10, 12]), lastYearConsumption: { "veh-3": { diesel: 10 } } }), S),
      "A11",
    );
    expect(out).toEqual([]);
  });

  it("прошлого года нет — правило молчит, а не сравнивает с чем попало", () => {
    expect(only(runRules(ctx(fleet([10, 10, 13])), S), "A11")).toEqual([]);
  });

  it("машина с мусором в одометре (P) в сравнение не идёт (§ 5.5)", () => {
    // 40 л/100 км — вне коридора правдоподобия: это дефект данных, а не
    // перерасход. Такая машина и границу группе сдвинула бы, и сама попала бы
    // в находки по своей же опечатке.
    const out = runRules(ctx(fleet([10, 10, 10, 11, 11, 40])), S);
    expect(only(out, "P").map((f) => f.vehicleId)).toEqual(["veh-6"]);
    expect(only(out, "A11")).toEqual([]);
  });

  it("электро и дизель не попадают в одну группу (решение 1)", () => {
    // В одной группе 40 кВт·ч/100 км против пяти дизелей по 10 дали бы находку
    // на ровном месте: это разные продукты и разные единицы.
    const out = only(
      runRules(ctx(fleet([10, 10, 10, 10, 10, 40], (i) => (i === 5 ? { fuelType: "electric", batteryKwh: 70 } : {}))), S),
      "A11",
    );
    expect(out).toEqual([]);
  });

  it("марка не заполнена — группы нет, правило молчит", () => {
    const out = only(runRules(ctx(fleet([10, 10, 10, 11, 11, 25], () => ({ make: "" }))), S), "A11");
    expect(out).toEqual([]);
  });

  it("признаки группы вообще не поданы — правило молчит, а не сравнивает весь парк", () => {
    const base = fleet([10, 10, 10, 11, 11, 25]);
    const bare = base.vehicles.map((v) => vehicle({ id: v.id, make: undefined, model: undefined, vehicleType: undefined, locationId: undefined, routeType: undefined }));
    expect(only(runRules(ctx({ ...base, vehicles: bare }), S), "A11")).toEqual([]);
  });
});

describe("K — километров больше, чем по плану", () => {
  /** Десять рабочих дней второй половины сентября 2026. */
  const PLAN = [
    "2026-09-16", "2026-09-17", "2026-09-18", "2026-09-21", "2026-09-22",
    "2026-09-23", "2026-09-24", "2026-09-25", "2026-09-28", "2026-09-29",
  ];

  const plan = (
    list: string[],
    over: { employeeId?: string | null; tourKmNorm?: number | null; extraKm?: number | null } = {},
  ) => list.map((day) => ({ day, employeeId: "emp-1", tourKmNorm: 120, extraKm: 10, ...over }));

  /** Одометр ровно по границам половины — обе закрыты точками (решение 52). */
  const odo = (km: number, from = "2026-09-16T00:00:00+02:00", to = "2026-10-01T00:00:00+02:00") =>
    buildIntervals(
      [
        { recordedAt: from, odometer: 100_000, source: "monthly_round" },
        { recordedAt: to, odometer: 100_000 + km, source: "monthly_round" },
      ],
      [{ occurredAt: "2026-09-20T10:00:00+02:00", liters: 100, product: "diesel" }],
    );

  // Ожидание: 10 дней × (норма 120 + вне тура 10) = 1300 км; допуск 15 % → 1495.
  const withPlan = (km: number, days = plan(PLAN)) =>
    ctx({ driverDays: { "veh-1": days }, intervals: { "veh-1": odo(km) } });

  it("факт выше ожидания с допуском — soft на машину, раскладка по водителям в деталях", () => {
    const out = only(runRules(withPlan(1600), S), "K");
    expect(out).toHaveLength(1);
    expect(out[0].severity).toBe("soft");
    expect(out[0].subjectKind).toBe("vehicle_period");
    expect(out[0].vehicleId).toBe("veh-1");
    expect(out[0].dedupeKey).toBe("K:veh:veh-1:2026-09-H2");
    expect(out[0].details).toMatchObject({
      km: 1600, expectedKm: 1300, percent: 23, days: 10, skipped: 0, holidays: 0, drivers: 1,
      byDriver: "emp-1:10:1300", tolerancePercent: 15, limit: 1495,
    });
  });

  it("раскладка называет каждого водителя и складывается в ожидание", () => {
    const days = [...plan(PLAN.slice(0, 6)), ...plan(PLAN.slice(6), { employeeId: "emp-2", extraKm: 30 })];
    const out = only(runRules(withPlan(1700, days), S), "K");
    expect(out).toHaveLength(1);
    // 6 × 130 + 4 × 150 = 1380; проверяем, что раскладка складывается в него же.
    expect(out[0].details).toMatchObject({ expectedKm: 1380, drivers: 2, byDriver: "emp-1:6:780;emp-2:4:600" });
  });

  it("ровно на границе допуска — находки нет", () => {
    expect(only(runRules(withPlan(1495), S), "K")).toEqual([]);
  });

  it("на километр выше границы — находка есть", () => {
    expect(only(runRules(withPlan(1496), S), "K")).toHaveLength(1);
  });

  it("оценочный факт км находки не даёт (решение 52)", () => {
    // Точки внутри периода: обе границы половины не закрыты, и километры
    // посчитаны пропорцией. Обвинять по числу «из воздуха» нельзя — машина
    // попадает в блок «почему сравнивать не с чем».
    const out = only(
      runRules(
        ctx({
          driverDays: { "veh-1": plan(PLAN) },
          intervals: { "veh-1": odo(3000, "2026-09-18T00:00:00+02:00", "2026-09-28T00:00:00+02:00") },
        }),
        S,
      ),
      "K",
    );
    expect(out).toEqual([]);
  });

  it("праздник внутри периода уменьшает ожидание — и перепробег становится виден", () => {
    // 25 декабря 2026 — пятница, первый день Рождества: развозки нет. Без
    // вычета ожидание выросло бы на целый круг и СПРЯТАЛО бы перепробег —
    // правило K смотрит вверх, завышенное ожидание его выключает.
    const december = [
      "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-21", "2026-12-22", "2026-12-23",
      "2026-12-24", "2026-12-25", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31",
    ];
    const winter = (holidays: Map<string, string>) =>
      ctx({
        period: {
          from: "2026-12-16", to: "2026-12-31", half: "2026-12-H2",
          fromAt: "2026-12-16T00:00:00+01:00", toAt: "2027-01-01T00:00:00+01:00",
        },
        transactions: [],
        holidays,
        driverDays: { "veh-1": plan(december) },
        intervals: {
          "veh-1": buildIntervals(
            [
              { recordedAt: "2026-12-16T00:00:00+01:00", odometer: 100_000, source: "monthly_round" },
              { recordedAt: "2027-01-01T00:00:00+01:00", odometer: 101_700, source: "monthly_round" },
            ],
            [{ occurredAt: "2026-12-20T10:00:00+01:00", liters: 170, product: "diesel" }],
          ),
        },
      });

    // 12 дней × 130 = 1560, допуск → 1794: 1700 км «в норме».
    expect(only(runRules(winter(new Map()), S), "K")).toEqual([]);
    // 11 дней × 130 = 1430, допуск → 1644,5: те же 1700 км уже перепробег.
    const out = only(runRules(winter(new Map([["2026-12-25", "christmas1"]])), S), "K");
    expect(out).toHaveLength(1);
    expect(out[0].details).toMatchObject({ expectedKm: 1430, days: 11, holidays: 1, skipped: 0 });
  });

  it("праздник вычитается по земле ЛОКАЦИИ машины, а не головы (230)", () => {
    // Тот же декабрь: у головы праздников нет, у депо машины — Рождество. Ожидание обязано
    // уменьшиться так же, как если бы праздник был в общей карте.
    const december = [
      "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-21", "2026-12-22", "2026-12-23",
      "2026-12-24", "2026-12-25", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31",
    ];
    const out = only(
      runRules(
        ctx({
          period: {
            from: "2026-12-16", to: "2026-12-31", half: "2026-12-H2",
            fromAt: "2026-12-16T00:00:00+01:00", toAt: "2027-01-01T00:00:00+01:00",
          },
          transactions: [],
          holidays: new Map(),
          vehicleHolidays: { "veh-1": new Map([["2026-12-25", "christmas1"]]) },
          driverDays: { "veh-1": plan(december) },
          intervals: {
            "veh-1": buildIntervals(
              [
                { recordedAt: "2026-12-16T00:00:00+01:00", odometer: 100_000, source: "monthly_round" },
                { recordedAt: "2027-01-01T00:00:00+01:00", odometer: 101_700, source: "monthly_round" },
              ],
              [{ occurredAt: "2026-12-20T10:00:00+01:00", liters: 170, product: "diesel" }],
            ),
          },
        }),
        S,
      ),
      "K",
    );
    expect(out).toHaveLength(1);
    expect(out[0].details).toMatchObject({ expectedKm: 1430, holidays: 1 });
  });

  it("день без нормы тура в ожидание не идёт и назван в деталях", () => {
    const days = [...plan(PLAN.slice(0, 9)), ...plan(PLAN.slice(9), { tourKmNorm: null })];
    const out = only(runRules(withPlan(1400, days), S), "K");
    expect(out).toHaveLength(1);
    expect(out[0].details).toMatchObject({ expectedKm: 1170, days: 9, skipped: 1 });
  });

  it("дней без нормы больше, чем с нормой, — правило молчит", () => {
    const days = [...plan(PLAN.slice(0, 3)), ...plan(PLAN.slice(3), { tourKmNorm: null })];
    expect(only(runRules(withPlan(5000, days), S), "K")).toEqual([]);
  });

  it("дни соседней половины счёта в расчёт не попадают", () => {
    // Контекст живёт дольше одного периода: подать окно шире границ законно,
    // и правило обязано отрезать чужие дни само.
    const days = [...plan(["2026-09-01", "2026-09-02", "2026-09-03"]), ...plan(PLAN)];
    const out = only(runRules(withPlan(1600, days), S), "K");
    expect(out).toHaveLength(1);
    expect(out[0].details).toMatchObject({ expectedKm: 1300, days: 10 });
  });

  it("плана нет — правило молчит: «не знаем плана» это не «перепробега не было»", () => {
    expect(only(runRules(ctx({ intervals: { "veh-1": odo(5000) } }), S), "K")).toEqual([]);
  });

  it("мусор в одометре — K молчит: сначала чинят показание", () => {
    const out = runRules(
      ctx({
        driverDays: { "veh-1": plan(PLAN) },
        intervals: {
          "veh-1": buildIntervals(
            [
              { recordedAt: "2026-09-16T00:00:00+02:00", odometer: 100_000, source: "monthly_round" },
              { recordedAt: "2026-10-01T00:00:00+02:00", odometer: 101_600, source: "monthly_round" },
            ],
            [{ occurredAt: "2026-09-20T10:00:00+02:00", liters: 700, product: "diesel" }],
          ),
        },
      }),
      S,
    );
    expect(only(out, "P")).toHaveLength(1);
    expect(only(out, "K")).toEqual([]);
  });
});
