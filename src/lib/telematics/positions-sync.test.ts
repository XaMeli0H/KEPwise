import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildPositionRows, canStartNextOrg, carryKnownRelay, inList, keepStopMoment, metersBetween, SAME_PLACE_M, type PrevPoint, rotateTargets, rowsByOrg, SWEEP_FUNCTION_LIMIT_MS, SWEEP_ORG_HEADROOM_MS, sweepTargets, syncOrgPositions } from "./positions-sync";
import { positionsCronFailed } from "./positions-cron";
import { KEPGEO_TIMEOUT_MS } from "./kepgeo";
import type { TelematicsPosition } from "./types";

// Поддельная база и драйвер — только для теста гонки с отключением (внизу);
// чистые функции выше их не трогают.
const db = vi.hoisted(() => ({
  conn: null as null | { provider: string; enabled: boolean; config: object },
  org: null as null | { kepgeo_enabled: boolean },
  positions: [] as { organization_id: string; external_id: string }[],
  /** Что «сделает платформа», пока синк ждёт ответа провайдера. */
  duringFetch: (() => {}) as () => void,
}));

vi.mock("@/lib/supabase/admin", () => {
  type Filter = [string, string, unknown];
  const matches = (row: Record<string, unknown>, filters: Filter[]) =>
    filters.every(([op, k, v]) => {
      if (op === "eq") return row[k] === v;
      if (op === "in") return (v as unknown[]).includes(row[k]);
      const list = [...String(v).matchAll(/"([^"]*)"/g)].map((m) => m[1]);
      return !list.includes(row[k] as string);
    });
  const run = (table: string, op: string, payload: unknown, filters: Filter[]) => {
    if (table === "telematics_connections") {
      if (op === "update" && db.conn) Object.assign(db.conn, payload);
      return { data: db.conn, error: null };
    }
    if (table === "organizations") return { data: db.org, error: null };
    if (table === "vehicles") return { data: [], error: null };
    if (op === "upsert") {
      const rows = payload as { organization_id: string; external_id: string }[];
      for (const r of rows) {
        db.positions = db.positions.filter((p) => !(p.organization_id === r.organization_id && p.external_id === r.external_id));
        db.positions.push(r);
      }
      return { data: rows.map((_, i) => ({ id: String(i) })), error: null };
    }
    if (op === "delete") {
      const gone = db.positions.filter((p) => matches(p, filters));
      db.positions = db.positions.filter((p) => !matches(p, filters));
      return { data: gone.map((_, i) => ({ id: String(i) })), error: null };
    }
    return { data: db.positions.filter((p) => matches(p, filters)), error: null };
  };
  const from = (table: string) => {
    let op = "select";
    let payload: unknown = null;
    const filters: Filter[] = [];
    const b = {
      select: () => b,
      eq: (k: string, v: unknown) => (filters.push(["eq", k, v]), b),
      in: (k: string, v: unknown) => (filters.push(["in", k, v]), b),
      not: (k: string, _o: string, v: unknown) => (filters.push(["notin", k, v]), b),
      update: (p: unknown) => ((op = "update"), (payload = p), b),
      upsert: (p: unknown) => ((op = "upsert"), (payload = p), b),
      delete: () => ((op = "delete"), b),
      maybeSingle: () => Promise.resolve(run(table, op, payload, filters)),
      then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
        Promise.resolve(run(table, op, payload, filters)).then(res, rej),
    };
    return b;
  };
  return { createAdminClient: () => ({ from, rpc: async () => ({ data: [], error: null }) }) };
});

