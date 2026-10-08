// «Выбери локацию» (07.10). Сюда proxy уводит из «Все локации» со страницы,
// которая работает по одной локации (`allScopePathAllowed`), с `next` — куда
// человек шёл. Кнопки депо ведут в `/locations/open` — ОБЫЧНЫМИ ссылками `<a>`,
// не `<Link>`: переход в депо — GET с побочным эффектом, и предзагрузка
// переключила бы локацию молча.
//
// Сессия метку не признаёт (депо стало одно, сняли право) — страница сама куку
// снять не может (в рендере Next это запрещено), поэтому уводит на
// `/locations/pick/reset`: тот снимает метку и ведёт на `next`. Ровно один
// лишний переход, без петли proxy ↔ pick.

import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { depotLabel } from "@/lib/auth/active-org";
import { locationsOpenHref, scopeTarget } from "@/lib/auth/scope";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { AppIcon } from "@/components/ui/app-icon";

export default async function LocationsPickPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  const { next } = await searchParams;
  // Чужой адрес или служебный `/locations/*` — как будто `next` не было: домой по правам.
  const to = scopeTarget(typeof next === "string" ? next : null, homePath(session));
  if (!session.scope?.all) redirect(`/locations/pick/reset?next=${encodeURIComponent(to)}`);

  const locale = resolveLocale(session.profile?.locale);
  const head = t(locale, "depotHead");
  return (
    <div className="space-y-3">
      <div>
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t(locale, "allLocTitle")}</p>
        <h1 className="text-xl font-semibold">{t(locale, "allLocPickTitle")}</h1>
        <p className="text-sm text-muted-foreground">{t(locale, "allLocPickHint")}</p>
      </div>
      {session.depots.map((d) => (
        <a
          key={d.id}
          href={locationsOpenHref(d.id, to)}
          className="flex items-center gap-3 rounded-2xl bg-card p-4 shadow-sm transition-transform duration-100 active:scale-[0.99]"
        >
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent/15 text-accent">
            <AppIcon name="map" className="size-5" />
          </span>
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{depotLabel(d, head)}</span>
          <AppIcon name="chevron" className="size-4 -rotate-90 text-muted-foreground" />
        </a>
      ))}
    </div>
  );
}
