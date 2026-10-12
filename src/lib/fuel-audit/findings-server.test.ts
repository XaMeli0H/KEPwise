// Чистая часть пересчёта находок: арифметика половин счёта, границы периода в поясе
// организации, отображение находки в строку таблицы и решение «что пометить ушедшим».
//
// Именно эти четыре вещи решаемы без базы — и именно в них ошибка не видна. Сдвиг
// границы на два часа не падает и не логируется: он просто уносит заправки последней
// ночи в соседнюю половину счёта. Затёртый статус «объяснено» тоже не падает: человек
// второй раз разбирает находку, про которую уже всё выяснил.
import { describe, it, expect } from "vitest";
import {
  a1LookbackDays, contextWindow, currentAndPreviousHalves, dedupeFindings, driverDaysForVehicle,
  driverOfVehicleOnDay, findingRow, halvesBetween, halvesForDates, idsBackFromGone, keysToMarkGone, kMonthsOf, kPlanWindow, kWindowMonths,
  lastYearPeriodForHalf, locationHolidays, locationWeek, periodForHalf, splitHalfTransactions,
  tourDayIndex, vehicleHolidayMaps, type AssignmentSpan, type CompanyLocation,
} from "./findings-server";
import type { Finding } from "./rules";

const TZ = "Europe/Berlin";

const finding = (over: Partial<Finding> = {}): Finding => ({
  rule: "N",
  severity: "soft",
  subjectKind: "vehicle_period",
  vehicleId: "veh-1",
  periodFrom: "2026-09-16",
  periodTo: "2026-09-30",
  details: { liters: 120 },
  dedupeKey: "N:veh:veh-1:2026-09-H2",
  ...over,
});

describe("splitHalfTransactions — заправки половины и день разбега для A1", () => {
  const P = periodForHalf("2026-09-H2", TZ)!;
  const row = (occurred_local: string) => ({ occurred_local, tx_key: occurred_local });

  it("строки половины — отдельно, день перед началом — отдельно", () => {
    // Разбег нужен ОДНОМУ правилу A1. Влей он в общий список — и A3, A4, A5, A6,
    // A10 начали бы выдавать находки на строки чужой половины.
    const { transactions, lookback } = splitHalfTransactions(
      [row("2026-09-15T23:40"), row("2026-09-16T02:10"), row("2026-09-30T23:59")],
      P,
      1,
    );
    expect(transactions.map((r) => r.tx_key)).toEqual(["2026-09-16T02:10", "2026-09-30T23:59"]);
    expect(lookback.map((r) => r.tx_key)).toEqual(["2026-09-15T23:40"]);
  });

  it("день разбега кончается ровно на границе периода, а не захватывает его", () => {
    const { transactions, lookback } = splitHalfTransactions([row("2026-09-16T00:00")], P, 1);
    expect(transactions).toHaveLength(1);
    expect(lookback).toEqual([]);
  });

  it("глубже разбега и за верхней границей — не берём вовсе", () => {
    const { transactions, lookback } = splitHalfTransactions(
      [row("2026-09-14T23:59"), row("2026-10-01T00:00")],
      P,
      1,
    );
    expect(transactions).toEqual([]);
    expect(lookback).toEqual([]);
  });

  it("разбег шире одного дня — берём столько дней, сколько просят", () => {
    const { lookback } = splitHalfTransactions([row("2026-09-14T23:59"), row("2026-09-15T01:00")], P, 2);
    expect(lookback).toHaveLength(2);
  });
});

describe("a1LookbackDays — разбег покрывает порог правила", () => {
  it("порог по умолчанию — день назад", () => {
    expect(a1LookbackDays(6)).toBe(1);
    expect(a1LookbackDays(24)).toBe(1);
  });

  it("порог больше суток — разбег растёт за ним", () => {
    // Порог A1 человек задаёт сам и сверху он ничем не ограничен: разбег в один
    // день при пороге 30 часов снова прятал бы пару на границе.
    expect(a1LookbackDays(30)).toBe(2);
    expect(a1LookbackDays(49)).toBe(3);
  });

  it("мусор вместо порога — день назад, а не ноль дней", () => {
    expect(a1LookbackDays(0)).toBe(1);
    expect(a1LookbackDays(Number.NaN)).toBe(1);
    expect(a1LookbackDays(-5)).toBe(1);
  });
});

