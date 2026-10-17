import { redirect, notFound, RedirectType } from "next/navigation";
import { LeaveForm } from "@/components/layout/leave-form";
import { homePath } from "@/lib/auth/home";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, canEditModule } from "@/lib/auth/session";
import Link from "next/link";
import { recordOdometer } from "@/lib/actions/fleet";
import { ActionError } from "@/lib/actions/action-error";
import { MAX_ODOMETER } from "@/lib/fleet/odometer-point";
import { loadOdometerPrefills } from "@/lib/telematics/odometer-prefill-server";
import { initialOdometerValue, trackerNoteState } from "@/lib/telematics/tracker-note";
import { todayIn, formatNumber, formatShortDateTime, formatTime } from "@/lib/i18n/datetime";
import { tFormat } from "@/lib/i18n/messages";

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
  // Машину читаем один раз; показание трекера зависит от её счётчика и стартует сразу за ней.
  const vehicleQ = Promise.resolve(
    supabase
      .from("vehicles")
      .select("*")
      .eq("id", id)
      .eq("organization_id", session.organization.id)
      .single(),
  );
  const prefillQ = vehicleQ.then(({ data }) =>
    data
      ? loadOdometerPrefills(session.organization!, [{ id, currentOdometer: (data as Vehicle).current_odometer }])
      : ({} as Awaited<ReturnType<typeof loadOdometerPrefills>>),
  );
  const [{ data: vehicle }, prefills] = await Promise.all([vehicleQ, prefillQ]);

  if (!vehicle) notFound();

  const v = vehicle as Vehicle;
  const locale = resolveLocale(session.profile?.locale);
  const tz = session.organization.timezone;
  const prefill = prefills[id];
  // Подставляем только свежее и правдоподобное (решение «fill»); иначе — счётчик из карточки.
  const odometerDefault = initialOdometerValue(prefill, String(v.current_odometer), null, todayIn(tz));
  const note = trackerNoteState(prefill, odometerDefault, v.current_odometer, null, todayIn(tz));
  const noteText =
    note.kind === "fresh"
      ? tFormat(locale, "odoTrackerFresh", { time: formatTime(note.at, tz, locale) })
      : note.kind === "stale"
        ? tFormat(locale, "odoTrackerStale", { when: formatShortDateTime(note.at, tz, locale) })
        : note.kind === "jump"
          ? tFormat(locale, "odoTrackerJump", { km: formatNumber(note.km, locale), diff: formatNumber(note.diff, locale) })
          : null;

  async function submit(formData: FormData): Promise<null> {
    "use server";
    const odometer = Number(formData.get("odometer"));
    const comment = String(formData.get("comment") ?? "");
    // Подпись снимка трекера; признак «число с трекера» сервер считает сам (см. recordOdometer).
    const trackerToken = String(formData.get("trackerToken") ?? "");
    // Отказ — обратно на этот экран с причиной словами (M5): раньше throw уводил
    // на экран ошибки без объяснения, что не так с числом.
    let failed: string | null = null;
    try {
      await recordOdometer(id, odometer, comment, trackerToken ? { token: trackerToken } : undefined);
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
            defaultValue={odometerDefault}
            required
          />
          {noteText && (
            <p className={`mt-1 text-xs leading-snug ${note.kind === "fresh" ? "text-muted-foreground" : "text-warning"}`}>
              {noteText}
            </p>
          )}
          {prefill && <input type="hidden" name="trackerToken" value={prefill.token} />}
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
