import { redirect, notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, hasModuleAccess } from "@/lib/auth/session";
import { recordOdometer } from "@/lib/actions/fleet";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { t, type Locale } from "@/lib/i18n/messages";
import type { Vehicle } from "@/types/database";

export default async function OdometerPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!hasModuleAccess(session, "fleet") && session.membership?.role !== "admin") {
    redirect("/fleet");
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
  const locale = (session.profile?.locale === "ru" ? "ru" : "de") as Locale;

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
      <p className="mb-4 text-sm text-slate-500">
        {v.fleet_number} — current {v.current_odometer.toLocaleString()} km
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
          <Label htmlFor="comment">Comment</Label>
          <Input id="comment" name="comment" />
        </div>
        <Button type="submit" className="w-full">
          {t(locale, "save")}
        </Button>
      </form>
    </div>
  );
}