describe("periodForHalf — границы половины счёта в поясе организации", () => {
  it("летняя половина: полночь по Берлину, а не по UTC", () => {
    // Движок сравнивает моменты (`fromAt`/`toAt`) с моментами заправок и точек
    // одометра. Сервер в облаке живёт по UTC, и `Date.parse("2026-09-16T00:00")`
    // там означает 00:00 UTC — на два часа позже берлинской полуночи. Заправка в
    // 00:30 ночи 16 сентября уехала бы в первую половину месяца.
    const p = periodForHalf("2026-09-H2", TZ);
    expect(p).not.toBeNull();
    expect(p!.from).toBe("2026-09-16");
    expect(p!.to).toBe("2026-09-30");
    expect(p!.half).toBe("2026-09-H2");
    expect(p!.fromAt).toBe("2026-09-15T22:00:00.000Z"); // 16.09 00:00 CEST
    expect(p!.toAt).toBe("2026-09-30T22:00:00.000Z"); // 01.10 00:00 CEST, граница исключающая
    expect(p!.fromAt).not.toBe("2026-09-16T00:00:00.000Z"); // ровно та ловушка
  });

  it("зимняя половина: смещение другое, и оно посчитано, а не прибито", () => {
    const p = periodForHalf("2026-01-H1", TZ);
    expect(p!.from).toBe("2026-01-01");
    expect(p!.to).toBe("2026-01-15");
    expect(p!.fromAt).toBe("2025-12-31T23:00:00.000Z"); // 01.01 00:00 CET
    expect(p!.toAt).toBe("2026-01-15T23:00:00.000Z"); // 16.01 00:00 CET
  });

  it("февраль кончается своим числом, а не тридцатым", () => {
    expect(periodForHalf("2026-02-H2", TZ)!.to).toBe("2026-02-28");
    expect(periodForHalf("2028-02-H2", TZ)!.to).toBe("2028-02-29");
  });

  it("чужой пояс даёт свои моменты", () => {
    expect(periodForHalf("2026-09-H2", "Europe/Bucharest")!.fromAt).toBe("2026-09-15T21:00:00.000Z");
  });

  it("испорченный ключ — null, а не выдуманный период", () => {
    // Ключ приходит из базы и из вызывающего действия. Выдуманный период посчитал бы
    // находки не за тот месяц и перезаписал бы чужие.
    for (const bad of ["2026-09", "2026-09-H3", "2026-13-H1", "сентябрь", ""]) {
      expect(periodForHalf(bad, TZ)).toBeNull();
    }
  });
});

describe("halvesBetween — половины счёта, которых касается отрезок дат", () => {
  it("отрезок внутри месяца задевает обе половины", () => {
    expect(halvesBetween("2026-09-10", "2026-09-20")).toEqual(["2026-09-H1", "2026-09-H2"]);
  });

  it("один день — одна половина", () => {
    expect(halvesBetween("2026-09-16", "2026-09-16")).toEqual(["2026-09-H2"]);
    expect(halvesBetween("2026-09-15", "2026-09-15")).toEqual(["2026-09-H1"]);
  });

  it("через месяц и через год", () => {
    expect(halvesBetween("2026-12-20", "2027-01-05")).toEqual(["2026-12-H2", "2027-01-H1"]);
  });

  it("конец февраля не теряется", () => {
    expect(halvesBetween("2026-02-16", "2026-02-28")).toEqual(["2026-02-H2"]);
  });

  it("перевёрнутый отрезок считается как прямой", () => {
    // Пересчёт «выстрелил и забыл»: пустой ответ на перепутанные даты означал бы
    // молчаливый пропуск пересчёта, а не заметную ошибку.
    expect(halvesBetween("2026-09-20", "2026-09-10")).toEqual(["2026-09-H1", "2026-09-H2"]);
  });

  it("мусор вместо даты — пустой список", () => {
    expect(halvesBetween("вчера", "2026-09-10")).toEqual([]);
  });
});

