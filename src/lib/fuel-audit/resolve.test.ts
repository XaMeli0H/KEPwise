import { describe, expect, it } from "vitest";
import { multiplyLitersByPrice, resolveTransaction, type ResolveContext, type ResolveInput } from "./resolve";

const ctx: ResolveContext = {
  tz: "Europe/Berlin",
  cards: [
    { id: "c1", provider: "Hoyer", card_number: "482682", status: "active", created_at: "2026-01-01T00:00:00Z" },
    { id: "c0", provider: "Hoyer", card_number: "482682", status: "archived", created_at: "2025-01-01T00:00:00Z" },
  ],
  handovers: [
    { card_id: "c1", action: "issued", employee_id: "popa", occurred_on: "2026-01-01", created_at: "2026-01-01T09:00:00Z" },
    { card_id: "c1", action: "issued", employee_id: "ionescu", occurred_on: "2026-08-12", created_at: "2026-08-12T14:00:00Z" },
  ],
  assignments: [
    { employee_id: "ionescu", vehicle_id: "v2002", assigned_at: "2026-08-01T06:00:00Z", released_at: null, start_known: true },
    { employee_id: "popa", vehicle_id: "v2001", assigned_at: "2026-09-01T00:00:00Z", released_at: null, start_known: false },
  ],
  prices: [
    { id: "b2", provider: "hoyer", product: "diesel", valid_from: "2026-08-16", valid_to: "2026-08-31", station_id: null, net_price: 1.7719 },
  ],
};
const tx: ResolveInput = {
  provider: "hoyer",
  card_number_raw: "482682",
  occurred_at: "2026-08-20T15:16:00Z",
  occurred_local: "2026-08-20T17:16",
  product: "diesel",
  station_id: "s1",
  liters: 63.1,
  vehicle_override_id: null,
};

