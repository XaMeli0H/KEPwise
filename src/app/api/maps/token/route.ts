// GET /api/maps/token — токен Apple MapKit JS для карт KEPwise (КЕПгео, место
// аварии). MapKit зовёт его сам: при старте карты и когда прежний истёк.
//
// Только вошедшему человеку: бесплатный лимит Apple — на весь аккаунт
// разработчика, и раздавать токены анониму незачем. Модуль не проверяем —
// карта стоит в разных разделах, а право на сами данные проверяют их страницы.
//
// `origin` в токене — адрес страницы, с которой пришёл запрос (запрос
// той же страницы, поэтому это её хост): прод, превью Vercel и localhost
// работают без списка адресов, а токен с чужого сайта Apple не примет.
import { getSessionContext } from "@/lib/auth/session";
import { mapkitKeyFromEnv, signMapkitToken } from "@/lib/maps/mapkit-token";

export async function GET(req: Request) {
  const session = await getSessionContext();
  if (!session) return Response.json({ error: "unauthorized" }, { status: 401 });
  const key = mapkitKeyFromEnv();
  if (!key) {
    console.error("[maps/token] APPLE_MAPKIT_* не заданы — карта не загрузится");
    return Response.json({ error: "not_configured" }, { status: 503 });
  }
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? new URL(req.url).host;
  const proto = req.headers.get("x-forwarded-proto") ?? new URL(req.url).protocol.replace(":", "");
  const token = signMapkitToken(key, `${proto}://${host}`);
  return new Response(token, { headers: { "content-type": "text/plain", "cache-control": "no-store" } });
}