describe("halvesForDates", () => {
  it("повторы схлопываются, порядок устойчивый", () => {
    expect(halvesForDates(["2026-09-20", "2026-09-17", "2026-09-02"])).toEqual(["2026-09-H1", "2026-09-H2"]);
  });

  it("принимает момент с временем (occurred_local)", () => {
    expect(halvesForDates(["2026-09-20T17:16"])).toEqual(["2026-09-H2"]);
  });

  it("пустое и мусор отбрасываются", () => {
    expect(halvesForDates([null, undefined, "", "не дата"])).toEqual([]);
  });
});

describe("contextWindow — окно чтения точек одометра и заправок", () => {
  it("шире периода в обе стороны: интервал расхода начинается до периода", () => {
    // Интервал одометра, накрывающий границу периода, нужен целиком — иначе
    // километры этого окна пропадут, а литры вместе с ними (они живут в том же
    // интервале). Обход одометра месячный, поэтому запас — два месяца.
    const w = contextWindow(["2026-09-H2"], TZ);
    expect(w!.from).toBe("2026-07-16");
    expect(w!.to).toBe("2026-12-01");
    expect(w!.fromAt).toBe("2026-07-15T22:00:00.000Z");
    expect(w!.toAt).toBe("2026-12-01T23:00:00.000Z");
  });

  it("несколько половин — окно от самой ранней до самой поздней", () => {
    const w = contextWindow(["2026-09-H2", "2026-03-H1"], TZ);
    // Запас считается сутками, а не «минус два месяца»: от 01.03 шестьдесят два дня
    // назад — это конец декабря, потому что февраль короткий.
    expect(w!.from).toBe("2025-12-29");
    expect(w!.to).toBe("2026-12-01");
  });

  it("ни одной пригодной половины — окна нет", () => {
    expect(contextWindow([], TZ)).toBeNull();
    expect(contextWindow(["мусор"], TZ)).toBeNull();
  });
});

describe("findingRow — находка в строку таблицы", () => {
  it("не содержит ни одной колонки памяти «уже смотрели»", () => {
    // Вся ценность таблицы. Появись здесь `status`, upsert пересчёта возвращал бы
    // разобранную находку в «открытые» каждые несколько минут.
    const row = findingRow("org-1", finding(), "2026-09-20T10:00:00.000Z");
    for (const forbidden of ["status", "note", "status_by", "status_at", "first_seen_at"]) {
      expect(Object.keys(row)).not.toContain(forbidden);
    }
  });

  it("все необязательные колонки присутствуют — явным null", () => {
    // PostgREST строит пакетную вставку по ОБЪЕДИНЕНИЮ ключей строк: колонка,
    // которой нет в одной строке, получит там NULL. Пусть NULL будет нашим
    // решением, а не побочным эффектом состава пачки (AGENTS.md).
    expect(Object.keys(findingRow("org-1", finding(), "t")).sort()).toEqual([
      "card_id", "dedupe_key", "details", "last_seen_at", "organization_id", "period_from",
      "period_to", "resolved_gone", "rule", "severity", "subject_kind", "transaction_id", "vehicle_id",
    ]);
  });

  it("переносит то, что считает движок, и снимает пометку «ушла»", () => {
    const row = findingRow("org-1", finding({
      rule: "A1", severity: "hard", subjectKind: "transaction",
      transactionId: "tx-1", cardId: "card-1", vehicleId: undefined,
      dedupeKey: "A1:tx:k", details: { hoursSince: 2 },
    }), "2026-09-20T10:00:00.000Z");
    expect(row).toEqual({
      organization_id: "org-1", rule: "A1", severity: "hard", subject_kind: "transaction",
      transaction_id: "tx-1", vehicle_id: null, card_id: "card-1",
      period_from: "2026-09-16", period_to: "2026-09-30",
      details: { hoursSince: 2 }, dedupe_key: "A1:tx:k",
      last_seen_at: "2026-09-20T10:00:00.000Z", resolved_gone: false,
    });
  });
});

