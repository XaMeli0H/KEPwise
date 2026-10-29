import { homePath } from "@/lib/auth/home";
import { notFound, redirect } from "next/navigation";
import { LeaveForm } from "@/components/layout/leave-form";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { canEditModule, getSessionContext, hasModuleAccess, isAdmin, canWrite } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { formatDate, todayIn } from "@/lib/i18n/datetime";
import { getSignedUrls } from "@/lib/storage/client";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { insuranceKindInfo, policyTitle } from "@/lib/insurance/kinds";
import { nextMainDue } from "@/lib/insurance/deadlines";
import { currentPremium, displayStatus, premiumPerYear } from "@/lib/insurance/coverage";
import { PremiumHistory } from "@/components/insurance/premium-history";
import { PolicyFiles } from "@/components/insurance/policy-files";
import { PolicyForm } from "@/components/insurance/policy-form";
import { deleteInsurancePolicy } from "@/lib/actions/insurance";
import { SubmitButton } from "@/components/ui/submit-button";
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
  if (!isAdmin(session) && !hasModuleAccess(session, "insurance")) redirect(homePath(session));

  const locale = resolveLocale(session.profile?.locale);
  // Даты человеческим форматом: в списке полисов они уже такие, и карточка
  // того же полиса не должна показывать сырой ISO.
  const tz = session.organization.timezone;
  // Без `isAdmin ||`: canEditModule уже включает админа И гейт подписки. С обходом
  // кнопки оставались активными в режиме только чтения, а отказ гарда говорил
  // администратору «обратись к администратору».
  const canEdit = canEditModule(session, "insurance");
  const orgId = session.organization.id;
  const supabase = await createClient();

  const [{ data: policy }, { data: premiums }, { data: files }] = await Promise.all([
    supabase
      .from("insurance_policies")
      .select("*")
      .eq("id", id)
      .eq("organization_id", orgId)
      .maybeSingle(),
    // История взносов одного полиса: строка на изменение цены, растёт без потолка.
    readAll((a, b) =>
      supabase
        .from("insurance_premiums")
        .select("*")
        .eq("policy_id", id)
        .eq("organization_id", orgId)
        .order("valid_from", { ascending: false })
        .order("id")
        .range(a, b),
    ),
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
      .select("plate_number")
      .eq("id", p.vehicle_id)
      .eq("organization_id", orgId)
      .maybeSingle();
    if (v) vehicleLabel = v.plate_number;
  }

  // Список машин нужен форме правки: область полиса можно сменить на «машина».
  const { data: fleet } = canEdit
    ? await supabase
        .from("vehicles")
        .select("id, plate_number")
        .eq("organization_id", orgId)
        .eq("is_archived", false)
        .order("plate_number")
    : { data: null };

  const info = insuranceKindInfo(p.kind);
  const title = policyTitle(p.kind, p.kind_note, t(locale, info?.labelKey ?? "optionOther"));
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
    ...(p.starts_on ? [{ label: t(locale, "insStartsOn"), value: formatDate(p.starts_on, tz, locale) }] : []),
    ...(p.expires_on ? [{ label: t(locale, "expiresOn"), value: formatDate(p.expires_on, tz, locale) }] : []),
    // Hauptfälligkeit — годовая: показываем ближайшую, а не ту, что вписали когда-то (29.10).
    ...(p.main_due_on
      ? [{ label: t(locale, "insMainDue"), value: formatDate(nextMainDue(p.main_due_on, todayIn(tz)) ?? p.main_due_on, tz, locale) }]
      : []),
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
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <div className="mb-2 flex items-start justify-between gap-2">
          <div>
            <h1 className="text-lg font-semibold">{title}</h1>
            <p className="text-xs text-muted-foreground">
              {t(locale, `insScope${p.scope[0].toUpperCase()}${p.scope.slice(1)}`)}
            </p>
          </div>
          <span className="shrink-0 text-xs text-muted-foreground">
            {t(locale, STATUS_KEY[displayStatus(p, todayIn(session.organization.timezone))])}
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
        orgId={session.organization!.id}
        policyId={p.id}
        files={fileRows}
        urls={fileUrls}
        locale={locale}
        canEdit={canEdit}
        canDelete={isAdmin(session) && canWrite(session)}
      />

      <PremiumHistory
        policyId={p.id}
        rows={premiumRows}
        locale={locale}
        canEdit={canEdit}
        canDelete={isAdmin(session)}
      />

      {/* Правка свёрнута: страницу открывают, чтобы посмотреть полис, а не
          править его. Развернул — та же форма, что и при заведении. */}
      {canEdit && (
        <details className="rounded-2xl bg-card shadow-sm">
          <summary className="cursor-pointer list-none p-4 text-sm font-semibold">
            {t(locale, "insEditPolicy")}
          </summary>
          <div className="px-1 pb-1">
            <PolicyForm
              vehicles={(fleet ?? []).map((v) => ({
                id: v.id,
                label: v.plate_number,
              }))}
              policy={{
                id: p.id,
                scope: p.scope,
                vehicle_id: p.vehicle_id,
                kind: p.kind,
                kind_note: p.kind_note,
                insurer: p.insurer,
                policy_number: p.policy_number,
                broker: p.broker,
                broker_contact: p.broker_contact,
                starts_on: p.starts_on,
                expires_on: p.expires_on,
                main_due_on: p.main_due_on,
                notice_months: p.notice_months,
                coverage_amount: p.coverage_amount,
                required_coverage: p.required_coverage,
                deductible: p.deductible,
                status: p.status,
                note: p.note,
              }}
            />
          </div>
        </details>
      )}

      {/* Удаление — администратору: за полисом каскадом уходит вся история
          взносов, а её хранят десять лет. */}
      {isAdmin(session) && (
        // Полиса больше нет — шаг назад к списку, откуда открыли карточку (`LeaveForm`).
        // redirect здесь был push: «Назад» из списка вёл на удалённый полис (17.10).
        <LeaveForm
          action={async () => {
            "use server";
            await deleteInsurancePolicy(p.id);
            return null;
          }}
          back="/insurance"
          className="rounded-2xl bg-card p-4 shadow-sm"
        >
          <p className="mb-2 text-xs text-muted-foreground">{t(locale, "insDeletePolicyHint")}</p>
          <SubmitButton variant="danger" className="w-full">
            {t(locale, "insDeletePolicy")}
          </SubmitButton>
        </LeaveForm>
      )}
    </div>
  );
}