describe("resolveTransaction", () => {
  // Предпросмотр импорта (import-plan.ts) сравнивает номер по обрезанному значению.
  // Резолвер обязан сравнивать так же: иначе карта с лишним пробелом в реестре
  // показывалась бы знакомой в предпросмотре и ложилась бы как «карта неизвестна».
  it("номер и провайдер карты сравниваются без пробелов по краям", () => {
    const c: ResolveContext = {
      ...ctx,
      cards: [{ id: "c9", provider: " Hoyer ", card_number: " 482682 ", status: "active", created_at: "2026-01-01T00:00:00Z" }],
      handovers: [{ card_id: "c9", action: "issued", employee_id: "ionescu", occurred_on: "2026-01-01", created_at: "2026-01-01T09:00:00Z" }],
    };
    const r = resolveTransaction(tx, c);
    expect(r.card_id).toBe("c9");
    expect(r.resolution).toBe("resolved");
  });

  // Заправка загружена, когда карты в реестре ещё не было: строка лежит как «карта
  // неизвестна» с card_id = null. Карту завели позже (файлом или руками) — строка обязана
  // перепривязаться. Вторая половина сценария (найти такую строку по номеру, а не по
  // card_id) живёт в scopeQueries, см. recompute-diff.test.ts.
  it("карта, заведённая позже, подбирает прежние строки «карта неизвестна»", () => {
    const before = resolveTransaction(tx, { ...ctx, cards: [], handovers: [] });
    expect(before).toMatchObject({ card_id: null, employee_id: null, vehicle_id: null, resolution: "no_card" });
    const after = resolveTransaction(tx, ctx);
    expect(after).toMatchObject({ card_id: "c1", employee_id: "ionescu", vehicle_id: "v2002", resolution: "resolved" });
  });

  it("resolves holder at moment, vehicle, price", () => {
    expect(resolveTransaction(tx, ctx)).toEqual({
      card_id: "c1", employee_id: "ionescu", vehicle_id: "v2002", resolution: "resolved",
      price_id: "b2", net_price: 1.7719, net_amount: 111.81,
    });
  });

  it("handover on day D applies from 00:00 D", () => {
    const r = resolveTransaction({ ...tx, occurred_at: "2026-08-12T04:10:00Z", occurred_local: "2026-08-12T06:10" }, ctx);
    expect(r.employee_id).toBe("ionescu");
  });

  it("handover date is compared with the LOCAL date, not the UTC one", () => {
    // 00:30 по Берлину 12.08 — это 22:30 UTC 11.08; передача 12.08 уже действует.
    const r = resolveTransaction({ ...tx, occurred_at: "2026-08-11T22:30:00Z", occurred_local: "2026-08-12T00:30" }, ctx);
    expect(r.employee_id).toBe("ionescu");
  });

  it("the day before the handover still belongs to the previous holder", () => {
    const r = resolveTransaction({ ...tx, occurred_at: "2026-08-11T21:59:00Z", occurred_local: "2026-08-11T23:59" }, ctx);
    expect(r.employee_id).toBe("popa");
  });

  it("several handovers on the same date: the last created wins", () => {
    const c = {
      ...ctx,
      handovers: [
        { card_id: "c1", action: "issued" as const, employee_id: "late", occurred_on: "2026-08-12", created_at: "2026-08-12T16:00:00Z" },
        { card_id: "c1", action: "issued" as const, employee_id: "early", occurred_on: "2026-08-12", created_at: "2026-08-12T08:00:00Z" },
      ],
    };
    expect(resolveTransaction(tx, c).employee_id).toBe("late");
  });

  it("a 'returned' row as the latest makes the card holderless", () => {
    const c = {
      ...ctx,
      handovers: [
        ...ctx.handovers,
        { card_id: "c1", action: "returned" as const, employee_id: "ionescu", occurred_on: "2026-08-18", created_at: "2026-08-18T10:00:00Z" },
      ],
    };
    expect(resolveTransaction(tx, c)).toMatchObject({ card_id: "c1", employee_id: null, vehicle_id: null, resolution: "no_holder", price_id: "b2" });
  });

  it("handovers of another card are ignored", () => {
    const c = { ...ctx, handovers: ctx.handovers.map((h) => ({ ...h, card_id: "other" })) };
    expect(resolveTransaction(tx, c).resolution).toBe("no_holder");
  });

  it("before first journal row: holder of a first 'returned' row", () => {
    const c = { ...ctx, handovers: [{ card_id: "c1", action: "returned" as const, employee_id: "popa", occurred_on: "2026-08-12", created_at: "2026-08-12T14:00:00Z" }] };
    expect(resolveTransaction({ ...tx, occurred_at: "2026-08-05T10:00:00Z", occurred_local: "2026-08-05T12:00" }, c).employee_id).toBe("popa");
  });

  it("before first journal row: no holder when the first row is 'issued'", () => {
    const r = resolveTransaction({ ...tx, occurred_at: "2025-12-01T10:00:00Z", occurred_local: "2025-12-01T11:00" }, ctx);
    expect(r).toMatchObject({ card_id: "c1", employee_id: null, resolution: "no_holder" });
  });

  it("unknown card", () => {
    expect(resolveTransaction({ ...tx, card_number_raw: "1" }, ctx)).toMatchObject({
      card_id: null, employee_id: null, vehicle_id: null, resolution: "no_card", price_id: "b2", net_amount: 111.81,
    });
  });

  it("no holder", () => expect(resolveTransaction({ ...tx, occurred_at: "2025-12-01T10:00:00Z", occurred_local: "2025-12-01T11:00" }, { ...ctx, handovers: [] }).resolution).toBe("no_holder"));

  it("no vehicle", () => {
    // Закрепление popa с известным началом 01.09 — на 20.07 машины у держателя нет.
    // Цена null: 20.07 не покрыта таблицей цен.
    const c = { ...ctx, assignments: ctx.assignments.map((a) => (a.employee_id === "popa" ? { ...a, start_known: true } : a)) };
    const r = resolveTransaction({ ...tx, occurred_at: "2026-07-20T15:16:00Z", occurred_local: "2026-07-20T17:16" }, c);
    expect(r).toMatchObject({ card_id: "c1", employee_id: "popa", vehicle_id: null, resolution: "no_vehicle", price_id: null, net_price: null, net_amount: null });
  });

  it("start_known=false assignment counts from the beginning of time", () => {
    const c = { ...ctx, handovers: [{ card_id: "c1", action: "issued" as const, employee_id: "popa", occurred_on: "2026-01-01", created_at: "2026-01-01T09:00:00Z" }] };
    expect(resolveTransaction({ ...tx, occurred_at: "2026-03-01T10:00:00Z", occurred_local: "2026-03-01T11:00" }, c).vehicle_id).toBe("v2001");
  });

  it("start_known=false still ends at released_at", () => {
    const c = {
      ...ctx,
      handovers: [{ card_id: "c1", action: "issued" as const, employee_id: "popa", occurred_on: "2026-01-01", created_at: "2026-01-01T09:00:00Z" }],
      assignments: [{ employee_id: "popa", vehicle_id: "v2001", assigned_at: "2026-09-01T00:00:00Z", released_at: "2026-09-10T00:00:00Z", start_known: false }],
    };
    expect(resolveTransaction({ ...tx, occurred_at: "2026-09-10T00:00:00Z", occurred_local: "2026-09-10T02:00" }, c).resolution).toBe("no_vehicle");
    expect(resolveTransaction({ ...tx, occurred_at: "2026-09-09T23:59:00Z", occurred_local: "2026-09-10T01:59" }, c).vehicle_id).toBe("v2001");
  });

  it("assignment interval: assigned_at inclusive, released_at exclusive", () => {
    const c = {
      ...ctx,
      assignments: [
        { employee_id: "ionescu", vehicle_id: "vA", assigned_at: "2026-08-01T00:00:00Z", released_at: "2026-08-20T15:16:00Z", start_known: true },
        { employee_id: "ionescu", vehicle_id: "vB", assigned_at: "2026-08-20T15:16:00Z", released_at: null, start_known: true },
      ],
    };
    expect(resolveTransaction(tx, c).vehicle_id).toBe("vB");
  });

  it("compares instants, not strings: offset-formatted timestamps", () => {
    const c = {
      ...ctx,
      // 17:16+02:00 == 15:16Z: закрепление начинается ровно в момент заправки.
      assignments: [{ employee_id: "ionescu", vehicle_id: "vOff", assigned_at: "2026-08-20T17:16:00+02:00", released_at: null, start_known: true }],
    };
    expect(resolveTransaction(tx, c).vehicle_id).toBe("vOff");
    // 17:17+02:00 == 15:17Z — позже заправки; строковое сравнение сочло бы «17» > «15» тоже, проверим обратный случай.
    const later = { ...ctx, assignments: [{ employee_id: "ionescu", vehicle_id: "vOff", assigned_at: "2026-08-20T17:17:00+02:00", released_at: null, start_known: true }] };
    expect(resolveTransaction(tx, later).resolution).toBe("no_vehicle");
    // Строкой «2026-08-20T16:00:00+02:00» < «2026-08-20T15:16:00Z» ложно, а по времени это 14:00Z — раньше заправки.
    const earlier = { ...ctx, assignments: [{ employee_id: "ionescu", vehicle_id: "vEarly", assigned_at: "2026-08-20T16:00:00+02:00", released_at: null, start_known: true }] };
    expect(resolveTransaction(tx, earlier).vehicle_id).toBe("vEarly");
  });

  it("several matching assignments: the latest assigned_at wins", () => {
    const c = {
      ...ctx,
      assignments: [
        { employee_id: "ionescu", vehicle_id: "vNew", assigned_at: "2026-08-10T00:00:00Z", released_at: null, start_known: true },
        { employee_id: "ionescu", vehicle_id: "vOld", assigned_at: "2026-08-01T00:00:00Z", released_at: null, start_known: true },
      ],
    };
    expect(resolveTransaction(tx, c).vehicle_id).toBe("vNew");
  });

  it("override wins", () => {
    const r = resolveTransaction({ ...tx, vehicle_override_id: "vX" }, ctx);
    expect(r).toMatchObject({ vehicle_id: "vX", resolution: "override", employee_id: "ionescu", card_id: "c1", price_id: "b2" });
  });

  it("override on an unknown card is kept, price still computed", () => {
    const r = resolveTransaction({ ...tx, card_number_raw: "999", vehicle_override_id: "vX" }, ctx);
    expect(r).toEqual({ card_id: null, employee_id: null, vehicle_id: "vX", resolution: "override", price_id: "b2", net_price: 1.7719, net_amount: 111.81 });
  });

  it("known assignment history beats a start_known=false row; legacy row only as fallback", () => {
    const c = {
      ...ctx,
      assignments: [
        { employee_id: "ionescu", vehicle_id: "vLegacyB", assigned_at: "2026-09-16T00:00:00Z", released_at: null, start_known: false },
        { employee_id: "ionescu", vehicle_id: "vKnownA", assigned_at: "2026-08-01T00:00:00Z", released_at: "2026-09-05T00:00:00Z", start_known: true },
      ],
    };
    expect(resolveTransaction(tx, c).vehicle_id).toBe("vKnownA");
    expect(resolveTransaction({ ...tx, occurred_at: "2026-09-10T10:00:00Z", occurred_local: "2026-09-10T12:00" }, c).vehicle_id).toBe("vLegacyB");
  });

  it("equal assigned_at: vehicle_id ascending breaks the tie", () => {
    const c = {
      ...ctx,
      assignments: [
        { employee_id: "ionescu", vehicle_id: "vZ", assigned_at: "2026-08-01T00:00:00Z", released_at: null, start_known: true },
        { employee_id: "ionescu", vehicle_id: "vA", assigned_at: "2026-08-01T02:00:00+02:00", released_at: null, start_known: true },
      ],
    };
    expect(resolveTransaction(tx, c).vehicle_id).toBe("vA");
  });

  it("archived cards: created_at compared as instants, not text", () => {
    const c = {
      ...ctx,
      handovers: [],
      cards: [
        // Текстом «2025-06-01T01:00:00+02:00» > «2025-05-31T23:30:00Z», по времени это 23:00Z — раньше.
        { id: "a-offset", provider: "Hoyer", card_number: "482682", status: "archived" as const, created_at: "2025-06-01T01:00:00+02:00" },
        { id: "a-utc", provider: "Hoyer", card_number: "482682", status: "archived" as const, created_at: "2025-05-31T23:30:00Z" },
      ],
    };
    expect(resolveTransaction(tx, c).card_id).toBe("a-utc");
  });

  it("override without holder keeps employee null", () => {
    const r = resolveTransaction({ ...tx, vehicle_override_id: "vX" }, { ...ctx, handovers: [] });
    expect(r).toMatchObject({ vehicle_id: "vX", resolution: "override", employee_id: null, card_id: "c1" });
  });

  it("prefers active card over archived duplicate", () => expect(resolveTransaction(tx, ctx).card_id).toBe("c1"));

  it("non-archived card regardless of array order", () => {
    expect(resolveTransaction(tx, { ...ctx, cards: [...ctx.cards].reverse() }).card_id).toBe("c1");
  });

  it("only archived cards: the most recently created one", () => {
    const c = {
      ...ctx,
      handovers: [],
      cards: [
        { id: "a-old", provider: "Hoyer", card_number: "482682", status: "archived" as const, created_at: "2024-01-01T00:00:00Z" },
        { id: "a-new", provider: "Hoyer", card_number: "482682", status: "archived" as const, created_at: "2025-06-01T00:00:00Z" },
        { id: "a-mid", provider: "Hoyer", card_number: "482682", status: "archived" as const, created_at: "2025-01-01T00:00:00Z" },
      ],
    };
    expect(resolveTransaction(tx, c).card_id).toBe("a-new");
  });

  it("blocked card is still a non-archived card", () => {
    const c = { ...ctx, cards: [{ ...ctx.cards[1] }, { ...ctx.cards[0], status: "blocked" as const }] };
    expect(resolveTransaction(tx, c).card_id).toBe("c1");
  });

  it("card of another provider with the same number is not picked", () => {
    const c = { ...ctx, cards: [{ ...ctx.cards[0], id: "dkv-card", provider: "DKV" }] };
    expect(resolveTransaction(tx, c)).toMatchObject({ card_id: null, resolution: "no_card" });
    const both = { ...ctx, cards: [{ ...ctx.cards[0], id: "dkv-card", provider: "dkv" }, ...ctx.cards] };
    expect(resolveTransaction(tx, both).card_id).toBe("c1");
  });

  it("provider matches case-insensitively: «Hoyer» card for a «hoyer» transaction", () => {
    const c = { ...ctx, cards: [{ ...ctx.cards[0], provider: "Hoyer" }] };
    expect(resolveTransaction({ ...tx, provider: "hoyer" }, c).card_id).toBe("c1");
  });

  it("net amount rounds to cents", () => {
    expect(resolveTransaction({ ...tx, liters: 46.34 }, ctx).net_amount).toBe(82.11);
  });

  it("price of another provider is not used", () => {
    const c = {
      ...ctx,
      prices: [{ id: "x1", provider: "dkv", product: "diesel" as const, valid_from: "2026-08-01", valid_to: "2026-08-31", station_id: null, net_price: 1.5 }],
    };
    expect(resolveTransaction(tx, c)).toMatchObject({ price_id: null, net_price: null, net_amount: null, resolution: "resolved" });
  });

  it("station price of the same provider beats base price", () => {
    const c = {
      ...ctx,
      prices: [
        ...ctx.prices,
        { id: "st-dkv", provider: "dkv", product: "diesel" as const, valid_from: "2026-08-16", valid_to: "2026-08-31", station_id: "s1", net_price: 1.1 },
        { id: "st", provider: "hoyer", product: "diesel" as const, valid_from: "2026-08-16", valid_to: "2026-08-31", station_id: "s1", net_price: 1.72 },
      ],
    };
    expect(resolveTransaction({ ...tx, liters: 50 }, c)).toMatchObject({ price_id: "st", net_price: 1.72, net_amount: 86 });
  });

  it("price date is the local date of the transaction", () => {
    // 00:30 по Берлину 16.08 = 22:30 UTC 15.08 — цена второй половины месяца.
    const r = resolveTransaction({ ...tx, occurred_at: "2026-08-15T22:30:00Z", occurred_local: "2026-08-16T00:30" }, ctx);
    expect(r.price_id).toBe("b2");
  });
});

