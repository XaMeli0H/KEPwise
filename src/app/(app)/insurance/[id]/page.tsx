import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { canEditModule, getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getSignedUrls } from "@/lib/storage/client";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { insuranceKindInfo } from "@/lib/insurance/kinds";
import { currentPremium, premiumPerYear } from "@/lib/insurance/coverage";
import { PremiumHistory } from "@/components/insurance/premium-history";
import { PolicyFiles } from "@/components/insurance/policy-files";
import type { InsuranceFile, InsurancePolicy, InsurancePremium } from "@/types/database";

const STATUS_KEY = {
  active: "insStatusActive",
  cancelled: "insStatusCancelled",
  expired: "insStatusExpired",
} as const;

export default async function PolicyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "insurance")) redirect("/fleet");

  const locale = resolveLocale(session.profile?.locale);
  const canEdit = isAdmin(session) || canEditModule(session, "insurance");
  const orgId = session.organization.id;
  const supabase = await createClient();

  const [{ data: policy }, { data: premiums }, { data: files }] = await Promise.all([
    supabase
      .from("insurance_policies")
      .select("*")
      .eq("id", id)
      .eq("organization_id", orgId)
      .maybeSingle(),
    supabase
      .from("insurance_premiums")
      .select("*")
      .eq("policy_id", id)
      .eq("organization_id", orgId)
      .order("valid_from", { ascending: false }),
    supabase
      .from("insurance_files")
      .select("*")
      .eq("policy_id", id)
      .eq("organization_id", orgId)
      .order("created_at"),
  ]);

  if (!policy) notFound();
  const p = policy as InsurancePolicy;
  const premiumRows = (premiums as InsurancePremium[] | null) ?? [];
  const fileRows = (files as InsuranceFile[] | null) ?? [];
  const fileUrls = await getSignedUrls(
    STORAGE_BUCKETS.documents,
    fileRows.map((f) => f.file_path),
  );

  let vehicleLabel: string | null = null;
  if (p.vehicle_id) {
    const { data: v } = await supabase
      .from("vehicles")
      .select("fleet_number, plate_number")
      .eq("id", p.vehicle_id)
      .eq("organization_id", orgId)
      .maybeSingle();
    if (v) vehicleLabel = `${v.fleet_number} · ${v.plate_number}`;
  }

  const info = insuranceKindInfo(p.kind);
  const title =
    p.kind === "other" && p.kind_note ? p.kind_note : t(locale, info?.labelKey ?? "optionOther");
  const now = currentPremium(premiumRows);
  const euro = (n: number) => `${n.toLocaleString(locale, { maximumFractionDigits: 2 })} €`;

  const facts: { label: string; value: string }[] = [
    { label: t(locale, "insurer"), value: p.insurer || "—" },
    { label: t(locale, "policyNumber"), value: p.policy_number || "—" },
    ...(vehicleLabel ? [{ label: t(locale, "vehicle"), value: vehicleLabel }] : []),
    ...(p.broker ? [{ label: t(locale, "insBroker"), value: p.broker }] : []),
    ...(p.broker_contact ? [{ label: t(locale, "insBrokerContact"), value: p.broker_contact }] : []),
    ...(p.coverage_amount != null
      ? [{ label: t(locale, "insCoverage"), value: euro(p.coverage_amount) }]
      : []),
    ...(p.required_coverage != null
      ? [{ label: t(locale, "insRequiredCoverage"), value: euro(p.required_coverage) }]
      : []),
    ...(p.deductible != null ? [{ label: t(locale, "deductible"), value: euro(p.deductible) }] : []),
    ...(p.starts_on ? [{ label: t(locale, "insStartsOn"), value: p.starts_on }] : []),
    ...(p.expires_on ? [{ label: t(locale, "expiresOn"), value: p.expires_on }] : []),
    ...(p.main_due_on ? [{ label: t(locale, "insMainDue"), value: p.main_due_on }] : []),
    ...(p.notice_months != null
      ? [{ label: t(locale, "insNoticeMonths"), value: String(p.notice_months) }]
      : []),
    ...(now
      ? [
          {
            label: t(locale, "insurancePremium"),
            value: `${euro(now.amount)} · ${euro(premiumPerYear(now))} ${t(locale, "insPerYearShort")}`,
          },
        ]
      : []),
  ];

  const short =
    p.required_coverage != null && p.coverage_amount != null && p.coverage_amount < p.required_coverage;

  return (
    <div className="space-y-3">
      <Link href="/insurance" className="text-xs text-muted-foreground hover:underline">
        ‹ {t(locale, "insTitle")}
      </Link>

      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <div className="mb-2 flex items-start justify-between gap-2">
          <div>
            <h1 className="text-lg font-semibold">{title}</h1>
            <p className="text-xs text-muted-foreground">
              {t(locale, `insScope${p.scope[0].toUpperCase()}${p.scope.slice(1)}`)}
            </p>
          </div>
          <span className="shrink-0 text-xs text-muted-foreground">
            {t(locale, STATUS_KEY[p.status])}
          </span>
        </div>

        {short && (
          <p className="mb-2 rounded-xl border border-warning/40 bg-warning/10 p-2 text-xs text-warning">
            {t(locale, "insCoverageShort")}
          </p>
        )}

        <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
          {facts.map((f) => (
            <div key={f.label}>
              <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">{f.label}</dt>
              <dd className="font-medium">{f.value}</dd>
            </div>
          ))}
        </dl>

        {p.note && <p className="mt-3 text-sm text-muted-foreground">{p.note}</p>}
      </section>

      <PolicyFiles
        policyId={p.id}
        files={fileRows}
        urls={fileUrls}
        locale={locale}
        canEdit={canEdit}
        canDelete={isAdmin(session)}
      />

      <PremiumHistory
        policyId={p.id}
        rows={premiumRows}
        locale={locale}
        canEdit={canEdit}
        canDelete={isAdmin(session)}
      />
    </div>
  );
}
