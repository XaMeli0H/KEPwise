// POST /api/track — приём присутствия и событий журнала активности (спек
// 2026-09-13-admin-domain-analytics-design, «Сбор»).
//
// Пишем под сессией человека (RLS: своя строка presence, своя организация в
// usage_events); organization_id и company_id — из сессии, не из тела.
// Платформенный аккаунт — 204 без записи. Ошибка записи — console.error и всё
// равно 204: сбор статистики не должен ломать работу.
import { getSessionContext, isDemoSession } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { parseTrackBody, recordDbRoundtrip } from "@/lib/activity/track-server";

const noContent = () => new Response(null, { status: 204 });

export async function POST(req: Request) {
  const session = await getSessionContext();
  if (!session) return Response.json({ error: "unauthorized" }, { status: 401 });
  // Платформенный аккаунт — тишина в любом режиме, и без активной организации тоже.
  if (session.isPlatformAdmin) return noContent();
  if (!session.organization) return Response.json({ error: "unauthorized" }, { status: 401 });
  // Публичное демо (212): посетители — не клиенты. Присутствие и события в
  // статистику платформы не пишем (онлайн, пики, «Люди», «Компании» остаются
  // про живые фирмы); замеры скорости страниц — пишем: нагрузка есть нагрузка.
  const demo = isDemoSession(session);

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return Response.json({ error: "bad_request" }, { status: 400 });
  }
  const body = parseTrackBody(raw);
  if (!body) return Response.json({ error: "bad_request" }, { status: 400 });

  const organization_id = session.organization.id;
  const company_id = session.company?.id ?? organization_id;
  const user_id = session.userId;

  try {
    const supabase = await createClient();
    if (body.presence && !demo) {
      // Без .select(): читать presence может только платформа, а upsert с
      // returning=minimal политики чтения не требует. Время этого upsert — проба
      // круга «функция → база» под живой нагрузкой (131).
      const t0 = Date.now();
      const { error } = await supabase.from("presence").upsert(
        {
          user_id,
          organization_id,
          company_id,
          path: body.presence.path,
          device: body.presence.device,
          last_seen_at: new Date().toISOString(),
        },
        { onConflict: "user_id" },
      );
      if (error) console.error("[activity] presence upsert failed:", error.message);
      await recordDbRoundtrip(Date.now() - t0, !error);
      // След пинга — для пика онлайна и времени в приложении (131).
      const { error: sErr } = await supabase.from("presence_samples").insert({
        user_id,
        organization_id,
        company_id,
        device: body.presence.device,
        // Уход закрывает отрезок онлайна: время после него не считается (219).
        leaving: body.presence.leaving,
      });
      if (sErr) console.error("[activity] presence sample failed:", sErr.message);
    }
    if (body.perf.length) {
      const rows = body.perf.map((p) => ({
        organization_id,
        company_id,
        path: p.path,
        device: p.device,
        ttfb_ms: p.ttfb_ms,
        lcp_ms: p.lcp_ms,
        nav_ms: p.nav_ms,
      }));
      const { error } = await supabase.from("perf_samples").insert(rows);
      if (error) console.error("[activity] perf insert failed:", error.message);
    }
    if (body.events.length && !demo) {
      // Один INSERT на пачку: у всех строк ОДИН набор ключей (PostgREST
      // подставляет NULL, а не умолчание схемы, если ключа в строке нет).
      const rows = body.events.map((e) => ({
        organization_id,
        company_id,
        user_id,
        kind: e.kind,
        name: e.name,
        path: e.path,
        device: e.device,
        meta: e.meta ?? {},
      }));
      const { error } = await supabase.from("usage_events").insert(rows);
      if (error) console.error("[activity] events insert failed:", error.message);
    }
  } catch (e) {
    console.error("[activity] track failed:", e instanceof Error ? e.message : String(e));
  }
  return noContent();
}
