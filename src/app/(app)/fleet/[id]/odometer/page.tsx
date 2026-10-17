import { redirect, notFound, RedirectType } from "next/navigation";
import { LeaveForm } from "@/components/layout/leave-form";
import { homePath } from "@/lib/auth/home";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, canEditModule } from "@/lib/auth/session";
import Link from "next/link";
import { recordOdometer } from "@/lib/actions/fleet";
import { ActionError } from "@/lib/actions/action-error";
import { MAX_ODOMETER } from "@/lib/fleet/odometer-point";

/** Коды отказа, которые экран объясняет своими словами; прочее — общий отказ. */
const ODOMETER_ERRORS = new Set(["odoBadReading", "odoBelowCurrent", "errNoRightsHere", "errSaveFailed", "notFound"]);
import { SubmitButton } from "@/components/ui/submit-button";
import { Input, Label } from "@/components/ui/input";
import { t, resolveLocale } from "@/lib/i18n/messages";
import type { Vehicle } from "@/types/database";

export default async function OdometerPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { id } = await params;
  const { error: errorCodeParam } = await searchParams;
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!canEditModule(session, "fleet")) {
    redirect(homePath(session));
  }

  const supabase = await createClient();
  const { data: vehicle } = await supabase
    .from("vehicles")
    .select("*")
    .eq("id", id)
    .eq("organization_id", session.organization.id)
    .single();

  if (!vehicle) notFound();

  const v = vehicle as Vehicle;
  const locale = resolveLocale(session.profile?.locale);

  async function submit(formData: FormData): Promise<null> {
    "use server";
    const odometer = Number(formData.get("odometer"));
    const comment = String(formData.get("comment") ?? "");
    // Отказ — обратно на этот экран с причиной словами (M5): раньше throw уводил
    // на экран ошибки без объяснения, что не так с числом.
    let failed: string | null = null;
    try {
      await recordOdometer(id, odometer, comment);
    } catch (e) {
      failed = e instanceof ActionError ? e.digest : "errSaveFailed";
    }
    // Отказ — тот же экран с причиной, заменой адреса (иначе в истории два экрана правки).
    if (failed) redirect(`/fleet/${id}/odometer?error=${encodeURIComponent(failed)}`, RedirectType.replace);
    // Записали — экран закрывает форма шагом назад к карточке (`LeaveForm`). redirect здесь
    // был push: под карточкой оставалась форма пробега, и «Назад» открывал её снова (17.10).
    return null;
  }
  const errorKey = errorCodeParam && ODOMETER_ERRORS.has(errorCodeParam) ? errorCodeParam : errorCodeParam ? "errSaveFailed" : null;

  return (
    <div>
      <h1 className="split-lead mb-1 page-title">{t(locale, "recordOdometer")}</h1>
      <p className="mb-4 text-sm text-muted-foreground">
        {v.fleet_number} — {t(locale, "odometerCurrent")} {v.current_odometer.toLocaleString(locale)} km
      </p>
      {errorKey && (
        <div role="alert" className="mb-4 rounded-xl border border-danger/40 bg-danger/5 p-3 text-sm text-danger">
          <p>{t(locale, errorKey)}</p>
          {errorKey === "odoBelowCurrent" && (
            <Link href={`/inspection/${id}`} className="mt-1 inline-block font-medium underline">
              {t(locale, "odoOpenJournal")}
            </Link>
          )}
        </div>
      )}
      <LeaveForm action={submit} back={`/fleet/${id}`} className="space-y-4">
        <div>
          <Label htmlFor="odometer">{t(locale, "odometer")}</Label>
          <Input
            id="odometer"
            name="odometer"
            type="number"
            min={v.current_odometer}
            max={MAX_ODOMETER}
            defaultValue={v.current_odometer}
            required
          />
        </div>
        <div>
          <Label htmlFor="comment">{t(locale, "comment")}</Label>
          <Input id="comment" name="comment" />
        </div>
        <SubmitButton className="w-full">
          {t(locale, "save")}
        </SubmitButton>
      </LeaveForm>
    </div>
  );
}
