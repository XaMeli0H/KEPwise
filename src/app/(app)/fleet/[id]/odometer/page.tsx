import { redirect, notFound } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, canEditModule } from "@/lib/auth/session";
import { recordOdometer } from "@/lib/actions/fleet";
import { SubmitButton } from "@/components/ui/submit-button";
import { Input, Label } from "@/components/ui/input";
import { t, resolveLocale } from "@/lib/i18n/messages";
import type { Vehicle } from "@/types/database";

export default async function OdometerPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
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

  async function submit(formData: FormData) {
    "use server";
    const odometer = Number(formData.get("odometer"));
    const comment = String(formData.get("comment") ?? "");
    await recordOdometer(id, odometer, comment);
    redirect(`/fleet/${id}`);
  }

  return (
    <div>
      <h1 className="mb-1 text-xl font-semibold">{t(locale, "recordOdometer")}</h1>
      <p className="mb-4 text-sm text-muted-foreground">
        {v.fleet_number} — {t(locale, "odometerCurrent")} {v.current_odometer.toLocaleString(locale)} km
      </p>
      <form action={submit} className="space-y-4">
        <div>
          <Label htmlFor="odometer">{t(locale, "odometer")}</Label>
          <Input
            id="odometer"
            name="odometer"
            type="number"
            min={v.current_odometer}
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
      </form>
    </div>
  );
}