describe("dedupeFindings", () => {
  it("один ключ на двух половинах схлопывается в одну строку", () => {
    // `A2:veh:<id>:no_tank` намеренно без половины в ключе: «бак не задан» —
    // свойство карточки машины. Пересчёт двух половин сразу выдал бы два одинаковых
    // ключа в одной пачке, и Postgres отверг бы её целиком («cannot affect row a
    // second time») — вместе со всеми остальными находками этой пачки.
    const out = dedupeFindings([
      finding({ dedupeKey: "A2:veh:v1:no_tank", periodFrom: "2026-09-01", periodTo: "2026-09-15", details: { transactions: 3 } }),
      finding({ dedupeKey: "A2:veh:v1:no_tank", periodFrom: "2026-09-16", periodTo: "2026-09-30", details: { transactions: 5 } }),
    ]);
    expect(out).toHaveLength(1);
    // Побеждает последняя — половины идут по возрастанию, значит самая свежая.
    expect(out[0].details).toEqual({ transactions: 5 });
    expect(out[0].periodFrom).toBe("2026-09-16");
  });

  it("разные ключи не схлопываются", () => {
    const out = dedupeFindings([finding({ dedupeKey: "a" }), finding({ dedupeKey: "b" })]);
    expect(out.map((f) => f.dedupeKey)).toEqual(["a", "b"]);
  });
});

