import { describe, expect, it } from "vitest";
import {
  markerSignature,
  LONG_SILENCE_HOURS,
  MOVING_SILENCE_MIN,
  ageMinutes,
  assignVehicles,
  buildMapData,
  plateKey,
  pointChip,
  pointLook,
  pointState,
  type MapVehicle,
  type StoredPosition,
} from "./map";

const NOW = new Date("2026-09-24T12:00:00Z");

const row = (over: Partial<StoredPosition> = {}): StoredPosition => ({
  external_id: "veh_1",
  plate: "B-KEP 1011",
  vehicle_id: "v1",
  lat: 52.53,
  lon: 13.4,
  course_deg: null,
  speed_kmh: null,
  ignition: false,
  moving: false,
  fixed_at: "2026-09-24T11:55:00Z",
  ...over,
});

const veh = (over: Partial<MapVehicle> = {}): MapVehicle => ({
  id: "v1",
  plate_number: "B-KEP 1011",
  fleet_number: "B-07",
  driver_name: "Ion Popescu",
  ...over,
});

describe("ключ номера", () => {
  it("один номер, напечатанный по-разному, — одна машина", () => {
    // Немецкий номер печатают и с дефисом, и с пробелом, и слитно.
    const keys = ["B-KEP 1011", "B KEP 1011", "bkep1011", " B-KEP-1011 "].map(plateKey);
    expect(new Set(keys).size).toBe(1);
  });

  it("пустой номер ключом не становится", () => {
    expect(plateKey("")).toBe("");
    expect(plateKey(null)).toBe("");
  });
});

describe("возраст замера", () => {
  it("считается в минутах от времени ЗАМЕРА", () => {
    expect(ageMinutes("2026-09-24T11:30:00Z", NOW)).toBe(30);
  });

  it("нет времени или мусор вместо него — возраста нет", () => {
    expect(ageMinutes(null, NOW)).toBeNull();
    expect(ageMinutes("вчера", NOW)).toBeNull();
  });

  it("часы устройства ушли вперёд — это «только что», а не будущее", () => {
    expect(ageMinutes("2026-09-24T12:30:00Z", NOW)).toBe(0);
  });
});

describe("состояние точки — по конфигу трекера", () => {
  it("едет и замер свежий — едет", () => {
    expect(pointState({ moving: true, ignition: true, speed_kmh: 40 }, 3)).toBe("moving");
  });

  it("едущая машина замолчала дольше порога — нет связи, а не «едет вечно»", () => {
    // Трекер в движении пишет раз в минуту; десять минут тишины — он замолчал.
    expect(pointState({ moving: true, ignition: true, speed_kmh: 40 }, MOVING_SILENCE_MIN + 1)).toBe("stale");
  });

  it("зажигание выключено — стоит, сколько бы ни прошло", () => {
    // На стоянке трекер не пишет по замыслу: ночь на базе — это «стоит с 22:40»,
    // а не «нет связи» у всего парка к утру.
    expect(pointState({ moving: false, ignition: false, speed_kmh: 0 }, 60 * 9)).toBe("parked");
    expect(pointState({ moving: null, ignition: false, speed_kmh: null }, 60 * 30)).toBe("parked");
  });

  it("мотор работает, машина стоит — стоит; но молчать с включённым мотором нельзя", () => {
    expect(pointState({ moving: false, ignition: true, speed_kmh: 0 }, 2)).toBe("parked");
    expect(pointState({ moving: false, ignition: true, speed_kmh: 0 }, MOVING_SILENCE_MIN + 1)).toBe("stale");
  });

  it("провайдер не судит о движении — по скорости, только при включённом зажигании", () => {
    // Скорость не отличает едущую машину от лежащей в кузове эвакуатора.
    expect(pointState({ moving: null, ignition: true, speed_kmh: 40 }, 2)).toBe("moving");
    expect(pointState({ moving: null, ignition: null, speed_kmh: 40 }, 2)).toBe("parked");
  });

  it("нет времени замера — нет связи", () => {
    expect(pointState({ moving: false, ignition: false, speed_kmh: 0 }, null)).toBe("stale");
  });
});