// Второе правило поиска карты (07.10, `cardByDocLabel`). Счёт Hoyer печатает
// «Karte: 482856  2642290», и фирма завела карты как раз под вторым значением.
describe("карта по второму значению документа", () => {
  const issued = (card_id: string, employee_id: string, occurred_on: string) =>
    ({ card_id, action: "issued" as const, employee_id, occurred_on, created_at: `${occurred_on}T09:00:00Z` });
  const returned = (card_id: string, employee_id: string, occurred_on: string) =>
    ({ card_id, action: "returned" as const, employee_id, occurred_on, created_at: `${occurred_on}T09:00:00Z` });
  const byLabel = { ...tx, card_number_raw: "482856", card_label_raw: "2642290" };
  const firm2 = (cards: ResolveContext["cards"], handovers: ResolveContext["handovers"]): ResolveContext =>
    ({ ...ctx, cards, handovers });

  it("номер не нашёл карту — находит второе значение, дальше та же цепочка", () => {
    const c = firm2(
      [{ id: "k1", provider: "Hoyer", card_number: "2642290", status: "active", created_at: "2026-01-01T00:00:00Z" }],
      [issued("k1", "ionescu", "2026-01-01")],
    );
    expect(resolveTransaction(byLabel, c)).toMatchObject({ card_id: "k1", employee_id: "ionescu", vehicle_id: "v2002", resolution: "resolved" });
  });

  it("номер всегда главнее второго значения", () => {
    const c = firm2(
      [
        { id: "byNumber", provider: "Hoyer", card_number: "482856", status: "active", created_at: "2026-01-01T00:00:00Z" },
        { id: "byLabel", provider: "Hoyer", card_number: "2642290", status: "active", created_at: "2026-02-01T00:00:00Z" },
      ],
      [issued("byNumber", "ionescu", "2026-01-01"), issued("byLabel", "popa", "2026-01-01")],
    );
    expect(resolveTransaction(byLabel, c).card_id).toBe("byNumber");
  });

  it("архивная карта по номеру главнее живой по второму значению — как и раньше, номер решает", () => {
    const c = firm2(
      [
        { id: "old", provider: "Hoyer", card_number: "482856", status: "archived", created_at: "2025-01-01T00:00:00Z" },
        { id: "byLabel", provider: "Hoyer", card_number: "2642290", status: "active", created_at: "2026-02-01T00:00:00Z" },
      ],
      [],
    );
    expect(resolveTransaction(byLabel, c).card_id).toBe("old");
  });

  it("фирма, у которой карта находится по номеру, второго правила не замечает", () => {
    // Первая фирма: «Karte: 482682  KURIER 2», карта заведена под 482682.
    const r = resolveTransaction({ ...tx, card_label_raw: "KURIER 2" }, ctx);
    expect(r).toEqual(resolveTransaction(tx, ctx));
  });

  it("с полем «метка» карты второе значение НЕ сравнивается — только с номером", () => {
    // У карты нет поля label в контексте резолвера намеренно; проверяем, что «KURIER 2»
    // не находит карту, у которой такой номер не заведён.
    const r = resolveTransaction({ ...tx, card_number_raw: "999999", card_label_raw: "KURIER 2" }, ctx);
    expect(r.resolution).toBe("no_card");
  });

  it("пустое второе значение второго правила не запускает", () => {
    const c = firm2([{ id: "blank", provider: "Hoyer", card_number: "", status: "active", created_at: "2026-01-01T00:00:00Z" }], []);
    expect(resolveTransaction({ ...byLabel, card_label_raw: "  " }, c).resolution).toBe("no_card");
    expect(resolveTransaction({ ...byLabel, card_label_raw: null }, c).resolution).toBe("no_card");
  });

  it("второе значение — только карты провайдера заправки", () => {
    const c = firm2([{ id: "aral", provider: "Aral", card_number: "2642290", status: "active", created_at: "2026-01-01T00:00:00Z" }], []);
    expect(resolveTransaction(byLabel, c).resolution).toBe("no_card");
  });

  // Карту заменили, второе значение перешло на новую, старая — в архиве. Заправки старой
  // не должны уехать к новой (и наоборот): решает журнал — чья карта была на руках.
  it("две карты под одним вторым значением — решает журнал передач на день заправки", () => {
    const c = firm2(
      [
        { id: "lost", provider: "Hoyer", card_number: "2642290", status: "archived", created_at: "2026-01-01T00:00:00Z" },
        { id: "new", provider: "Hoyer", card_number: "2642290", status: "active", created_at: "2026-08-15T00:00:00Z" },
      ],
      [issued("lost", "ionescu", "2026-01-01"), returned("lost", "ionescu", "2026-08-14"), issued("new", "ionescu", "2026-08-15")],
    );
    const before = { ...byLabel, occurred_at: "2026-08-10T10:00:00Z", occurred_local: "2026-08-10T12:00" };
    expect(resolveTransaction(before, c).card_id).toBe("lost");
    expect(resolveTransaction(byLabel, c).card_id).toBe("new");
  });

  it("две карты под одним вторым значением, журнал не решает — карты нет, а не угадывание", () => {
    const c = firm2(
      [
        { id: "a", provider: "Hoyer", card_number: "2642290", status: "archived", created_at: "2026-01-01T00:00:00Z" },
        { id: "b", provider: "Hoyer", card_number: "2642290", status: "active", created_at: "2026-08-15T00:00:00Z" },
      ],
      [],
    );
    expect(resolveTransaction(byLabel, c)).toMatchObject({ card_id: null, resolution: "no_card" });
  });
});

describe("multiplyLitersByPrice", () => {
  it("63.1 × 1.7719 = 111.80689 → 111.81", () => expect(multiplyLitersByPrice(63.1, 1.7719)).toBe(111.81));
  it("46.34 × 1.7719 = 82.109846 → 82.11", () => expect(multiplyLitersByPrice(46.34, 1.7719)).toBe(82.11));
  it("50 × 1.72 = 86.00", () => expect(multiplyLitersByPrice(50, 1.72)).toBe(86));
  it("0.5 × 1.7150 = 0.8575 → 0.86 (half away from zero)", () => expect(multiplyLitersByPrice(0.5, 1.715)).toBe(0.86));
  it("negative (storno) rounds half away from zero", () => expect(multiplyLitersByPrice(-0.5, 1.715)).toBe(-0.86));
  it("exact half-cent is not lost to float noise: 1.01 × 0.5 = 0.505 → 0.51", () => expect(multiplyLitersByPrice(1.01, 0.5)).toBe(0.51));
  it("zero", () => expect(multiplyLitersByPrice(0, 1.7719)).toBe(0));
});