describe("keysToMarkGone — что пересчёт помечает ушедшим", () => {
  const stored = (over: Partial<{ dedupe_key: string; period_from: string | null; resolved_gone: boolean }> = {}) => ({
    dedupe_key: "N:veh:veh-1:2026-09-H2",
    period_from: "2026-09-16" as string | null,
    resolved_gone: false,
    ...over,
  });
  const halves = new Set(["2026-09-H2"]);

  it("движок больше не выдал — находка уходит в resolved_gone", () => {
    expect(keysToMarkGone([stored()], new Set(), halves)).toEqual(["N:veh:veh-1:2026-09-H2"]);
  });

  it("движок выдал снова — не трогаем", () => {
    expect(keysToMarkGone([stored()], new Set(["N:veh:veh-1:2026-09-H2"]), halves)).toEqual([]);
  });

  it("находка ЧУЖОЙ половины остаётся нетронутой", () => {
    // Пересчитали вторую половину сентября — про первую мы в этом прогоне ничего не
    // знаем, и её находки не «ушли», а просто не считались. Пометить их означало бы
    // закрыть разбор, которого не было.
    expect(keysToMarkGone([stored({ period_from: "2026-09-02", dedupe_key: "N:veh:veh-1:2026-09-H1" })], new Set(), halves)).toEqual([]);
  });

  it("находка дня внутри половины (A8) считается своей", () => {
    expect(keysToMarkGone([stored({ period_from: "2026-09-20", dedupe_key: "A8:card:c1:2026-09-20" })], new Set(), halves))
      .toEqual(["A8:card:c1:2026-09-20"]);
  });

  it("уже помеченная не переписывается второй раз", () => {
    expect(keysToMarkGone([stored({ resolved_gone: true })], new Set(), halves)).toEqual([]);
  });

  it("находка без периода не трогается: её не к чему отнести", () => {
    expect(keysToMarkGone([stored({ period_from: null })], new Set(), halves)).toEqual([]);
  });

  it("K гаснет только там, где месячный расчёт дал ответ: и месячный ключ, и оба прежних половинных", () => {
    const rows = [
      { dedupe_key: "K:veh:v1:2026-09", period_from: "2026-09-01", resolved_gone: false },
      { dedupe_key: "K:veh:v1:2026-09-H1", period_from: "2026-09-01", resolved_gone: false },
      { dedupe_key: "K:veh:v1:2026-09-H2", period_from: "2026-09-16", resolved_gone: false },
    ];
    // В прогоне одна половина H2 — половинный ключ H1 гаснет всё равно: K считается за месяц.
    expect(keysToMarkGone(rows, new Set(), new Set(["2026-09-H2"]), new Set(["2026-09|v1"])))
      .toEqual(["K:veh:v1:2026-09", "K:veh:v1:2026-09-H1", "K:veh:v1:2026-09-H2"]);
    // Месячную находку прогон выдал снова — гаснут только прежние половинные.
    expect(keysToMarkGone(rows, new Set(["K:veh:v1:2026-09"]), halves, new Set(["2026-09|v1"])))
      .toEqual(["K:veh:v1:2026-09-H1", "K:veh:v1:2026-09-H2"]);
  });

  it("расчёт по машине промолчал (нет показаний, месяц закрыт или вне окна) — её K остаётся", () => {
    // «Мы это смотрели и это ушло» нельзя говорить про то, что прогон не смог посчитать:
    // загрузка майской выписки не гасит майский перепробег, пробел в нормах — сентябрьский.
    const rows = [
      { dedupe_key: "K:veh:v1:2026-05-H1", period_from: "2026-05-01", resolved_gone: false },
      { dedupe_key: "K:veh:v1:2026-09-H2", period_from: "2026-09-16", resolved_gone: false },
    ];
    expect(keysToMarkGone(rows, new Set(), new Set(["2026-05-H1", "2026-09-H2"]), new Set(["2026-09|v2"]))).toEqual([]);
    expect(keysToMarkGone(rows, new Set(), new Set(["2026-05-H1", "2026-09-H2"]))).toEqual([]);
  });

  it("у расчёта пропала опора (нет двух показаний): МЕСЯЧНАЯ находка гаснет, половинные — нет", () => {
    // Аннулировал показание-опечатку: новое пишется сегодняшним днём и в прошлый месяц
    // не попадёт. Находка этого же расчёта не должна висеть с километрами аннулированного.
    const rows = [
      { dedupe_key: "K:veh:v1:2026-09", period_from: "2026-09-01", resolved_gone: false },
      { dedupe_key: "K:veh:v1:2026-09-H2", period_from: "2026-09-16", resolved_gone: false },
    ];
    expect(keysToMarkGone(rows, new Set(), halves, new Set(), new Set(["2026-09|v1"]))).toEqual(["K:veh:v1:2026-09"]);
    expect(keysToMarkGone(rows, new Set(), halves, new Set(), new Set(["2026-09|v2"]))).toEqual([]);
  });

  it("остальные правила той же старой половины помечаются по-прежнему", () => {
    const may = [{ dedupe_key: "N:veh:v1:2026-05-H1", period_from: "2026-05-01", resolved_gone: false }];
    expect(keysToMarkGone(may, new Set(), new Set(["2026-05-H1"]))).toEqual(["N:veh:v1:2026-05-H1"]);
  });
});