describe("сшивка при записи", () => {
  it("точка достаётся машине с тем же ключом номера", () => {
    const got = assignVehicles([{ externalId: "veh_1", plate: "B KEP 1011", at: null }], [{ id: "v1", plate_number: "B-KEP 1011" }]);
    expect(got.get("veh_1")).toBe("v1");
  });

  it("две машины парка на один номер — не сшиваем ни одну", () => {
    // Карта не знает, которая; угадать значило бы послать водителя не туда.
    const got = assignVehicles(
      [{ externalId: "veh_1", plate: "B-KEP 1011", at: null }],
      [{ id: "v1", plate_number: "B-KEP 1011" }, { id: "v2", plate_number: "B KEP 1011" }],
    );
    expect(got.get("veh_1")).toBeNull();
  });

  it("две точки провайдера на один номер — машине достаётся свежая", () => {
    const got = assignVehicles(
      [
        { externalId: "veh_old", plate: "B-KEP 1011", at: "2026-09-20T10:00:00Z" },
        { externalId: "veh_new", plate: "B-KEP 1011", at: "2026-09-24T11:55:00Z" },
      ],
      [{ id: "v1", plate_number: "B-KEP 1011" }],
    );
    expect(got.get("veh_new")).toBe("v1");
    expect(got.get("veh_old")).toBeNull();
  });
});

