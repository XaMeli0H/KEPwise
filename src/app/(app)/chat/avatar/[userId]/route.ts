// GET /chat/avatar/<аккаунт>?v=<версия> — фото участника чата (17.10): фото из его
// карточки сотрудника. Постоянный адрес вместо подписанной ссылки в странице: чат
// держат открытым часами, а ссылка живёт час — фото пропадали бы посреди
// переписки. Здесь каждый раз свежая ссылка (из памяти процесса, пока ей жить
// дольше 15 минут) и переход на неё; браузер помнит переход 10 минут.
//
// Гард — как у страницы чата: участник компании или поддержка KEPwise в активной
// сессии. Чьё фото и почему служебным ключом — `lib/chat/avatars-server.ts`.
import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/auth/session";
import { chatAvatarRows } from "@/lib/chat/avatars-server";
import { employeePhotoSignedUrls } from "@/lib/personnel/sick-notes-server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function none(status: number) {
  return new NextResponse(null, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET(_request: Request, { params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  if (!UUID.test(userId)) return none(404);
  const session = await getSessionContext();
  if (!session?.organization) return none(401);
  const isSupport = !session.membership && session.observerMode && session.supportMode;
  if (!session.membership && !isSupport) return none(403);

  const row = (await chatAvatarRows(session.organization, [userId])).get(userId);
  if (!row) return none(404);
  const urls = await employeePhotoSignedUrls(session.organization, [{ id: row.employeeId, photo_path: row.photoPath }]);
  const url = urls.get(row.photoPath);
  if (!url) return none(404);
  const res = NextResponse.redirect(url, 302);
  res.headers.set("Cache-Control", "private, max-age=600");
  return res;
}