describe("окно правила K: текущий и предыдущий месяц (решение 45; с 12.10 K считается за месяц)", () => {
  it("окно — обе половины предыдущего и текущего месяца, в любой день месяца", () => {
    expect(currentAndPreviousHalves("2026-09-20")).toEqual(["2026-08-H1", "2026-08-H2", "2026-09-H1", "2026-09-H2"]);
    expect(currentAndPreviousHalves("2026-09-05")).toEqual(["2026-08-H1", "2026-08-H2", "2026-09-H1", "2026-09-H2"]);
    expect(kWindowMonths("2026-10-20")).toEqual(["2026-09", "2026-10"]);
  });

  it("январь смотрит в прошлый год", () => {
    expect(kWindowMonths("2026-01-03")).toEqual(["2025-12", "2026-01"]);
  });

  it("испорченная дата — пустое окно, а не выдуманные половины", () => {
    expect(currentAndPreviousHalves("вчера")).toEqual([]);
    expect(kWindowMonths("вчера")).toEqual([]);
  });

  it("месяц считается, когда в прогон попала любая его половина", () => {
    expect(kMonthsOf(["2026-09-H1"], "2026-10-12")).toEqual(["2026-09"]);
    expect(kMonthsOf(["2026-09-H1", "2026-10-H1"], "2026-10-12")).toEqual(["2026-09", "2026-10"]);
  });

  it("примыкающая половина соседнего месяца тоже трогает месяц: показание стоит до 7 дней за границей", () => {
    // Правка плана на 2–3 октября меняет норму СЕНТЯБРЯ (его закрывающее показание — 5.10).
    expect(kMonthsOf(["2026-10-H1"], "2026-10-12")).toEqual(["2026-09", "2026-10"]);
    // Вторая половина октября сентябрь не задевает.
    expect(kMonthsOf(["2026-10-H2"], "2026-10-20")).toEqual(["2026-10"]);
    // Конец сентября задевает октябрь (его открывающее показание может стоять 24–30.09).
    expect(kMonthsOf(["2026-09-H2"], "2026-10-12")).toEqual(["2026-09", "2026-10"]);
    // Сосед вне окна или закрыт — по-прежнему не считается.
    expect(kMonthsOf(["2026-09-H1"], "2026-10-12")).toEqual(["2026-09"]);
    expect(kMonthsOf(["2026-10-H1"], "2026-10-12", new Set(["2026-09"]))).toEqual(["2026-10"]);
  });

  it("за старый месяц K не считается, даже когда его просят", () => {
    // Норма тура хранится без истории: пересчёт мая переписал бы проценты под уже
    // закрытым разбором, а снижение нормы родило бы находки там, где срок возражения вышел.
    expect(kMonthsOf(["2026-05-H1", "2026-09-H1"], "2026-10-12")).toEqual(["2026-09"]);
    expect(kMonthsOf(["2026-05-H1", "2025-12-H2"], "2026-10-12")).toEqual([]);
  });

  it("закрытый месяц K не пересчитывает: норма и процент под подписью не меняются", () => {
    expect(kMonthsOf(["2026-09-H1", "2026-10-H1"], "2026-10-12", new Set(["2026-09"]))).toEqual(["2026-10"]);
  });
});

describe("kPlanWindow — доска планирования читается только ради месяцев K", () => {
  it("месяц с запасом 7 дней наружу: показание может стоять за границей месяца", () => {
    expect(kPlanWindow(["2026-09"], "2026-11-20")).toEqual({ from: "2026-08-25", to: "2026-10-07" });
  });

  it("не дальше сегодня: будущие дни плана ни в чей пробег не входят", () => {
    expect(kPlanWindow(["2026-09", "2026-10"], "2026-10-12")).toEqual({ from: "2026-08-25", to: "2026-10-12" });
  });

  it("месяцев K нет — доску не читаем вовсе", () => {
    expect(kPlanWindow([], "2026-10-12")).toBeNull();
  });
});

describe("lastYearPeriodForHalf — запасная граница A11 (решение 53)", () => {
  it("тот же период год назад, той же формы", () => {
    const p = lastYearPeriodForHalf("2026-09-H2", TZ);
    expect([p!.from, p!.to, p!.half]).toEqual(["2025-09-16", "2025-09-30", "2025-09-H2"]);
  });

  it("вторая половина февраля берёт длину СВОЕГО года", () => {
    expect(lastYearPeriodForHalf("2025-02-H2", TZ)!.to).toBe("2024-02-29");
  });

  it("первая половина считается так же", () => {
    const p = lastYearPeriodForHalf("2026-01-H1", TZ);
    expect([p!.from, p!.to]).toEqual(["2025-01-01", "2025-01-15"]);
  });

  it("испорченный ключ — null", () => {
    expect(lastYearPeriodForHalf("2026-13-H1", TZ)).toBeNull();
  });
});