vi.mock("./sync-server", () => ({
  parseCreds: async () => ({ apiKey: "k" }),
  trimMessage: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));

vi.mock("./driver", () => ({
  createDriver: () => ({
    getPositions: async () => {
      db.duringFetch();
      return [{ externalId: "veh_1", plate: "B-KEP 1011", lat: 52.5, lon: 13.4, at: "2026-09-25T09:59:00Z" }];
    },
  }),
}));

const AT = new Date("2026-09-25T10:00:00Z");
const pos = (over: Partial<TelematicsPosition> = {}): TelematicsPosition => ({
  externalId: "veh_1",
  plate: "B-KEP 1011",
  lat: 52.5,
  lon: 13.4,
  at: "2026-09-25T09:59:00Z",
  ...over,
});

describe("строки точек к записи", () => {
  it("сшитая точка ложится в организацию своей машины — депо видит своё", () => {
    const rows = buildPositionRows([pos()], [{ id: "v1", plate_number: "B KEP 1011", organization_id: "depot-a" }], "company", AT);
    expect(rows[0].vehicle_id).toBe("v1");
    expect(rows[0].organization_id).toBe("depot-a");
  });

  it("несшитая точка остаётся у организации подключения — и не теряется", () => {
    const rows = buildPositionRows([pos({ plate: "B-XX 1" })], [{ id: "v1", plate_number: "B-KEP 1011", organization_id: "depot-a" }], "company", AT);
    expect(rows[0].vehicle_id).toBeNull();
    expect(rows[0].organization_id).toBe("company");
  });

  it("«не знаем» от провайдера становится null, а не false", () => {
    // ignition=false значит «стоит», а его отсутствие — «не судим»: слить их
    // значило бы объявлять стоящей машину, о которой ничего не известно.
    const rows = buildPositionRows([pos()], [], "company", AT);
    expect(rows[0].ignition).toBeNull();
    expect(rows[0].moving).toBeNull();
    expect(rows[0].course_deg).toBeNull();
    expect(rows[0].speed_kmh).toBeNull();
    expect(rows[0].fetched_at).toBe(AT.toISOString());
  });

  it("два трекера на один номер: машина у свежего, второй — без машины", () => {
    const rows = buildPositionRows(
      [pos({ externalId: "old", at: "2026-09-20T00:00:00Z" }), pos({ externalId: "new" })],
      [{ id: "v1", plate_number: "B-KEP 1011", organization_id: "company" }],
      "company",
      AT,
    );
    expect(rows.find((r) => r.external_id === "new")!.vehicle_id).toBe("v1");
    expect(rows.find((r) => r.external_id === "old")!.vehicle_id).toBeNull();
  });
});

describe("данные шины CAN в строке точки (184)", () => {
  it("can — объект или null в КАЖДОЙ строке: пакетный upsert не решает за нас", () => {
    const rows = buildPositionRows([pos({ can: { rpm: 800 } }), pos()], [], "company", AT);
    expect(rows[0].can).toEqual({ rpm: 800 });
    expect(rows[1]).toHaveProperty("can", null);
  });
});

describe("телеметрия в строке точки (183)", () => {
  it("поля провайдера ложатся в колонки; чего нет — null, а не false и не ноль", () => {
    const [row] = buildPositionRows(
      [pos({ relay: true, powerV: 12.8, fuelPercent: 63.5, charging: false, online: true, lastUpdate: "2026-09-25T09:59:30Z", odometerKm: 187075.6, blockedByScheduleAt: "2026-09-24T20:00:00Z" })],
      [],
      "company",
      AT,
    );
    expect(row.relay).toBe(true);
    expect(row.power_v).toBe(12.8);
    expect(row.fuel_percent).toBe(63.5);
    expect(row.charge_percent).toBeNull();
    expect(row.charging).toBe(false);
    expect(row.online).toBe(true);
    expect(row.last_update_at).toBe("2026-09-25T09:59:30Z");
    // Колонка integer: CAN отдаёт дробные километры, округляем.
    expect(row.odometer_km).toBe(187076);
    expect(row.blocked_by_schedule_at).toBe("2026-09-24T20:00:00Z");
  });

  it("точка без телеметрии — все девять колонок null: «не знаем» отличимо от «выключено»", () => {
    const [row] = buildPositionRows([pos()], [], "company", AT);
    expect(row.relay).toBeNull();
    expect(row.power_v).toBeNull();
    expect(row.fuel_percent).toBeNull();
    expect(row.charge_percent).toBeNull();
    expect(row.charging).toBeNull();
    expect(row.online).toBeNull();
    expect(row.last_update_at).toBeNull();
    expect(row.odometer_km).toBeNull();
    expect(row.blocked_by_schedule_at).toBeNull();
  });
});

describe("кого обходит крон точек", () => {
  const conns = [{ organization_id: "a" }, { organization_id: "b" }, { organization_id: "c" }];

  it("подключение без флага платформы — фирма выключена, не тянем (180)", () => {
    expect(sweepTargets(conns, new Set(["a", "c"]), new Set())).toEqual(["a", "c"]);
  });

  it("read_only закрывает и фирму с флагом", () => {
    expect(sweepTargets(conns, new Set(["a", "b"]), new Set(["b"]))).toEqual(["a"]);
  });

  it("пустой набор флагов — никого", () => {
    expect(sweepTargets(conns, new Set(), new Set())).toEqual([]);
  });
});

describe("чистка после записи", () => {
  it("список для not.in — в кавычках, кавычка внутри экранирована", () => {
    expect(inList(["veh_1", 'a"b'])).toBe('("veh_1","a\\"b")');
  });

  it("строки группируются по организации — переезд между депо чистится по группе", () => {
    const g = rowsByOrg([
      { organization_id: "a", external_id: "1" },
      { organization_id: "b", external_id: "2" },
      { organization_id: "a", external_id: "3" },
    ]);
    expect([...g.entries()]).toEqual([["a", ["1", "3"]], ["b", ["2"]]]);
  });
});

describe("гонка синка с отключением фирмы", () => {
  beforeEach(() => {
    db.conn = { provider: "kepgeo", enabled: true, config: {} };
    db.org = { kepgeo_enabled: true };
    db.positions = [];
    db.duringFetch = () => {};
  });

  // «Отвязать» и «Отключить» гасят подключение, снимают флаг и стирают точки
  // (`disableLocally`), пока синк ждёт ответа KEPgeo. Без повторной проверки
  // upsert вернул бы точки выключенной фирме, и крон их больше не тронул бы.
  const platformDisables = () => {
    db.conn!.enabled = false;
    db.positions = [];
    db.org!.kepgeo_enabled = false;
  };

  it("фирма включена — точки записаны", async () => {
    const r = await syncOrgPositions("company");
    expect(r.ok).toBe(true);
    expect(db.positions).toHaveLength(1);
  });

  it("платформа отключила фирму во время запроса — записанное стёрто, синк «disabled»", async () => {
    db.duringFetch = platformDisables;
    const r = await syncOrgPositions("company");
    expect(r).toEqual({ ok: false, written: 0, message: "disabled" });
    expect(db.positions).toEqual([]);
  });

  it("снят только флаг платформы (kepgeo_enabled) — тоже стёрто", async () => {
    db.duringFetch = () => {
      db.org!.kepgeo_enabled = false;
    };
    const r = await syncOrgPositions("company");
    expect(r.message).toBe("disabled");
    expect(db.positions).toEqual([]);
  });
});

// Аудит 27.09, M1: трекер прислал пакет без io179 — провайдер «не знает» реле.
// Раньше крон затирал известное «заблокирована» на null, и лист машины прятал
// «Разблокировать». Последнее известное состояние не стирается молчанием.
describe("реле: «не знаю» не стирает известное", () => {
  const prev = new Map([["veh_1", { relay: true, blocked_by_schedule_at: "2026-09-24T20:00:00Z" }]]);

  it("провайдер молчит о реле — остаётся прежнее «заблокирована» с пометкой графика", () => {
    const [row] = carryKnownRelay(buildPositionRows([pos()], [], "company", AT), prev);
    expect(row.relay).toBe(true);
    expect(row.blocked_by_schedule_at).toBe("2026-09-24T20:00:00Z");
  });

  it("провайдер знает реле — его ответ сильнее прежнего", () => {
    const [row] = carryKnownRelay(buildPositionRows([pos({ relay: false })], [], "company", AT), prev);
    expect(row.relay).toBe(false);
    expect(row.blocked_by_schedule_at).toBeNull();
  });

  it("прежнего нет — честное null", () => {
    const [row] = carryKnownRelay(buildPositionRows([pos()], [], "company", AT), new Map());
    expect(row.relay).toBeNull();
  });

  it("синк целиком: строка с relay=true переживает точку без реле", async () => {
    db.conn = { provider: "kepgeo", enabled: true, config: {} };
    db.org = { kepgeo_enabled: true };
    db.duringFetch = () => {};
    db.positions = [{ organization_id: "company", external_id: "veh_1", relay: true, blocked_by_schedule_at: null } as never];
    const r = await syncOrgPositions("company");
    expect(r.ok).toBe(true);
    expect((db.positions[0] as unknown as { relay: boolean | null }).relay).toBe(true);
  });
});

// 04.10: с конфига FMC150 v5 стоящая машина отмечается раз в час. Отметка не
// должна сдвигать «стоит с …» на карте — момент остановки остаётся прежним.
describe("стоянка: часовая отметка не стирает момент остановки", () => {
  const STOP = "2026-09-25T06:00:00Z";
  const parkedPrev = (over: Partial<PrevPoint> = {}): Map<string, PrevPoint> =>
    new Map([["veh_1", { lat: 52.5, lon: 13.4, course_deg: 90, fixed_at: STOP, ignition: false, moving: false, ...over }]]);
  const beat = (over: Partial<TelematicsPosition> = {}) =>
    buildPositionRows([pos({ lat: 52.5003, lon: 13.4002, ignition: false, moving: false, powerV: 12.6, lastUpdate: "2026-09-25T09:59:30Z", ...over })], [], "company", AT);

  it("стояла и стоит на том же месте — время, координаты и курс прежние, показания и отметка свежие", () => {
    const [row] = keepStopMoment(beat(), parkedPrev());
    expect(row.fixed_at).toBe(STOP);
    expect([row.lat, row.lon, row.course_deg]).toEqual([52.5, 13.4, 90]);
    expect(row.power_v).toBe(12.6);
    expect(row.last_update_at).toBe("2026-09-25T09:59:30Z");
  });

  it("провайдер не прислал lastUpdate — отметкой служит время нового замера", () => {
    const [row] = keepStopMoment(beat({ lastUpdate: undefined }), parkedPrev());
    expect(row.fixed_at).toBe(STOP);
    expect(row.last_update_at).toBe("2026-09-25T09:59:00Z");
  });

  it("завели мотор или поехали — строка как пришла", () => {
    expect(keepStopMoment(beat({ ignition: true }), parkedPrev())[0].fixed_at).toBe("2026-09-25T09:59:00Z");
    expect(keepStopMoment(beat({ moving: true, ignition: true }), parkedPrev())[0].fixed_at).toBe("2026-09-25T09:59:00Z");
  });

  it("до этого ехала — новая стоянка начинается с нового замера", () => {
    expect(keepStopMoment(beat(), parkedPrev({ moving: true, ignition: true }))[0].fixed_at).toBe("2026-09-25T09:59:00Z");
  });

  it("увезли эвакуатором (дальше радиуса) — новое место и новое время", () => {
    const [row] = keepStopMoment(beat({ lat: 52.52, lon: 13.4 }), parkedPrev());
    expect(row.fixed_at).toBe("2026-09-25T09:59:00Z");
    expect(row.lat).toBe(52.52);
  });

  it("прежней строки нет или прежний замер новее пришедшего — строка как пришла", () => {
    expect(keepStopMoment(beat(), new Map())[0].fixed_at).toBe("2026-09-25T09:59:00Z");
    expect(keepStopMoment(beat(), parkedPrev({ fixed_at: "2026-09-25T10:30:00Z" }))[0].fixed_at).toBe("2026-09-25T09:59:00Z");
  });

  it("радиус: дрожание GPS в десятки метров — то же место, 150 м — граница", () => {
    expect(metersBetween({ lat: 52.5, lon: 13.4 }, { lat: 52.5003, lon: 13.4002 })).toBeLessThan(50);
    expect(metersBetween({ lat: 52.5, lon: 13.4 }, { lat: 52.502, lon: 13.4 })).toBeGreaterThan(SAME_PLACE_M);
  });

  it("синк целиком: прежняя стоянка в базе переживает часовую отметку", async () => {
    db.conn = { provider: "kepgeo", enabled: true, config: {} };
    db.org = { kepgeo_enabled: true };
    db.duringFetch = () => {};
    db.positions = [
      { organization_id: "company", external_id: "veh_1", lat: 52.5, lon: 13.4, course_deg: null, fixed_at: STOP, ignition: false, moving: false } as never,
    ];
    const r = await syncOrgPositions("company");
    expect(r.ok).toBe(true);
    expect((db.positions[0] as unknown as { fixed_at: string }).fixed_at).toBe(STOP);
  });
});

// Аудит 27.09, L6: бюджет — перед КАЖДОЙ фирмой и с запасом на её худший
// запрос; порядок сдвигается по минуте, чтобы хвост списка не голодал.
describe("бюджет и порядок минутного крона", () => {
  it("запас на фирму — не меньше таймаута драйвера", () => {
    expect(SWEEP_ORG_HEADROOM_MS).toBeGreaterThanOrEqual(KEPGEO_TIMEOUT_MS);
  });

  it("фирму начинаем, только если она успеет до лимита функции", () => {
    expect(canStartNextOrg(0)).toBe(true);
    expect(canStartNextOrg(SWEEP_FUNCTION_LIMIT_MS - SWEEP_ORG_HEADROOM_MS)).toBe(true);
    expect(canStartNextOrg(SWEEP_FUNCTION_LIMIT_MS - SWEEP_ORG_HEADROOM_MS + 1)).toBe(false);
    // Старое правило «> 45 с» пускало фирму на 44-й секунде — она не успевала.
    expect(canStartNextOrg(44_000)).toBe(false);
  });

  it("каждая фирма раз в N минут оказывается первой", () => {
    const ids = ["c", "a", "b"];
    const firsts = new Set([0, 1, 2].map((m) => rotateTargets(ids, new Date(Date.UTC(2026, 8, 27, 10, m)))[0]));
    expect(firsts).toEqual(new Set(["a", "b", "c"]));
    // Сдвиг не теряет и не дублирует фирм.
    expect(rotateTargets(ids, new Date(Date.UTC(2026, 8, 27, 10, 7))).sort()).toEqual(["a", "b", "c"]);
  });

  it("сбой прогона — упавшая или пропущенная фирма", () => {
    expect(positionsCronFailed({ errors: 0, skipped: 0 })).toBe(false);
    expect(positionsCronFailed({ errors: 1, skipped: 0 })).toBe(true);
    expect(positionsCronFailed({ errors: 0, skipped: 2 })).toBe(true);
  });
});
