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
//  2. Отдаёт позиции, статус и отпечаток состава (спек 2026-10-16 speed, § 5.5).
//     Экран переставляет метки и пилюлю свежести сам, без `router.refresh()`;
//     полный рендер страницы — только когда сменился состав (машины, водители,
//     фото) или подписанным ссылкам фото осталось жить меньше 10 минут
//     (`needsFullRefresh`). Фото — путём: ссылки подписывает страница.
//     `orgId` и `scope` — в какой организации и области собраны точки: экран,
//     собранный в другой (сменили фирму или «Все локации» в соседней вкладке),
//     ответ не показывает.
//
// Гард — как у страницы: право «KEPgeo» и флаг платформы фирмы. Платформенный
// аккаунт зрителем не считается (presence он не пишет — как `/api/track`), но
// отпечаток получает. Отметка пишется под сессией человека (RLS: своя строка).
import { canEditModule, getSessionContext, hasModuleAccess } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { KEPGEO_PRESENCE_PATH, freshnessStamp, liveRequestIsActive } from "@/lib/telematics/positions-cadence";
import { kepgeoFlagRead, readKepgeoLive, readKepgeoStatus } from "@/lib/telematics/positions-query";
import type { KepgeoLiveResponse } from "@/lib/telematics/kepgeo-live";
import { isAllScope, scopeOrgIds } from "@/lib/auth/scope";

export async function GET(req: Request) {
  const session = await getSessionContext();
  if (!session?.organization) return Response.json({ error: "unauthorized" }, { status: 401 });
  if (!hasModuleAccess(session, "kepgeo")) return Response.json({ error: "forbidden" }, { status: 403 });
  const connOrgId = session.company?.id ?? session.organization.id;
  const org = session.organization;
  // Текст провайдера — тому же, кому его показывает страница (держатель
  // «Телематика: изменять»): статус ответа заменяет на экране статус рендера.
  const withMessage = canEditModule(session, "telematics");
  // Флаг платформы, статус и точки — одной волной: точки читаются под RLS
  // человека, статус — узко; при выключенном флаге ответ всё равно 403, и
  // прочитанное никуда не уходит. Отметка зрителя — только после флага.
  const [enabled, status, live] = await Promise.all([
    kepgeoFlagRead(connOrgId),
    readKepgeoStatus(connOrgId, withMessage),
    // Те же организации, что у страницы: в «Hauptstandort» — все депо с правом «KEPgeo».
    readKepgeoLive(org, undefined, scopeOrgIds(session, "kepgeo")),
  ]);
  // Сбой базы — не «выключено»: 403 освободил бы карту и увёл со страницы;
  // 503 экран просто пропускает до следующего опроса.
  if (enabled === "error") return Response.json({ error: "unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  if (!enabled) return Response.json({ error: "forbidden" }, { status: 403 });

  const params = new URL(req.url).searchParams;
  const device = params.get("device") === "phone" ? "phone" : "desktop";
  if (!session.isPlatformAdmin && liveRequestIsActive(params)) {
    await markViewer(session.userId, org.id, connOrgId, device);
  }
  const body: KepgeoLiveResponse = {
    stamp: freshnessStamp(status),
    syncedAt: status.syncedAt,
    orgId: org.id,
    scope: isAllScope(session) ? "all" : "org",
    points: live.points,
    status,
    compositionSig: live.compositionSig,
  };
  return Response.json(body, { headers: { "Cache-Control": "no-store" } });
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