describe("driverOfVehicleOnDay — кто вёл машину в этот день", () => {
  // 21 сентября по Берлину: с 20.09 22:00 UTC до 21.09 22:00 UTC.
  const from = "2026-09-20T22:00:00.000Z";
  const to = "2026-09-21T22:00:00.000Z";
  const span = (over: Partial<AssignmentSpan>): AssignmentSpan => ({
    employeeId: "e1", assignedAt: "2026-01-01T00:00:00.000Z", releasedAt: null, startKnown: true, ...over,
  });

  it("истории у машины нет — берём текущее закрепление", () => {
    // Иначе ожидание пропало бы у всего парка фирмы, которая завела машины раньше журнала.
    expect(driverOfVehicleOnDay([], from, to, "e9")).toBe("e9");
  });

  it("после передачи день принадлежит новому водителю, а не текущему закреплению", () => {
    const spans = [
      span({ employeeId: "old", releasedAt: "2026-09-18T06:00:00.000Z" }),
      span({ employeeId: "new", assignedAt: "2026-09-18T06:00:00.000Z" }),
    ];
    expect(driverOfVehicleOnDay(spans, from, to, "new")).toBe("new");
  });

  it("день ДО передачи остаётся за прежним водителем", () => {
    const spans = [
      span({ employeeId: "old", releasedAt: "2026-09-18T06:00:00.000Z" }),
      span({ employeeId: "new", assignedAt: "2026-09-18T06:00:00.000Z" }),
    ];
    // 10 сентября: 09.09 22:00 UTC — 10.09 22:00 UTC.
    expect(driverOfVehicleOnDay(spans, "2026-09-09T22:00:00.000Z", "2026-09-10T22:00:00.000Z", "new")).toBe("old");
  });

  it("машину сняли и никому не отдали — водителя нет, а не «текущий»", () => {
    expect(driverOfVehicleOnDay([span({ releasedAt: "2026-09-01T00:00:00.000Z" })], from, to, "e9")).toBeNull();
  });

  it("строка без известного начала уступает известной", () => {
    const spans = [span({ employeeId: "unknown", startKnown: false }), span({ employeeId: "known" })];
    expect(driverOfVehicleOnDay(spans, from, to, null)).toBe("known");
  });
});

describe("driverDaysForVehicle — дни машины в дни правила K", () => {
  const index = tourDayIndex([
    { day: "2026-09-21", tourId: "t1", employeeId: "e1" },
    { day: "2026-09-21", tourId: "t2", employeeId: "e1" },
    { day: "2026-09-22", tourId: "t1", employeeId: "e2" },
    { day: "2026-09-23", tourId: "t1", employeeId: null },
  ]);
  const norms = new Map<string, number | null>([["t1", 120], ["t2", 40]]);
  const extra = new Map<string, number | null>([["e1", 15], ["e2", null]]);

  it("два тура одного дня дают две строки — сложит их expectedKm", () => {
    expect(driverDaysForVehicle([{ day: "2026-09-21", employeeId: "e1" }], index, norms, extra)).toEqual([
      { day: "2026-09-21", employeeId: "e1", tourKmNorm: 120, extraKm: 15 },
      { day: "2026-09-21", employeeId: "e1", tourKmNorm: 40, extraKm: 15 },
    ]);
  });

  it("тур в этот день никто не вёл — дня нет вовсе, а не ноль километров", () => {
    expect(driverDaysForVehicle([{ day: "2026-09-23", employeeId: null }], index, norms, extra)).toEqual([]);
  });

  it("водитель есть, а тура у него в этот день нет — день не считается", () => {
    expect(driverDaysForVehicle([{ day: "2026-09-22", employeeId: "e1" }], index, norms, extra)).toEqual([]);
  });

  it("километры вне тура не заполнены — null, и день пропустит expectedKm", () => {
    // Ноль у `extra_km` законен («сверх тура не езжу»), пусто — «ещё не заполнили»:
    // выдуманный ноль занизил бы ожидание и дал упрёк там, где упрекнуть не в чем.
    expect(driverDaysForVehicle([{ day: "2026-09-22", employeeId: "e2" }], index, norms, extra))
      .toEqual([{ day: "2026-09-22", employeeId: "e2", tourKmNorm: 120, extraKm: null }]);
  });

  it("нормы у тура нет — null, а не выдуманное число", () => {
    const out = driverDaysForVehicle([{ day: "2026-09-21", employeeId: "e1" }], index, new Map(), extra);
    expect(out.map((d) => d.tourKmNorm)).toEqual([null, null]);
  });
});

