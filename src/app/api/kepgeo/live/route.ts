// GET /api/kepgeo/live — лёгкий опрос экрана KEPgeo раз в 30 с (пока вкладка
// видима). Делает две вещи:
//
//  1. Отмечает зрителя: строка `presence` человека получает путь `/kepgeo` и
//     «сейчас». По этим отметкам крон синкает фирму раз в 30 с, а не раз в 5
//     минут (`positions-cadence.ts`). Общий пинг активности ходит раз в 10
//     минут — для «кто сейчас в KEPgeo» он слишком редок. Отметка — только при
//     `active=1`: экран шлёт его, пока ввод человека моложе 10 минут (решение
//     владельца 28.09). Без него `presence` не трогаем — иначе забытая на ночь
//     вкладка держала бы человека «сейчас онлайн» и фирму на шаге 30 с.
//  2. Отдаёт отпечаток свежести: время последнего синка, ошибки и статус.
//     Экран перерисовывает карту (`router.refresh()`) только если отпечаток
//     изменился — полный рендер страницы раз в 30 с без новых точек был бы
//     пустой работой сервера.
//
// Гард — как у страницы: право «KEPgeo» и флаг платформы фирмы. Платформенный
// аккаунт зрителем не считается (presence он не пишет — как `/api/track`), но
// отпечаток получает. Отметка пишется под сессией человека (RLS: своя строка).
import { getSessionContext, hasModuleAccess } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { KEPGEO_PRESENCE_PATH, freshnessStamp, liveRequestIsActive } from "@/lib/telematics/positions-cadence";
import { kepgeoEnabledFor, readKepgeoStatus } from "@/lib/telematics/positions-query";

export async function GET(req: Request) {
  const session = await getSessionContext();
  if (!session?.organization) return Response.json({ error: "unauthorized" }, { status: 401 });
  if (!hasModuleAccess(session, "kepgeo")) return Response.json({ error: "forbidden" }, { status: 403 });
  const connOrgId = session.company?.id ?? session.organization.id;
  if (!(await kepgeoEnabledFor(connOrgId))) return Response.json({ error: "forbidden" }, { status: 403 });

  const params = new URL(req.url).searchParams;
  const device = params.get("device") === "phone" ? "phone" : "desktop";
  const viewer = !session.isPlatformAdmin && liveRequestIsActive(params);
  const [status] = await Promise.all([
    readKepgeoStatus(connOrgId, false),
    viewer ? markViewer(session.userId, session.organization.id, connOrgId, device) : Promise.resolve(),
  ]);
  return Response.json(
    { stamp: freshnessStamp(status), syncedAt: status.syncedAt },
    { headers: { "Cache-Control": "no-store" } },
  );
}

async function markViewer(userId: string, organizationId: string, companyId: string, device: "phone" | "desktop"): Promise<void> {
  try {
    const supabase = await createClient();
    const { error } = await supabase.from("presence").upsert(
      {
        user_id: userId,
        organization_id: organizationId,
        company_id: companyId,
        path: KEPGEO_PRESENCE_PATH,
        device,
        last_seen_at: new Date().toISOString(),
      },
      { onConflict: "user_id" },
    );
    // Не записалось — фирма просто останется на шаге 5 минут; экран не ломаем.
    if (error) console.error("[kepgeo/live] presence upsert failed:", error.message);
  } catch (e) {
    console.error("[kepgeo/live] presence upsert failed:", e);
  }
}
