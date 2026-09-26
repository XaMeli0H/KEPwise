// Настройки телематики (только админ организации): провайдер Reveal/Geotab/стаб,
// проверка связи, маппинг машин, ручной синк. Ночной синк — крон 03:00.
import { redirect } from "next/navigation";
import { getSessionContext, isAdmin, canWrite, canEditModule, hasModuleAccess } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { orgSecretConfigured } from "@/lib/platform/secrets";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { formatDateTime } from "@/lib/i18n/datetime";
import { TelematicsForm } from "@/components/settings/telematics-form";
import { kepgeoFlagFor } from "@/lib/telematics/positions-query";
import { Suspense } from "react";
import { KepgeoTrackers } from "@/components/settings/kepgeo-trackers";
import { listFirmTrackers, type FirmTrackerList } from "@/lib/actions/kepgeo-trackers";
import { errorCode } from "@/lib/i18n/action-errors";

// Действия блока «Трекеры» (этап 6) ходят к провайдеру до двух раз подряд
// (список + запись, таймаут 30 с каждый) и затем синкают точки — дольше
// обычного лимита функции. `maxDuration` страницы действует и на её server
// actions (docs: route-segment-config/maxDuration), иначе Vercel оборвал бы
// замену трекера посреди записи, а журнал остался бы `pending`.
export const maxDuration = 60;

export default async function TelematicsSettingsPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "telematics")) redirect("/settings");
  // Только чтение (подписка): кнопки «Сохранить» вели к отказу гарда.
  const readOnly = !canWrite(session);
  // Право «просмотр» показывает подключение и привязки, но не меняет их (B3).
  const canEdit = !readOnly && canEditModule(session, "telematics");
  const locale = resolveLocale(session.profile?.locale);
  const orgId = session.organization.id;
  const supabase = await createClient();

  const [{ data: conn }, { data: mapRows }, { data: vehicles }, credsSaved, kepgeoFlag] =
    await Promise.all([
      supabase
        .from("telematics_connections")
        .select("provider, enabled, config, last_sync_at, last_sync_status, last_sync_message")
        .eq("organization_id", orgId)
        .maybeSingle(),
      supabase
        .from("vehicle_telematics_map")
        .select("vehicle_id, external_id, external_name")
        .eq("organization_id", orgId),
      supabase
        .from("vehicles")
        .select("id, plate_number, make, model")
        .eq("organization_id", orgId)
        .eq("is_archived", false)
        .order("plate_number"),
      orgSecretConfigured(orgId, "TELEMATICS_CREDENTIALS"),
      // Флаг платформы живёт у компании (180); депо смотрит через неё.
      kepgeoFlagFor(session.company?.id ?? orgId),
    ]);

  // KEPgeo подключается у компании: в депо пункт не предлагаем и говорим, куда
  // идти; фирме, которую провайдер выключил, — почему пункта/карты нет.
  const isDepot = Boolean(session.organization.parent_id);
  const kepgeoAllowed = kepgeoFlag && !isDepot;
  const kepgeoNote = isDepot && kepgeoFlag
    ? "telemKepgeoCompanyOnly"
    : !isDepot && !kepgeoFlag && conn?.provider === "kepgeo"
      ? "telemKepgeoOffByPlatform"
      : null;

  const mapping: Record<string, { externalId: string; externalName: string }> = {};
  for (const m of mapRows ?? []) {
    mapping[m.vehicle_id as string] = {
      externalId: m.external_id as string,
      externalName: m.external_name as string,
    };
  }

  const lastSyncText = conn?.last_sync_at
    ? formatDateTime(conn.last_sync_at, session.organization.timezone, locale)
    : t(locale, "telemNeverLabel");

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">{t(locale, "telemTitle")}</h1>
        <p className="text-sm text-muted-foreground">{t(locale, "telemDesc")}</p>
      </div>
      {readOnly && (
        <p className="rounded-xl border border-red-500/45 bg-red-500/12 p-3 text-sm text-red-700 dark:text-red-300">
          {t(locale, "billingReadOnlyBanner")}
        </p>
      )}
      {!readOnly && !canEdit && (
        <p className="text-sm text-muted-foreground">{t(locale, "errNoRightsHere")}</p>
      )}
      <fieldset disabled={!canEdit} className="contents">
        <TelematicsForm
          kepgeoAllowed={kepgeoAllowed}
          kepgeoNote={kepgeoNote}
          connection={
            conn
              ? {
                  provider: conn.provider as string,
                  enabled: Boolean(conn.enabled),
                  config: (conn.config ?? {}) as Record<string, string>,
                  last_sync_at: conn.last_sync_at as string | null,
                  last_sync_status: (conn.last_sync_status as string) ?? "",
                  last_sync_message: (conn.last_sync_message as string) ?? "",
                }
              : null
          }
          credsSaved={credsSaved}
          vehicles={(vehicles ?? []).map((v) => ({
            id: v.id as string,
            label: `${v.plate_number} · ${v.make} ${v.model}`.trim(),
          }))}
          mapping={mapping}
          lastSyncText={lastSyncText}
        />
      </fieldset>
      {/* Трекеры фирмы (этап 6) — только при живом подключении KEPgeo у компании.
          Список идёт к Telematic, поэтому стримится: страница не ждёт провайдера. */}
      {kepgeoAllowed && conn?.provider === "kepgeo" && Boolean(conn.enabled) && (
        <Suspense fallback={<TrackersSkeleton title={t(locale, "kgTrkTitle")} />}>
          <TrackersSection canEdit={canEdit} />
        </Suspense>
      )}
    </div>
  );
}

function TrackersSkeleton({ title }: { title: string }) {
  return (
    <section className="space-y-3 rounded-2xl border border-border/60 bg-card/80 p-4 shadow-sm" aria-busy>
      <p className="text-sm font-medium">{title}</p>
      <div className="h-14 animate-pulse rounded-xl bg-muted/50" />
      <div className="h-14 animate-pulse rounded-xl bg-muted/50" />
    </section>
  );
}

// Список трекеров — тем же гардом, что и действия (`listFirmTrackers`): отказ
// провайдера или гарда — не пустой экран, а плашка с причиной внутри блока.
async function TrackersSection({ canEdit }: { canEdit: boolean }) {
  let initial: FirmTrackerList | null = null;
  let initialError: string | null = null;
  try {
    initial = await listFirmTrackers();
  } catch (e) {
    initialError = errorCode(e) ?? "kgTrkListFailed";
  }
  return <KepgeoTrackers initial={initial} initialError={initialError} canEdit={canEdit} serverNow={new Date().toISOString()} />;
}
