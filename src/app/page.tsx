// Корень сайта текста не отдаёт: лендинг живёт на шести языковых адресах
// (`/de`, `/ru`, …; спек 2026-11-24-site-locale-urls), а «/» перенаправляет на
// язык посетителя. Перенаправление делает `proxy.ts` — до похода в Auth; эта
// страница — запасной выход с тем же правилом на случай запроса мимо него
// (не GET/HEAD) и чтобы у «/» был маршрут, а не 404.
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { landingRedirectPath } from "@/lib/landing/paths";

export default async function RootPage() {
  const [store, requestHeaders] = await Promise.all([cookies(), headers()]);
  redirect(
    landingRedirectPath({
      cookieLocale: store.get("kepwise-locale")?.value,
      acceptLanguage: requestHeaders.get("accept-language"),
    }),
  );
}
