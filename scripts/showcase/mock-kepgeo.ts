// scripts/showcase/mock-kepgeo.ts — подставной провайдер KEPgeo на время съёмки.
//
// Зачем: точки машин карта читает из своей таблицы (их кладёт слой «витрина»), а ЗОНЫ —
// «депо», «мастерская», «дом» — приложение каждый раз спрашивает у провайдера (`GET /v1/zones`).
// Настоящего провайдера у витринной фирмы нет и быть не должно: её машины выдуманы. Без
// ответа карта рисуется без мест, и кадр теряет половину смысла («где стоит машина»).
//
// Сервер слушает только 127.0.0.1 и отвечает ровно на то, что экран карты читает сам;
// команды машинам (блокировка, обновление) он не принимает — на кадре их никто не жмёт.
// Адрес попадает в подключение фирмы (`telematics_connections.config.baseUrl`) из слоя.
import { createServer, type Server } from "node:http";

export const MOCK_KEPGEO_PORT = Number(process.env.SHOWCASE_KEPGEO_PORT ?? 4599);
export const MOCK_KEPGEO_URL = `http://127.0.0.1:${MOCK_KEPGEO_PORT}`;

/**
 * Места фирмы. id — те же, что слой кладёт в `kepgeo_zone_kinds` (вид места).
 *
 * Всё в одном районе (Шпандау, ~4 км с севера на юг): на таком охвате карта рисует место
 * кругом с подписью «значок · имя · число машин», а не одним значком (порог —
 * ZONE_LABEL_COMPACT_SPAN_DEG). Разбросай места по всему Берлину — и на кадре останутся
 * безымянные значки, по которым не понять, что машина стоит «в депо» или «на парковке».
 */
export const SHOWCASE_ZONES = [
  // Имя короткое: строка списка «место · с какого времени · водитель» у стоящей со вчера машины
  // длиннее на день недели («seit Di 16:42», по-турецки «Sal 16:42 itibarıyla»), и с «Depot
  // Berlin-Spandau», а по-турецки и с «Depot Spandau», фамилия уезжала на вторую строку.
  { id: "z-depot", name: "Depot", kind: "depot", lat: 52.5352, lon: 13.199, radiusM: 220 },
  { id: "z-workshop", name: "Werkstatt Haselhorst", kind: "workshop", lat: 52.5438, lon: 13.2262, radiusM: 150 },
  { id: "z-office", name: "Büro Gewerbestraße", kind: "office", lat: 52.5392, lon: 13.2108, radiusM: 90 },
  { id: "z-parking", name: "Parkplatz Staaken", kind: "parking", lat: 52.5306, lon: 13.1812, radiusM: 170 },
  // Stresow, восточнее Хафеля: рядом с парковкой Staaken (52.5228, 13.1846) значок «дома»
  // ложился на подпись соседней машины — на кадре стора от 10.11 «B DT 2011» читалось наполовину.
  { id: "z-home-demir", name: "Zuhause Demir", kind: "home", lat: 52.5285, lon: 13.2175, radiusM: 110 },
  { id: "z-home-sahin", name: "Zuhause Şahin", kind: "home", lat: 52.5474, lon: 13.1868, radiusM: 110 },
] as const;

/** Запустить подставного провайдера; `close()` — остановить. Порт занят — значит, уже запущен другим прогоном. */
export async function startMockKepgeo(): Promise<{ close: () => Promise<void> }> {
  const server: Server = createServer((req, res) => {
    const path = (req.url ?? "").split("?")[0];
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (req.method !== "GET") return json(405, { error: "showcase-mock: read only" });
    if (path === "/v1/zones") {
      return json(200, { zones: SHOWCASE_ZONES.map((z) => ({ id: z.id, name: z.name, lat: z.lat, lon: z.lon, radiusM: z.radiusM, vehicleIds: [] })) });
    }
    if (path === "/v1/schedules") return json(200, { schedules: [] });
    if (path === "/v1/events") return json(200, { events: [] });
    if (path.startsWith("/v1/summary")) return json(200, { vehicles: [], days: [] });
    if (/^\/v1\/vehicles\/[^/]+\/shares$/.test(path)) return json(200, { shares: [] });
    return json(404, { error: "showcase-mock: not found" });
  });
  await new Promise<void>((ok, fail) => {
    server.once("error", fail);
    server.listen(MOCK_KEPGEO_PORT, "127.0.0.1", () => ok());
  });
  return { close: () => new Promise<void>((ok) => server.close(() => ok())) };
}
