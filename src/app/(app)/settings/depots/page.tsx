// src/app/(app)/settings/depots/page.tsx — депо компании (127).
//
// Список площадок с числом машин и людей, создание и переименование. Только
// владелец и админы компании. Головная подписана «компания»: её имя — имя
// компании в актах и письмах, меняется в настройках компании.
import { redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { canEditModule, canWrite, getSessionContext, isAdmin, hasModuleAccess } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { DepotsForm } from "@/components/settings/depots-form";

export default async function DepotsPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if ((!isAdmin(session) && !hasModuleAccess(session, "depots")) || !session.company) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const readOnly = !canWrite(session);
  // Просмотр не открывает правку (B3): переключаться между локациями можно,
  // создавать и переименовывать — нет.
  const canEdit = !readOnly && canEditModule(session, "depots");
  const supabase = await createClient();
  const ids = session.depots.map((d) => d.id);

  // Счётчики — по RLS: админ компании член всех депо, поэтому видит их строки.
  const [{ data: vehicles }, { data: employees }] = await Promise.all([
    supabase.from("vehicles").select("organization_id").in("organization_id", ids).eq("is_archived", false),
    supabase.from("employees").select("organization_id").in("organization_id", ids).is("archived_at", null),
  ]);
  const count = (rows: { organization_id: string }[] | null) => {
    const m = new Map<string, number>();
    for (const r of rows ?? []) m.set(r.organization_id, (m.get(r.organization_id) ?? 0) + 1);
    return m;
  };
  const vCount = count(vehicles);
  const eCount = count(employees);

  return (
    <div>
      <h1 className="mb-1 text-xl font-semibold">{t(locale, "depots")}</h1>
      <p className="mb-4 text-sm text-muted-foreground">{t(locale, "depotsDesc")}</p>
      {readOnly && (
        <p className="mb-3 rounded-xl border border-red-500/45 bg-red-500/12 p-3 text-sm text-red-700 dark:text-red-300">
          {t(locale, "billingReadOnlyBanner")}
        </p>
      )}
      {!readOnly && !canEdit && (
        <p className="mb-3 text-sm text-muted-foreground">{t(locale, "errNoRightsHere")}</p>
      )}
      <fieldset disabled={readOnly} className="contents">
        <DepotsForm
          canEdit={canEdit}
          depots={session.depots.map((d) => ({
            ...d,
            vehicles: vCount.get(d.id) ?? 0,
            employees: eCount.get(d.id) ?? 0,
          }))}
          activeId={session.organization.id}
        />
      </fieldset>
    </div>
  );
}
