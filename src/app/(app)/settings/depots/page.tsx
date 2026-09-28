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
  // Счёт головой (`count: "exact", head: true`), а не строками: PostgREST отдаёт не
  // больше 1000 строк, и у крупной фирмы счётчик упирался в потолок (OPS L20). Без
  // права видеть машины/людей RLS вернул бы ноль — вместо вранья «0» показываем «—».
  const seesVehicles = isAdmin(session) || hasModuleAccess(session, "fleet");
  const seesEmployees = isAdmin(session) || hasModuleAccess(session, "hr") || hasModuleAccess(session, "fleet");
  const counted = await Promise.all(
    ids.map(async (id) => {
      const [v, e] = await Promise.all([
        seesVehicles
          ? supabase.from("vehicles").select("id", { count: "exact", head: true }).eq("organization_id", id).eq("is_archived", false)
          : Promise.resolve({ count: null }),
        seesEmployees
          ? supabase.from("employees").select("id", { count: "exact", head: true }).eq("organization_id", id).is("archived_at", null)
          : Promise.resolve({ count: null }),
      ]);
      return [id, { vehicles: v.count ?? null, employees: e.count ?? null }] as const;
    }),
  );
  const counts = new Map(counted);
  // Община площадки (210) — в DepotInfo сессии её нет, читаем здесь.
  const { data: sites } = await supabase.from("organizations").select("id, gemeinde").in("id", ids);
  const gemeindeOf = new Map(((sites ?? []) as { id: string; gemeinde: string | null }[]).map((s) => [s.id, s.gemeinde ?? ""]));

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
            vehicles: counts.get(d.id)?.vehicles ?? null,
            employees: counts.get(d.id)?.employees ?? null,
            gemeinde: gemeindeOf.get(d.id) ?? "",
          }))}
          activeId={session.organization.id}
        />
      </fieldset>
    </div>
  );
}
