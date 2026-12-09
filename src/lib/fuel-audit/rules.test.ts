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

  it("AdBlue больше своего бака — находки нет: AdBlue вне аудита (12.11)", () => {
    // До 12.11 мочевина сравнивалась со своим баком (решение 1); с решения владельца
    // аудит по AdBlue не проверяет ничего.
    const out = only(
      runRules(ctx({ transactions: [tx({ product: "adblue", liters: 25 })] }), S),
      "A2",
    );
    expect(out).toEqual([]);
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

  // Решение №529: заправку у акта объясняет сторона акта. Заправка в 06:10 UTC.
  it("сдающий заправился до акта возврата — находки нет", () => {
    const out = only(
      runRules(ctx({ handovers: [{ vehicleId: "veh-1", submittedAt: "2026-09-17T07:00:00.000Z", fromEmployeeId: "emp-1", toEmployeeId: null }] }), S),
      "A7",
    );
    expect(out).toEqual([]);
  });

  it("принимающий заправился после акта выдачи — находки нет", () => {
    const out = only(
      runRules(ctx({ handovers: [{ vehicleId: "veh-1", submittedAt: "2026-09-17T05:30:00.000Z", fromEmployeeId: null, toEmployeeId: "emp-1" }] }), S),
      "A7",
    );
    expect(out).toEqual([]);
  });

  it("принимающий заправился ДО акта выдачи — hard", () => {
    const out = only(
      runRules(ctx({ handovers: [{ vehicleId: "veh-1", submittedAt: "2026-09-17T07:00:00.000Z", fromEmployeeId: null, toEmployeeId: "emp-1" }] }), S),
      "A7",
    );
    expect(out).toHaveLength(1);
  });

  it("сдающий заправился ПОСЛЕ акта возврата — hard", () => {
    const out = only(
      runRules(ctx({ handovers: [{ vehicleId: "veh-1", submittedAt: "2026-09-17T05:30:00.000Z", fromEmployeeId: "emp-1", toEmployeeId: null }] }), S),
      "A7",
    );
    expect(out).toHaveLength(1);
  });

  it("карта чужого человека у акта — hard", () => {
    const out = only(
      runRules(ctx({ handovers: [{ vehicleId: "veh-1", submittedAt: "2026-09-17T07:00:00.000Z", fromEmployeeId: "emp-2", toEmployeeId: "emp-3" }] }), S),
      "A7",
    );
    expect(out).toHaveLength(1);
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

  // Решения владельца 08.12. Заправка — 2026-09-17T06:10Z, держатель карты emp-1.
  const repair = { createdAt: "2026-09-15T09:00:00.000Z", previousStatus: "active", newStatus: "in_maintenance" };

  it("событие только ПОСЛЕ заправки — статус не выводим из его «было» (KW BL 306)", () => {
    const out = only(
      runRules(
        ctx({ statusEvents: { "veh-1": [{ createdAt: "2026-09-20T09:00:00.000Z", previousStatus: "in_maintenance", newStatus: "active" }] } }),
        S,
      ),
      "A7",
    );
    expect(out).toEqual([]);
  });

  it("ремонт с прошлых дней — hard и момент начала в находке", () => {
    const out = only(runRules(ctx({ statusEvents: { "veh-1": [repair] } }), S), "A7");
    expect(out).toHaveLength(1);
    expect(out[0].details).toMatchObject({ reason: "status", since: repair.createdAt });
  });

  it("акт выдачи после начала ремонта возвращает машину на ход, ремонт не закрыт (KW BL 83)", () => {
    const out = only(
      runRules(
        ctx({
          statusEvents: { "veh-1": [repair] },
          handovers: [{ vehicleId: "veh-1", submittedAt: "2026-09-16T08:00:00.000Z", fromEmployeeId: null, toEmployeeId: "emp-2" }],
        }),
        S,
      ),
      "A7",
    );
    expect(out).toEqual([]);
  });

  it("акт ВОЗВРАТА после начала ремонта машину на ход не возвращает", () => {
    const out = only(
      runRules(
        ctx({
          statusEvents: { "veh-1": [repair] },
          handovers: [{ vehicleId: "veh-1", submittedAt: "2026-09-16T08:00:00.000Z", fromEmployeeId: "emp-2", toEmployeeId: null }],
        }),
        S,
      ),
      "A7",
    );
    expect(out).toHaveLength(1);
  });

  it("акт выдачи ДО начала ремонта ремонт не отменяет", () => {
    const out = only(
      runRules(
        ctx({
          statusEvents: { "veh-1": [repair] },
          handovers: [{ vehicleId: "veh-1", submittedAt: "2026-09-14T08:00:00.000Z", fromEmployeeId: null, toEmployeeId: "emp-2" }],
        }),
        S,
      ),
      "A7",
    );
    expect(out).toHaveLength(1);
  });

  it("пара «сдал — выдал»: прежний сдал, новый принял и заправился — находки нет (№566)", () => {
    const out = only(
      runRules(
        ctx({
          handovers: [
            { vehicleId: "veh-1", submittedAt: "2026-09-17T05:00:00.000Z", fromEmployeeId: "emp-2", toEmployeeId: null },
            { vehicleId: "veh-1", submittedAt: "2026-09-17T05:05:00.000Z", fromEmployeeId: null, toEmployeeId: "emp-1" },
          ],
        }),
        S,
      ),
      "A7",
    );
    expect(out).toEqual([]);
  });

  it("пара «сдал — выдал»: сдающий заправился перед возвратом — находки нет (№566)", () => {
    const out = only(
      runRules(
        ctx({
          handovers: [
            { vehicleId: "veh-1", submittedAt: "2026-09-17T07:00:00.000Z", fromEmployeeId: "emp-1", toEmployeeId: null },
            { vehicleId: "veh-1", submittedAt: "2026-09-17T07:05:00.000Z", fromEmployeeId: null, toEmployeeId: "emp-3" },
          ],
        }),
        S,
      ),
      "A7",
    );
    expect(out).toEqual([]);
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

  describe("«не растёт» — только сутки у водителя и на ходу (решение №501)", () => {
    // 16.09 → 30.09: 14 суток, 0 км.
    const still = () =>
      intervalsFor(
        [
          { recordedAt: "2026-09-16T08:00:00+02:00", odometer: 100_000 },
          { recordedAt: "2026-09-30T08:00:00+02:00", odometer: 100_000 },
        ],
        [],
      );
    const span = (assignedAt: string, releasedAt: string | null, startKnown = true) => ({
      employeeId: "emp-1",
      assignedAt,
      releasedAt,
      startKnown,
    });
    const run = (over: Partial<RuleContext>) => only(runRules(ctx({ intervals: { "veh-1": still() }, ...over }), S), "P");

    it("KW BL 74: вернули на площадку, ремонт, выдали в конце — находки нет", () => {
      const out = run({
        assignmentSpans: { "veh-1": [span("2026-08-01T08:00:00+02:00", "2026-09-16T08:00:00+02:00"), span("2026-09-29T08:00:00+02:00", null)] },
        statusEvents: {
          "veh-1": [
            { createdAt: "2026-09-16T09:00:00+02:00", previousStatus: "active", newStatus: "in_maintenance" },
            { createdAt: "2026-09-27T09:00:00+02:00", previousStatus: "in_maintenance", newStatus: "active" },
          ],
        },
      });
      expect(out).toEqual([]);
    });

    it("водитель есть, но машина почти всё время в ремонте — находки нет", () => {
      const out = run({
        assignmentSpans: { "veh-1": [span("2026-08-01T08:00:00+02:00", null)] },
        statusEvents: {
          "veh-1": [
            { createdAt: "2026-09-18T08:00:00+02:00", previousStatus: "active", newStatus: "in_maintenance" },
            { createdAt: "2026-09-29T08:00:00+02:00", previousStatus: "in_maintenance", newStatus: "active" },
          ],
        },
      });
      expect(out).toEqual([]);
    });

    it("водитель держал машину 7+ суток на ходу, а пробег не вырос — находка", () => {
      const out = run({ assignmentSpans: { "veh-1": [span("2026-09-20T08:00:00+02:00", null)] } });
      expect(out).toHaveLength(1);
      expect(out[0].details).toMatchObject({ reason: "not_growing", km: 0 });
    });

    it("закрепление «с начала времён» считается водителем — находка", () => {
      const out = run({ assignmentSpans: { "veh-1": [span("2026-09-28T08:00:00+02:00", null, false)] } });
      expect(out).toHaveLength(1);
    });

    it("журнала закреплений нет — весь отрезок, как прежде", () => {
      expect(run({})).toHaveLength(1);
    });
  });

  it("05.11, KW BL 40: повтор пробега в акте — «не растёт» остаётся, а отрезок после повтора коридор не ломает", () => {
    // 01.09 → 10.09 повтор (0 км, 120 л), затем настоящий пробег 25.09: 2 800 км на всё время.
    // Без склейки отрезок 10.09 → 25.09 нёс 2 800 км при 90 л — «расход ниже коридора».
    const intervals = intervalsFor(
      [
        { recordedAt: "2026-09-01T00:00:00+02:00", odometer: 100_000 },
        { recordedAt: "2026-09-10T00:00:00+02:00", odometer: 100_000 },
        { recordedAt: "2026-09-25T00:00:00+02:00", odometer: 102_800 },
      ],
      [
        { occurredAt: "2026-09-05T10:00:00+02:00", liters: 120, product: "diesel" },
        { occurredAt: "2026-09-20T10:00:00+02:00", liters: 90, product: "diesel" },
      ],
    );
    const out = only(runRules(ctx({ intervals: { "veh-1": intervals } }), S), "P");
    // Склеенный отрезок 01.09 → 25.09: 210 л на 2 800 км = 7,5 л/100 км — в коридоре; находки по
    // коридору нет. «Не растёт» живёт в той половине, где закончился отрезок повтора (до 16.09).
    expect(out.filter((f) => f.details.reason === "corridor")).toEqual([]);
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
    vehicle({ id, make: "Mercedes", model: "Sprinter", vehicleType: "van", locationId: "org-1", ...over });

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

  it("с месяцем находки (№634) — считает за весь месяц, ключ и период месячные", () => {
    const month = {
      half: "2026-09", from: "2026-09-01", to: "2026-09-30",
      fromAt: "2026-09-01T00:00:00+02:00", toAt: "2026-10-01T00:00:00+02:00",
    };
    const out = only(runRules(ctx({ ...fleet([10, 10, 10, 11, 11, 25]), monthPeriod: month }), S), "A11");
    expect(out).toHaveLength(1);
    expect(out[0].dedupeKey).toBe("A11:veh:veh-6:2026-09");
    expect(out[0]).toMatchObject({ periodFrom: "2026-09-01", periodTo: "2026-09-30" });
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
    const bare = base.vehicles.map((v) => vehicle({ id: v.id, make: undefined, model: undefined, vehicleType: undefined, locationId: undefined }));
    expect(only(runRules(ctx({ ...base, vehicles: bare }), S), "A11")).toEqual([]);
  });
});

// K (километров больше, чем по плану) с 12.10 считается за календарный месяц отдельно от
// половин счёта: расчёт и его тесты — `month-km.ts` / `month-km.test.ts`.
describe("K — движок половин его больше не выдаёт", () => {
  it("runRules не возвращает K ни при каких интервалах", () => {
    expect(only(runRules(ctx({}), S), "K")).toEqual([]);
  });
});

// AdBlue вне аудита (решение владельца 12.11.2026, спек 2026-11-12-audit-ignore-adblue).
// Поводом стал прод: «расход выше группы ≈ 46,3 л/100 км, медиана 3,1 у 17 машин» — это
// AdBlue, который фирма заливает двумя общими картами на все машины. Главное обещание —
// дизельные и бензиновые находки не меняются НИ В ЧЁМ: ни ключ, ни детали, ни порядок.
// Поэтому сравниваем весь выход движка на смешанных данных с выходом на тех же данных без
// строк AdBlue — байт в байт.
describe("AdBlue вне аудита (12.11)", () => {
  const at = (local: string) => {
    // Сентябрь — летнее время, Берлин = UTC+2.
    const d = new Date(`${local}:00+02:00`);
    return d.toISOString();
  };
  const fill = (key: string, local: string, over: Partial<RuleTransaction> = {}): RuleTransaction =>
    tx({ txKey: key, id: key, occurredLocal: local, occurredAt: at(local), ...over });

  const grouped = (id: string, over: Partial<RuleVehicle> = {}): RuleVehicle =>
    vehicle({ id, make: "Mercedes", model: "Sprinter", vehicleType: "van", locationId: "org-1", ...over });

  const vehicles: RuleVehicle[] = [
    ...["veh-1", "veh-2", "veh-3", "veh-4", "veh-5", "veh-6"].map((id) => grouped(id)),
    // Бака нет ни для дизеля, ни для AdBlue: info «бак не задан» перечисляет продукты.
    vehicle({ id: "veh-7", tankLiters: null, adblueTankLiters: null }),
    // Дизельный бак есть, бака AdBlue нет: раньше info «бак не задан (AdBlue)».
    vehicle({ id: "veh-8", adblueTankLiters: null }),
  ];

  const diesel: RuleTransaction[] = [
    fill("d1", "2026-09-17T08:00", { cardNumber: "100", liters: 50 }),
    // Через два часа той же картой — A1; за день 90 л при баке 80 — A8.
    fill("d2", "2026-09-17T10:00", { cardNumber: "100", liters: 40 }),
    // Воскресенье и больше бака — A4 и A2.
    fill("d3", "2026-09-20T12:00", { cardNumber: "100", liters: 95 }),
    // Ночью и мало — A6 и A3.
    fill("d4", "2026-09-22T03:00", { cardNumber: "100", liters: 5 }),
    // Праздник и без цены — A5 и A10.
    fill("d5", "2026-09-24T12:00", { cardNumber: "100", liters: 40, priceId: null }),
    // Без держателя — A9 по карте 200.
    fill("d6", "2026-09-25T12:00", { cardNumber: "200", cardId: "card-2", liters: 30, resolution: "no_holder", vehicleId: null, employeeId: null }),
    // Машина в ремонте — A7.
    fill("d7", "2026-09-26T12:00", { cardNumber: "300", cardId: "card-3", liters: 40, vehicleId: "veh-2" }),
    fill("d8", "2026-09-18T12:00", { cardNumber: "500", cardId: "card-5", liters: 40, vehicleId: "veh-7" }),
  ];
  const adblue: RuleTransaction[] = [
    // Те же карты и машины, те же поводы, что у дизеля: подряд, больше бака, воскресенье, ночь,
    // праздник, без цены, без привязки, машина в ремонте.
    fill("a1", "2026-09-17T08:05", { cardNumber: "100", liters: 10, product: "adblue" }),
    // За день 35 л AdBlue при баке 20 — перелив AdBlue «сильнее» дизельного (15 против 10):
    // раньше A8 карты называл AdBlue, теперь — дизель.
    fill("a2", "2026-09-17T09:00", { cardNumber: "100", liters: 25, product: "adblue" }),
    fill("a3", "2026-09-20T04:00", { cardNumber: "100", liters: 3, product: "adblue", priceId: null }),
    fill("a4", "2026-09-24T13:00", { cardNumber: "100", liters: 5, product: "adblue" }),
    // Карта 200: без привязки и дизель, и AdBlue — A9 считает только дизель.
    fill("a5", "2026-09-25T13:00", { cardNumber: "200", cardId: "card-2", liters: 10, product: "adblue", resolution: "no_holder", vehicleId: null, employeeId: null }),
    // Карта 400: без привязки один AdBlue — замечания нет вовсе.
    fill("a6", "2026-09-26T10:00", { cardNumber: "400", cardId: null, liters: 8, product: "adblue", resolution: "no_card", vehicleId: null, employeeId: null }),
    fill("a7", "2026-09-26T13:00", { cardNumber: "300", cardId: "card-3", liters: 10, product: "adblue", vehicleId: "veh-2" }),
    fill("a8", "2026-09-16T01:00", { cardNumber: "100", liters: 10, product: "adblue" }),
    fill("a9", "2026-09-18T12:10", { cardNumber: "500", cardId: "card-5", liters: 5, product: "adblue", vehicleId: "veh-7" }),
    fill("a10", "2026-09-19T12:00", { cardNumber: "600", cardId: "card-6", liters: 12, product: "adblue", vehicleId: "veh-8" }),
  ];
  // Разбег A1: AdBlue за полчаса до границы половины и AdBlue сразу после (a8) — та же карта.
  const lookback: RuleTransaction[] = [fill("b1", "2026-09-15T23:30", { cardNumber: "100", liters: 10, product: "adblue" })];

  /** Пробег 1000 км ровно по половине; дизель — литры по машине, AdBlue — 46,3 у первой, 3,1 у прочих. */
  const intervals = (withAdblue: boolean) => {
    const dieselLiters = [100, 100, 100, 110, 110, 150];
    const out: Record<string, ReturnType<typeof buildIntervals>> = {};
    dieselLiters.forEach((liters, i) => {
      const rows: { occurredAt: string; liters: number; product: "diesel" | "adblue" }[] = [
        { occurredAt: "2026-09-20T10:00:00+02:00", liters, product: "diesel" },
      ];
      if (withAdblue) rows.push({ occurredAt: "2026-09-21T10:00:00+02:00", liters: i === 0 ? 463 : 31, product: "adblue" });
      out[`veh-${i + 1}`] = buildIntervals(
        [
          { recordedAt: "2026-09-16T00:00:00+02:00", odometer: 100_000, source: "monthly_round" },
          { recordedAt: "2026-10-01T00:00:00+02:00", odometer: 101_000, source: "monthly_round" },
        ],
        rows,
      );
    });
    return out;
  };

  const base = (withAdblue: boolean): RuleContext =>
    ctx({
      transactions: withAdblue ? [...diesel, ...adblue] : diesel,
      lookbackTransactions: withAdblue ? lookback : [],
      vehicles,
      statusEvents: {
        "veh-2": [{ createdAt: "2026-09-01T08:00:00.000Z", previousStatus: "active", newStatus: "in_maintenance" }],
      },
      holidays: new Map([["2026-09-24", "test"]]),
      intervals: intervals(withAdblue),
      // Прошлый год есть и у AdBlue: запасная граница A11 для мочевины тоже не должна сработать.
      lastYearConsumption: withAdblue ? { "veh-1": { adblue: 1.5 } } : {},
    });

  const mixed = runRules(base(true), S);
  const plain = runRules(base(false), S);

  it("выход движка на смешанных данных равен выходу без строк AdBlue — ключи, детали, порядок", () => {
    expect(mixed).toEqual(plain);
    expect(JSON.stringify(mixed)).toBe(JSON.stringify(plain));
  });

  it("сравнение не пустое: дизель даёт находки всех правил заправки и периода", () => {
    // Иначе равенство выше доказывало бы только, что оба прогона молчат.
    const rules = new Set(plain.map((f) => f.rule));
    for (const r of ["A1", "A2", "A3", "A4", "A5", "A6", "A7", "A8", "A9", "A10", "N", "A11"] as const) {
      expect(rules.has(r), r).toBe(true);
    }
  });

  it("ни одна находка не ссылается на заправку AdBlue и не называет AdBlue", () => {
    const adblueIds = new Set([...adblue, ...lookback].map((t) => t.id));
    expect(mixed.filter((f) => f.transactionId && adblueIds.has(f.transactionId))).toEqual([]);
    expect(mixed.filter((f) => JSON.stringify(f.details).toLowerCase().includes("adblue"))).toEqual([]);
  });

  it("A9: карта, у которой без привязки один AdBlue, замечания не даёт; у смешанной — счёт и литры без AdBlue", () => {
    const a9 = only(mixed, "A9");
    expect(a9.map((f) => f.dedupeKey)).toEqual(["A9:card:200:2026-09-H2"]);
    expect(a9[0].details).toMatchObject({ count: 1, liters: 30, reasons: "no_holder" });
  });

  it("A8: перелив дня называет дизель, даже когда AdBlue перелит сильнее", () => {
    const a8 = only(mixed, "A8").filter((f) => f.periodFrom === "2026-09-17");
    expect(a8).toHaveLength(1);
    expect(a8[0].details).toMatchObject({ product: "diesel", liters: 90, capacity: 80, count: 2 });
  });

  it("A2 «бак не задан» перечисляет только топливо; машина с одним AdBlue без бака — молчит", () => {
    const noTank = only(mixed, "A2").filter((f) => f.details.reason === "no_tank");
    expect(noTank.map((f) => f.vehicleId)).toEqual(["veh-7"]);
    expect(noTank[0].details).toMatchObject({ products: "diesel", transactions: 1 });
  });

  it("«расход AdBlue» не считается: 46,3 л/100 км против медианы 3,1 — ни N, ни A11", () => {
    expect(mixed.filter((f) => (f.rule === "N" || f.rule === "A11") && f.vehicleId === "veh-1")).toEqual([]);
    // Дизельный выброс той же группы — на месте.
    expect(only(mixed, "A11").map((f) => f.vehicleId)).toEqual(["veh-6"]);
    expect(only(mixed, "N").map((f) => f.vehicleId)).toEqual(["veh-6"]);
  });

  it("только AdBlue за период — находок нет вовсе", () => {
    expect(runRules(ctx({ transactions: adblue, lookbackTransactions: lookback, vehicles, intervals: {} }), S)).toEqual([]);
  });

  it("«другое» (нераспознанное название) аудит проверяет, как прежде", () => {
    const out = runRules(ctx({ transactions: [tx({ product: "other", liters: 5, occurredLocal: "2026-09-20T03:00", occurredAt: "2026-09-20T01:00:00.000Z" })] }), S);
    expect(out.map((f) => f.rule).sort()).toEqual(["A3", "A4", "A6"]);
  });
});