// ── 230: один пересчёт на компанию, данные локации — по локации машины ───────
describe("данные локации машины в пересчёте компании (230)", () => {
  const head: CompanyLocation = { id: "head", parent_id: null, federal_state: "BB", vacation_week: "mon_sat" };
  const berlin: CompanyLocation = { id: "d-berlin", parent_id: "head", federal_state: "BE", vacation_week: null };
  const plain: CompanyLocation = { id: "d-plain", parent_id: "head", federal_state: null, vacation_week: "mon_fri" };

  it("земля депо своя; не задана — головной; праздники считаются по ней", () => {
    const maps = locationHolidays([head, berlin, plain], "head", [2026]);
    // 8 марта — Международный женский день: праздник только в Берлине.
    expect(maps.get("d-berlin")?.has("2026-03-08")).toBe(true);
    expect(maps.get("head")?.has("2026-03-08")).toBe(false);
    // 31 октября (День Реформации) — Бранденбург; депо без земли берёт землю головы.
    expect(maps.get("head")?.has("2026-10-31")).toBe(true);
    expect(maps.get("d-plain")?.has("2026-10-31")).toBe(true);
    expect(maps.get("d-berlin")?.has("2026-10-31")).toBe(false);
  });

  it("земли нет ни у депо, ни у головы — пустая карта (A5 молчит), а не выдуманные праздники", () => {
    const bare = locationHolidays(
      [{ ...head, federal_state: null }, { ...plain }],
      "head",
      [2026],
    );
    expect(bare.get("head")?.size).toBe(0);
    expect(bare.get("d-plain")?.size).toBe(0);
    // Головной нет в списке — карта для заправок без машины всё равно есть (пустая).
    expect(locationHolidays([], "head", [2026]).get("head")?.size).toBe(0);
  });

  it("машина получает праздники своей локации; неизвестная локация — головной", () => {
    const byLocation = locationHolidays([head, berlin], "head", [2026]);
    const fallback = byLocation.get("head")!;
    const out = vehicleHolidayMaps(
      [{ id: "v1", organization_id: "d-berlin" }, { id: "v2", organization_id: "head" }, { id: "v3", organization_id: "elsewhere" }],
      byLocation,
      fallback,
    );
    expect(out.v1).toBe(byLocation.get("d-berlin"));
    expect(out.v2).toBe(fallback);
    expect(out.v3).toBe(fallback);
  });

  it("неделя доски — компании, а не депо: рабочая суббота головы действует в депо", () => {
    expect(locationWeek(plain, head)).toBe("mon_sat");
    expect(locationWeek(berlin, { vacation_week: null })).toBe("mon_fri");
    expect(locationWeek({ vacation_week: "mon_sat" }, null)).toBe("mon_sat");
  });
});

describe("idsBackFromGone — ушедшая открытая находка вернулась", () => {
  const stored = (over: Record<string, unknown> = {}) => ({ id: "f1", status: "open", resolved_gone: true, ...over });
  const row = (over: Record<string, unknown> = {}) => ({ dedupe_key: "N:veh:veh-1:2026-09-H2", severity: "soft", ...over });
  const map = (s: ReturnType<typeof stored>) => new Map([["N:veh:veh-1:2026-09-H2", s]]);

  it("мягкая, открытая, была ушедшей и выдана снова — ей ставят новый status_at", () => {
    expect(idsBackFromGone([row()], map(stored()))).toEqual(["f1"]);
  });
  it("не уходила, решена или жёсткая — не трогаем", () => {
    expect(idsBackFromGone([row()], map(stored({ resolved_gone: false })))).toEqual([]);
    expect(idsBackFromGone([row()], map(stored({ status: "ok" })))).toEqual([]);
    expect(idsBackFromGone([row({ severity: "hard" })], map(stored()))).toEqual([]);
  });
  it("новая находка (в базе её не было) — не трогаем", () => {
    expect(idsBackFromGone([row({ dedupe_key: "другая" })], map(stored()))).toEqual([]);
  });
});
