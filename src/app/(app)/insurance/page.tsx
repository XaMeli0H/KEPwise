import Link from "next/link";
import { homePath } from "@/lib/auth/home";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { canEditModule, getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { Button } from "@/components/ui/button";
import { AppIcon } from "@/components/ui/app-icon";
import { PolicyForm } from "@/components/insurance/policy-form";
import { FocusScreen } from "@/components/ui/focus-screen";
import { PolicyRow } from "@/components/insurance/policy-row";
import type { InsurancePolicy } from "@/types/database";

// Реестр страховок: и полисы фирмы, и автомобильные — в одном месте.
// Заводят здесь, а карточка машины показывает подходящий полис ссылкой.
export default async function InsurancePage({
  searchParams,
}: {
  searchParams: Promise<{ add?: string; vehicle?: string }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "insurance")) redirect(homePath(session));

  const sp = await searchParams;
  const locale = resolveLocale(session.profile?.locale);
  // Без `isAdmin ||`: canEditModule уже включает админа И гейт подписки. С обходом
  // кнопки оставались активными в режиме только чтения, а отказ гарда говорил
  // администратору «обратись к администратору».
  const canEdit = canEditModule(session, "insurance");
  const orgId = session.organization.id;
  const supabase = await createClient();

  const [{ data: policies }, { data: vehicles }] = await Promise.all([
    supabase
      .from("insurance_policies")
      .select("*")
      .eq("organization_id", orgId)
      .order("scope")
      .order("kind"),
    supabase
      .from("vehicles")
      .select("id, plate_number, fleet_number")
      .eq("organization_id", orgId)
      .eq("is_archived", false)
      .order("plate_number"),
  ]);

  const rows = (policies as InsurancePolicy[] | null) ?? [];
  const plateById = new Map(
    (vehicles ?? []).map((v) => [v.id, `${v.fleet_number} · ${v.plate_number}`]),
  );

  // В реестре — полисы фирмы и флотский (12.09). Полисы отдельных машин
  // живут в карточке машины; здесь они свёрнуты внизу, чтобы заведённые
  // раньше не стали недостижимыми.
  const groups = [
    { scope: "company" as const, titleKey: "insScopeCompany" },
    { scope: "fleet" as const, titleKey: "insScopeFleet" },
  ];
  const vehicleRows = rows.filter((p) => p.scope === "vehicle");
  // Полис машины заводят из её карточки: ?add=1&vehicle=<id> предвыбирает машину.
  const defaultVehicleId = sp.vehicle && (vehicles ?? []).some((v) => v.id === sp.vehicle) ? sp.vehicle : null;

  // Новый полис — отдельным экраном: список остаётся на своей странице, а после
  // сохранения форма сама возвращает к нему (PolicyForm уходит на /insurance).
  if (canEdit && sp.add) {
    return (
      <FocusScreen
        title={t(locale, "insAddPolicy")}
      >
        <PolicyForm
          locale={locale}
          vehicles={(vehicles ?? []).map((v) => ({
            id: v.id,
            label: `${v.fleet_number} · ${v.plate_number}`,
          }))}
          defaultVehicleId={defaultVehicleId}
        />
      </FocusScreen>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold">{t(locale, "insTitle")}</h1>
          <p className="text-sm text-muted-foreground">{t(locale, "insSubtitle")}</p>
        </div>
        {canEdit && (
          <Link href="/insurance?add=1">
            <Button className="px-3">＋ {t(locale, "insAddPolicy")}</Button>
          </Link>
        )}
      </div>

      {rows.length === 0 && (
        <p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground shadow-sm">
          {t(locale, "insNone")}
        </p>
      )}

      {groups.map((g) => {
        const list = rows.filter((p) => p.scope === g.scope);
        if (!list.length) return null;
        return (
          <section key={g.scope} className="space-y-2">
            <p className="flex items-center gap-2 px-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              <AppIcon name={g.scope === "company" ? "shield" : "truck"} className="size-3.5" />
              {t(locale, g.titleKey)}
            </p>
            {list.map((p) => (
              <PolicyRow
                key={p.id}
                policy={p}
                vehicleLabel={p.vehicle_id ? (plateById.get(p.vehicle_id) ?? null) : null}
                locale={locale}
              />
            ))}
          </section>
        );
      })}

      {vehicleRows.length > 0 && (
        <details className="group rounded-2xl bg-card p-4 shadow-sm">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium [&::-webkit-details-marker]:hidden">
            {tFormat(locale, "insVehiclePolicies", { n: vehicleRows.length })}
            <span className="text-xs text-muted-foreground transition group-open:rotate-90">›</span>
          </summary>
          <div className="mt-3 space-y-2">
            {vehicleRows.map((p) => (
              <PolicyRow
                key={p.id}
                policy={p}
                vehicleLabel={p.vehicle_id ? (plateById.get(p.vehicle_id) ?? null) : null}
                locale={locale}
              />
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