describe("сшивка при чтении", () => {
  it("свой номер и водитель подставляются к точке", () => {
    const { points } = buildMapData([row({ plate: "B KEP 1011" })], [veh()], NOW);
    expect(points[0].vehicleId).toBe("v1");
    expect(points[0].plate).toBe("B-KEP 1011"); // наш вид записи, не чужой
    expect(points[0].driverName).toBe("Ion Popescu");
    expect(points[0].fleetNumber).toBe("B-07");
    expect(points[0].unmatched).toBeNull();
  });

  it("точка на неизвестный номер не теряется, а помечается — и почему", () => {
    // Машина есть в телематике, но не заведена у нас — молча прятать нельзя.
    const { points, unknownCount } = buildMapData([row({ plate: "B-XXX 1", vehicle_id: null })], [veh()], NOW);
    expect(unknownCount).toBe(1);
    expect(points[0].unmatched).toBe("unknown");
    expect(points[0].driverName).toBeNull();
  });

  it("дубль номера в парке: обе машины без точки, точка — с причиной", () => {
    const data = buildMapData(
      [row({ vehicle_id: null })],
      [veh(), veh({ id: "v2", plate_number: "B KEP 1011", fleet_number: "B-08" })],
      NOW,
    );
    expect(data.points[0].unmatched).toBe("fleet_dup");
    expect(data.withoutPosition.map((w) => w.reason)).toEqual(["fleet_dup", "fleet_dup"]);
  });

  it("дубль у провайдера: несвежая точка помечена, свежая — машина", () => {
    const data = buildMapData(
      [
        row({ external_id: "veh_new", vehicle_id: "v1" }),
        row({ external_id: "veh_old", vehicle_id: null, fixed_at: "2026-09-20T10:00:00Z" }),
      ],
      [veh()],
      NOW,
    );
    const old = data.points.find((p) => p.externalId === "veh_old")!;
    expect(old.unmatched).toBe("provider_dup");
    expect(data.points.find((p) => p.externalId === "veh_new")!.vehicleId).toBe("v1");
  });

  it("машины без точки перечислены отдельно, а не пропадают", () => {
    const { withoutPosition } = buildMapData([row()], [veh(), veh({ id: "v2", plate_number: "B-KEP 2022", fleet_number: "B-09" })], NOW);
    expect(withoutPosition.map((w) => w.vehicle.id)).toEqual(["v2"]);
    expect(withoutPosition[0].reason).toBe("none");
  });

  it("пустая телематика — пустая карта и весь парк без точек", () => {
    const { points, withoutPosition } = buildMapData([], [veh()], NOW);
    expect(points).toEqual([]);
    expect(withoutPosition).toHaveLength(1);
  });

  it("замер старше 72 ч помечен мягко, состояние при этом «стоит»", () => {
    const { points } = buildMapData([row({ fixed_at: "2026-09-21T10:00:00Z" })], [veh()], NOW);
    expect(points[0].state).toBe("parked");
    expect(points[0].silentLong).toBe(true);
    expect(LONG_SILENCE_HOURS).toBe(72);
  });

  it("стоит пять суток, но трекер отмечается раз в час — «стоит с …», не «давно без данных» (конфиг v5, 04.10)", () => {
    const { points } = buildMapData(
      [row({ fixed_at: "2026-09-20T10:00:00Z", last_update_at: "2026-09-25T09:30:00Z", ignition: false, moving: false })],
      [veh()],
      NOW,
    );
    expect(points[0].silentLong).toBe(false);
    expect(points[0].at).toBe("2026-09-20T10:00:00Z"); // «стоит с» — момент остановки
    expect(pointLook(points[0])).toBe("parked");
  });

  it("последняя отметка тоже старше 72 ч — «давно без данных»", () => {
    const { points } = buildMapData(
      [row({ fixed_at: "2026-09-20T10:00:00Z", last_update_at: "2026-09-21T10:00:00Z", ignition: false, moving: false })],
      [veh()],
      NOW,
    );
    expect(points[0].silentLong).toBe(true);
  });

  it("стоянка на выходные (50 ч) — ещё «стоит», не «давно без данных» (решение 28.09)", () => {
    const { points } = buildMapData([row({ fixed_at: "2026-09-22T10:00:00Z", ignition: false, moving: false })], [veh()], NOW);
    expect(points[0].silentLong).toBe(false);
    expect(pointLook(points[0])).toBe("parked");
    expect(pointChip(points[0])).toBe("parked");
  });

  it("точка на номер архивной машины — «в архиве», а не «проверь номер»; в «без трекера» архив не считается", () => {
    const data = buildMapData([row({ vehicle_id: null, plate: "B-KEP 1011" })], [veh({ is_archived: true })], NOW);
    expect(data.points[0].unmatched).toBe("archived");
    expect(data.points[0].vehicleId).toBeNull();
    expect(data.withoutPosition).toEqual([]);
  });

  it("порядок: свои раньше чужих; едущие, стоящие, без связи; внутри — по номеру парка", () => {
    const data = buildMapData(
      [
        row({ external_id: "veh_x", plate: "B-ZZ 9", vehicle_id: null, moving: true, ignition: true }),
        row({ external_id: "veh_3", plate: "B-C 3", vehicle_id: "c", moving: true, ignition: true, fixed_at: "2026-09-24T11:00:00Z" }),
        row({ external_id: "veh_2", plate: "B-B 2", vehicle_id: "b" }),
        row({ external_id: "veh_1", plate: "B-A 1", vehicle_id: "a", moving: true, ignition: true }),
      ],
      [
        veh({ id: "a", plate_number: "B-A 1", fleet_number: "B-10" }),
        veh({ id: "b", plate_number: "B-B 2", fleet_number: "B-02" }),
        veh({ id: "c", plate_number: "B-C 3", fleet_number: "B-03" }),
      ],
      NOW,
    );
    expect(data.points.map((p) => [p.externalId, p.state])).toEqual([
      ["veh_1", "moving"],
      ["veh_2", "parked"],
      ["veh_3", "stale"],
      ["veh_x", "moving"],
    ]);
  });

  it("номера парка сравниваются по-человечески: B-2 раньше B-10", () => {
    const data = buildMapData(
      [row({ external_id: "veh_1", vehicle_id: "a", plate: "B-A 1" }), row({ external_id: "veh_2", vehicle_id: "b", plate: "B-B 2" })],
      [veh({ id: "a", plate_number: "B-A 1", fleet_number: "B-10" }), veh({ id: "b", plate_number: "B-B 2", fleet_number: "B-2" })],
      NOW,
    );
    expect(data.points.map((p) => p.fleetNumber)).toEqual(["B-2", "B-10"]);
  });
});

