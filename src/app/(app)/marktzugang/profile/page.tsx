// src/app/(app)/marktzugang/profile/page.tsx — Marktzugang: Stammdaten der Firma
// (§ 6 Abs. 1 PostG) + Registrierung im Anbieterverzeichnis (bnetza_*, § 4 PostG).
// Zwei getrennte Formulare/Server Actions (saveMaProfile, saveMaRegistration) — die
// Registrierung ändert sich unabhängig von den Stammdaten und braucht ihre eigene
// Validierung (Frist ist Pflicht bei Status "provisional", siehe readiness.ts).
import { MaReadOnlyNotice } from "@/components/marktzugang/read-only-notice";
import Link from "next/link";
import { homePath } from "@/lib/auth/home";
import { redirect } from "next/navigation";
import { Checkbox, Input, Label } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { RegistrationStatusFields } from "@/components/marktzugang/registration-status-fields";
import { canEditModule, getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getMaProfile } from "@/lib/marktzugang/query";
import { saveMaProfile, saveMaRegistration } from "@/lib/actions/marktzugang";
import type { MaRegistrationStatus } from "@/types/database";

export default async function MaProfilePage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "compliance")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  // view-уровень видит данные, но не редактирует (сервер всё равно проверит).
  // Без `isAdmin ||`: canEditModule уже включает админа И гейт подписки. С обходом
  // кнопки оставались активными в режиме только чтения, а отказ гарда говорил
  // администратору «обратись к администратору».
  const canEdit = canEditModule(session, "compliance");
  const profile = await getMaProfile(session.organization.id);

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
    await saveMaProfile({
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
    });
    redirect("/marktzugang");
  }

  async function saveRegistration(formData: FormData) {
    "use server";
    await saveMaRegistration({
      bnetza_status: String(formData.get("bnetza_status") ?? "not_submitted") as MaRegistrationStatus,
      bnetza_applied_on: String(formData.get("bnetza_applied_on") ?? "").trim() || null,
      bnetza_stammnummer: String(formData.get("bnetza_stammnummer") ?? "").trim(),
      bnetza_registered_on: String(formData.get("bnetza_registered_on") ?? "").trim() || null,
      bnetza_provisional_until: String(formData.get("bnetza_provisional_until") ?? "").trim() || null,
      bnetza_note: String(formData.get("bnetza_note") ?? "").trim(),
    });
    redirect("/marktzugang");
  }

  const branchesText = (profile?.branches ?? [])
    .map((b) => [b.street, b.postal_code, b.city].join("; "))
    .join("\n");

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">{t(locale, "maProfileTitle")}</h1>
        <Link href="/marktzugang" className="text-xs text-muted-foreground hover:underline">
          ✕ {t(locale, "cancel")}
        </Link>
      </div>
      <MaReadOnlyNotice session={session} locale={locale} />
      <form action={save} className="rounded-2xl bg-card p-4 shadow-sm">
      <fieldset disabled={!canEdit} className="space-y-3">
        <div>
          <Label htmlFor="legal_form">{t(locale, "maLegalForm")}</Label>
          <Input id="legal_form" name="legal_form" defaultValue={profile?.legal_form ?? ""} placeholder="GmbH" />
        </div>
        <Checkbox name="hr_registered" label={t(locale, "maHrRegistered")} defaultChecked={profile?.hr_registered ?? false} />
        <div className="grid grid-cols-2 gap-2">
          <div>
            <Label htmlFor="hr_number">{t(locale, "maHrNumber")}</Label>
            <Input id="hr_number" name="hr_number" defaultValue={profile?.hr_number ?? ""} placeholder="HRB 12345" />
          </div>
          <div>
            <Label htmlFor="hr_court">{t(locale, "maHrCourt")}</Label>
            <Input id="hr_court" name="hr_court" defaultValue={profile?.hr_court ?? ""} />
          </div>
        </div>
        <div>
          <Label htmlFor="street">{t(locale, "maStreet")}</Label>
          <Input id="street" name="street" defaultValue={profile?.street ?? ""} />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <Label htmlFor="postal_code">{t(locale, "maPostalCode")}</Label>
            <Input id="postal_code" name="postal_code" defaultValue={profile?.postal_code ?? ""} />
          </div>
          <div>
            <Label htmlFor="city">{t(locale, "maCity")}</Label>
            <Input id="city" name="city" defaultValue={profile?.city ?? ""} />
          </div>
        </div>
        <div>
          <Label htmlFor="homepage">{t(locale, "maHomepage")}</Label>
          <Input id="homepage" name="homepage" defaultValue={profile?.homepage ?? ""} />
        </div>
        <div>
          <Label htmlFor="branches">{t(locale, "maBranches")}</Label>
          <textarea
            id="branches"
            name="branches"
            rows={2}
            defaultValue={branchesText}
            placeholder={t(locale, "maBranchesHint")}
            className="w-full rounded-xl border border-border bg-background px-3 py-2 text-base"
          />
        </div>
        <div>
          <Label htmlFor="clients">{t(locale, "maClients")}</Label>
          <Input id="clients" name="clients" defaultValue={(profile?.clients ?? []).join(", ")} placeholder={t(locale, "maClientsHint")} />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <Label htmlFor="contact_name">{t(locale, "maContactName")}</Label>
            <Input id="contact_name" name="contact_name" defaultValue={profile?.contact_name ?? ""} />
          </div>
          <div>
            <Label htmlFor="contact_function">{t(locale, "maContactFunction")}</Label>
            <Input id="contact_function" name="contact_function" defaultValue={profile?.contact_function ?? ""} />
          </div>
          <div>
            <Label htmlFor="contact_phone">{t(locale, "phone")}</Label>
            <Input id="contact_phone" name="contact_phone" type="tel" inputMode="tel" defaultValue={profile?.contact_phone ?? ""} />
          </div>
          <div>
            <Label htmlFor="contact_email">{t(locale, "email")}</Label>
            <Input id="contact_email" name="contact_email" type="email" defaultValue={profile?.contact_email ?? ""} />
          </div>
        </div>
        {canEdit && (
          <SubmitButton variant="secondary" className="w-full">
            {t(locale, "save")}
          </SubmitButton>
        )}
      </fieldset>
      </form>

      <form action={saveRegistration} className="rounded-2xl bg-card p-4 shadow-sm">
      <fieldset disabled={!canEdit} className="space-y-3">
        <p className="text-sm font-medium">{t(locale, "maRegTitle")}</p>
        <RegistrationStatusFields
          defaultStatus={profile?.bnetza_status ?? "not_submitted"}
          defaultProvisionalUntil={profile?.bnetza_provisional_until ?? ""}
        />
        <div className="grid grid-cols-2 gap-2">
          <div>
            <Label htmlFor="bnetza_applied_on">{t(locale, "maAppliedOn")}</Label>
            <Input id="bnetza_applied_on" name="bnetza_applied_on" type="date" defaultValue={profile?.bnetza_applied_on ?? ""} />
          </div>
          <div>
            <Label htmlFor="bnetza_stammnummer">{t(locale, "maStammnummer")}</Label>
            <Input id="bnetza_stammnummer" name="bnetza_stammnummer" defaultValue={profile?.bnetza_stammnummer ?? ""} />
          </div>
        </div>
        <div>
          <Label htmlFor="bnetza_registered_on">{t(locale, "maRegisteredOn")}</Label>
          <Input id="bnetza_registered_on" name="bnetza_registered_on" type="date" defaultValue={profile?.bnetza_registered_on ?? ""} />
        </div>
        <div>
          <Label htmlFor="bnetza_note">{t(locale, "maRegNote")}</Label>
          <Input id="bnetza_note" name="bnetza_note" defaultValue={profile?.bnetza_note ?? ""} />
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
