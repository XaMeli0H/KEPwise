// src/app/(app)/pqkep/profile/page.tsx — PQ-профиль фирмы (Stammdaten анкеты).
import Link from "next/link";
import { redirect } from "next/navigation";
import { Checkbox, Input, Label, Select } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { canEditModule, getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getPqProfile } from "@/lib/pqkep/query";
import { savePqProfile } from "@/lib/actions/pqkep";
import type { PqStatus } from "@/types/database";

export default async function PqProfilePage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "compliance")) redirect("/fleet");
  const locale = resolveLocale(session.profile?.locale);
  // view-уровень видит данные, но не редактирует (сервер всё равно проверит).
  const canEdit = isAdmin(session) || canEditModule(session, "compliance");
  const profile = await getPqProfile(session.organization.id);

  async function save(formData: FormData) {
    "use server";
    const branches = String(formData.get("branches") ?? "")
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [street = "", postal_code = "", city = ""] = line.split(";").map((p) => p.trim());
        return { street, postal_code, city };
      });
    await savePqProfile({
      legal_form: String(formData.get("legal_form") ?? "").trim(),
      hr_registered: formData.get("hr_registered") === "on",
      hr_number: String(formData.get("hr_number") ?? "").trim(),
      hr_court: String(formData.get("hr_court") ?? "").trim(),
      street: String(formData.get("street") ?? "").trim(),
      postal_code: String(formData.get("postal_code") ?? "").trim(),
      city: String(formData.get("city") ?? "").trim(),
      homepage: String(formData.get("homepage") ?? "").trim(),
      branches,
      clients: String(formData.get("clients") ?? "")
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean),
      contact_name: String(formData.get("contact_name") ?? "").trim(),
      contact_function: String(formData.get("contact_function") ?? "").trim(),
      contact_phone: String(formData.get("contact_phone") ?? "").trim(),
      contact_email: String(formData.get("contact_email") ?? "").trim(),
      pq_status: String(formData.get("pq_status") ?? "none") as PqStatus,
      pq_number: String(formData.get("pq_number") ?? "").trim(),
      pq_listed_since: String(formData.get("pq_listed_since") ?? "").trim() || null,
    });
    redirect("/pqkep");
  }

  const branchesText = (profile?.branches ?? [])
    .map((b) => [b.street, b.postal_code, b.city].join("; "))
    .join("\n");

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">{t(locale, "pqProfileTitle")}</h1>
        <Link href="/pqkep" className="text-xs text-muted-foreground hover:underline">
          ✕ {t(locale, "cancel")}
        </Link>
      </div>
      <form action={save} className="rounded-2xl bg-card p-4 shadow-sm">
      <fieldset disabled={!canEdit} className="space-y-3">
        <div>
          <Label htmlFor="legal_form">{t(locale, "pqLegalForm")}</Label>
          <Input id="legal_form" name="legal_form" defaultValue={profile?.legal_form ?? ""} placeholder="GmbH" />
        </div>
        <Checkbox name="hr_registered" label={t(locale, "pqHrRegistered")} defaultChecked={profile?.hr_registered ?? false} />
        <div className="grid grid-cols-2 gap-2">
          <div>
            <Label htmlFor="hr_number">{t(locale, "pqHrNumber")}</Label>
            <Input id="hr_number" name="hr_number" defaultValue={profile?.hr_number ?? ""} placeholder="HRB 12345" />
          </div>
          <div>
            <Label htmlFor="hr_court">{t(locale, "pqHrCourt")}</Label>
            <Input id="hr_court" name="hr_court" defaultValue={profile?.hr_court ?? ""} />
          </div>
        </div>
        <div>
          <Label htmlFor="street">{t(locale, "pqStreet")}</Label>
          <Input id="street" name="street" defaultValue={profile?.street ?? ""} />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <Label htmlFor="postal_code">{t(locale, "pqPostalCode")}</Label>
            <Input id="postal_code" name="postal_code" defaultValue={profile?.postal_code ?? ""} />
          </div>
          <div>
            <Label htmlFor="city">{t(locale, "pqCity")}</Label>
            <Input id="city" name="city" defaultValue={profile?.city ?? ""} />
          </div>
        </div>
        <div>
          <Label htmlFor="homepage">{t(locale, "pqHomepage")}</Label>
          <Input id="homepage" name="homepage" defaultValue={profile?.homepage ?? ""} />
        </div>
        <div>
          <Label htmlFor="branches">{t(locale, "pqBranches")}</Label>
          <textarea
            id="branches"
            name="branches"
            rows={2}
            defaultValue={branchesText}
            placeholder={t(locale, "pqBranchesHint")}
            className="w-full rounded-xl border border-border bg-background px-3 py-2 text-base"
          />
        </div>
        <div>
          <Label htmlFor="clients">{t(locale, "pqClients")}</Label>
          <Input id="clients" name="clients" defaultValue={(profile?.clients ?? []).join(", ")} placeholder={t(locale, "pqClientsHint")} />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <Label htmlFor="contact_name">{t(locale, "pqContactName")}</Label>
            <Input id="contact_name" name="contact_name" defaultValue={profile?.contact_name ?? ""} />
          </div>
          <div>
            <Label htmlFor="contact_function">{t(locale, "pqContactFunction")}</Label>
            <Input id="contact_function" name="contact_function" defaultValue={profile?.contact_function ?? ""} />
          </div>
          <div>
            <Label htmlFor="contact_phone">{t(locale, "phone")}</Label>
            <Input id="contact_phone" name="contact_phone" type="tel" inputMode="tel" defaultValue={profile?.contact_phone ?? ""} />
          </div>
          <div>
            <Label htmlFor="contact_email">E-Mail</Label>
            <Input id="contact_email" name="contact_email" type="email" defaultValue={profile?.contact_email ?? ""} />
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <div>
            <Label htmlFor="pq_status">{t(locale, "pqStatusLabel")}</Label>
            <Select id="pq_status" name="pq_status" defaultValue={profile?.pq_status ?? "none"}>
              <option value="none">{t(locale, "pqStatusNone")}</option>
              <option value="in_progress">{t(locale, "pqStatusInProgress")}</option>
              <option value="listed">{t(locale, "pqStatusListed")}</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="pq_number">{t(locale, "pqNumberLabel")}</Label>
            <Input id="pq_number" name="pq_number" defaultValue={profile?.pq_number ?? ""} />
          </div>
          <div>
            <Label htmlFor="pq_listed_since">{t(locale, "pqListedSince")}</Label>
            <Input id="pq_listed_since" name="pq_listed_since" type="date" defaultValue={profile?.pq_listed_since ?? ""} />
          </div>
        </div>
        {canEdit && (
          <SubmitButton variant="secondary" className="w-full">
            {t(locale, "save")}
          </SubmitButton>
        )}
      </fieldset>
      </form>
    </div>
  );
}