// Аудит 27.09: минутное обновление пересоздавало все маркеры парка.
describe("подпись маркера — пересоздаём только изменившийся вид", () => {
  const base = { state: "parked" as const, unmatched: null, fleetNumber: "12", plate: "B-KW 1", courseDeg: 90 };
  it("новые координаты и курс стоящей машины — вид тот же, маркер только переезжает", () => {
    expect(markerSignature({ ...base, courseDeg: 180 }, false)).toBe(markerSignature(base, false));
  });
  it("смена состояния, выбора, подписи или курса едущей — новый вид", () => {
    const s = markerSignature(base, false);
    expect(markerSignature({ ...base, state: "moving" }, false)).not.toBe(s);
    expect(markerSignature(base, true)).not.toBe(s);
    expect(markerSignature({ ...base, fleetNumber: "13" }, false)).not.toBe(s);
    const moving = { ...base, state: "moving" as const };
    expect(markerSignature({ ...moving, courseDeg: 10 }, false)).not.toBe(markerSignature(moving, false));
  });
  // 254: фото водителя на метке. Ключ вида — путь; подписанная ссылка в подпись не входит.
  it("фото водителя появилось, сменилось или убрано — новый вид; без фото подпись прежняя", () => {
    const s = markerSignature(base, false);
    expect(markerSignature({ ...base, driverPhotoPath: null }, false)).toBe(s);
    const withPhoto = markerSignature({ ...base, driverPhotoPath: "o/employees/e1/a.jpg" }, false);
    expect(withPhoto).not.toBe(s);
    expect(markerSignature({ ...base, driverPhotoPath: "o/employees/e1/b.jpg" }, false)).not.toBe(withPhoto);
  });
  it("у несопоставленной точки фото в вид не входит — метка всегда с номером", () => {
    const u = { ...base, unmatched: "unknown" as const };
    expect(markerSignature({ ...u, driverPhotoPath: "o/employees/e1/a.jpg" }, false)).toBe(markerSignature(u, false));
  });
});

describe("фото водителя в точке карты (254)", () => {
  it("путь и ссылка доходят до точки только вместе", () => {
    const both = buildMapData([row()], [veh({ driver_photo_path: "o/employees/e1/a.jpg", driver_photo_url: "https://x/a.jpg" })], NOW);
    expect(both.points[0].driverPhotoPath).toBe("o/employees/e1/a.jpg");
    expect(both.points[0].driverPhotoUrl).toBe("https://x/a.jpg");
    // Путь не прошёл сверку папки и ссылки нет — метка с номером, а не битая картинка.
    const unsigned = buildMapData([row()], [veh({ driver_photo_path: "o/employees/e1/a.jpg", driver_photo_url: null })], NOW);
    expect(unsigned.points[0].driverPhotoPath).toBeNull();
    expect(unsigned.points[0].driverPhotoUrl).toBeNull();
  });
  it("парк без фото — точка как раньше", () => {
    const none = buildMapData([row()], [veh()], NOW);
    expect(none.points[0].driverPhotoPath).toBeNull();
  });
});

// Решение владельца 28.09: «нет связи» клиент не видит. Молчащий трекер на
// стоянке — «стоит», замолчавший в поездке или давно — серое «нет свежих данных».
describe("вид точки и чип списка — без «нет связи»", () => {
  it("стоянка с выключенным зажиганием — «стоит», сколько бы ни молчал до 72 ч", () => {
    expect(pointLook({ state: pointState({ moving: false, ignition: false, speed_kmh: 0 }, 600), silentLong: false })).toBe("parked");
  });
  it("замолчал в поездке — «нет свежих данных», но в чипе «Стоят», а не отдельной бедой", () => {
    const p = { state: pointState({ moving: true, ignition: true, speed_kmh: 40 }, MOVING_SILENCE_MIN + 1), silentLong: false };
    expect(pointLook(p)).toBe("quiet");
    expect(pointChip(p)).toBe("parked");
  });
  it("старше 72 ч — «нет свежих данных» и чип «Давно без данных», даже на честной стоянке", () => {
    const p = { state: "parked" as const, silentLong: true };
    expect(pointLook(p)).toBe("quiet");
    expect(pointChip(p)).toBe("long");
  });
  it("едет — едет", () => {
    expect(pointLook({ state: "moving", silentLong: false })).toBe("moving");
    expect(pointChip({ state: "moving", silentLong: false })).toBe("moving");
  });
  it("маркер перерисовывается, когда стоящая машина переходит в «давно без данных»", () => {
    const base = { state: "parked" as const, unmatched: null, fleetNumber: "12", plate: "B-KW 1", courseDeg: 90 };
    expect(markerSignature({ ...base, silentLong: true }, false)).not.toBe(markerSignature({ ...base, silentLong: false }, false));
  });
});
