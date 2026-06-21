import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, hasModuleAccess } from "@/lib/auth/session";
import { VehicleCard } from "@/components/fleet/vehicle-card";
import { Button } from "@/components/ui/button";
import { t, resolveLocale } from "@/lib/i18n/messages";
import type { Employee, Vehicle, VehicleHealth } from "@/types/database";

export default async function FleetPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; health?: string }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!hasModuleAccess(session, "fleet") && session.membership?.role !== "admin") {
    redirect("/login");
  }

  const params = await searchParams;
  const locale = resolveLocale(session.profile?.locale);
  const supabase = await createClient();
  const orgId = session.organization.id;

  let vehiclesQuery = supabase
    .from("vehicles")
    .select("*")
    .eq("organization_id", orgId)
    .eq("is_archived", false)
    .order("fleet_number");

  if (params.q) {
    vehiclesQuery = vehiclesQuery.or(
      `fleet_number.ilike.%${params.q}%,plate_number.ilike.%${params.q}%`,
    );
  }

  const [{ data: vehicles }, { data: healthRows }, { data: employees }] = await Promise.all([
    vehiclesQuery,
    supabase.from("vehicle_health").select("*").eq("organization_id", orgId),
    supabase.from("employees").select("*").eq("organization_id", orgId).eq("is_active", true),
  ]);

  const healthMap = new Map(
    (healthRows as VehicleHealth[] | null)?.map((h) => [h.id, h]) ?? [],
  );
  const employeeMap = new Map(
    (employees as Employee[] | null)?.map((e) => [e.id, e.full_name]) ?? [],
  );

  const filtered = (vehicles as Vehicle[] | null)?.filter((v) => {
    if (!params.health) return true;
    const health = healthMap.get(v.id);
    return health?.health_status === params.health;
  });

  const counts = { green: 0, yellow: 0, red: 0 };
  for (const h of healthRows ?? []) {
    counts[h.health_status as keyof typeof counts]++;
  }

  return (
    <div>
      <div className="mb-4 flex items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">{t(locale, "fleet")}</h1>
        <Link href="/fleet/new">
          <Button>{t(locale, "addVehicle")}</Button>
        </Link>
      </div>

      <div className="mb-4 grid grid-cols-3 gap-2 text-center text-xs">
        {(["green", "yellow", "red"] as const).map((status) => {
          const active = params.health === status;
          // Toggle: clicking the active chip clears the filter; preserve search.
          const sp = new URLSearchParams();
          if (params.q) sp.set("q", params.q);
          if (!active) sp.set("health", status);
          const qs = sp.toString();
          return (
            <Link
              key={status}
              href={qs ? `/fleet?${qs}` : "/fleet"}
              aria-pressed={active}
              className={`rounded-xl p-3 shadow-sm ${
                active ? "bg-accent/15 ring-1 ring-accent" : "bg-card"
              }`}
            >
              <p className="font-semibold">{counts[status]}</p>
              <p className="text-muted-foreground">{t(locale, status)}</p>
            </Link>
          );
        })}
      </div>

      <form method="get" className="mb-4">
        <input
          name="q"
          defaultValue={params.q ?? ""}
          placeholder={t(locale, "search")}
          className="min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm"
        />
      </form>

      <div className="space-y-3">
        {filtered?.length ? (
          filtered.map((vehicle) => (
            <VehicleCard
              key={vehicle.id}
              vehicle={vehicle}
              health={healthMap.get(vehicle.id)}
              driverName={
                vehicle.assigned_employee_id
                  ? employeeMap.get(vehicle.assigned_employee_id)
                  : null
              }
              locale={locale}
            />
          ))
        ) : (
          <p className="rounded-2xl bg-card p-6 text-center text-sm text-muted-foreground">
            {t(locale, "noVehicles")}
          </p>
        )}
      </div>
    </div>
  );
}
