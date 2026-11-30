import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { requestHost } from "@/lib/auth/admin-host";
import { getSessionContext } from "@/lib/auth/session";

/**
 * Вход в приложение (30.11, решение владельца №261). Сюда ведут вход по умолчанию,
 * установленное приложение (manifest `start_url`) и оболочки iOS/Windows; страница
 * только решает, куда сажать человека, — `homePath`: «Сотрудники» при праве
 * «Персонал», иначе первый раздел, на который право есть. Не вошедшего proxy уже
 * отправил на /login?next=/start.
 */
export default async function StartPage() {
  const session = await getSessionContext();
  if (!session) redirect("/login");
  redirect(homePath(session, requestHost(await headers())));
}
