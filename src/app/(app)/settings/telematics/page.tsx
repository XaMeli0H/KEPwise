// Настройки телематики (админ или право «Телематика»). С 01.10 провайдер один —
// KEPgeo: ключ выдаёт платформа, машины сшиваются по госномеру, у фирмы —
// пауза синка, проверка связи, сводка сшивки, ручной синк и трекеры.
import { redirect } from "next/navigation";
import { getSessionContext, isAdmin, canWrite, canEditModule, hasModuleAccess } from "@/lib/auth/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { formatDateTime } from "@/lib/i18n/datetime";
import { TelematicsForm, type TelematicsState } from "@/components/settings/telematics-form";
import { kepgeoFlagFor } from "@/lib/telematics/positions-query";
import { loadFleetMatch } from "@/lib/telematics/fleet-match-query";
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
  const isDepot = Boolean(session.organization.parent_id);
  // Подключение — сервисным ключом после гарда страницы, узкий набор полей (qa
  // 01.10): политика таблицы отдаёт строку только «изменять» и админу, и
  // держатель «просмотра» (и платформа без поддержки) видел «KEPgeo не подключён,
  // напиши в поддержку» у работающей фирмы. Ключ тут не читается.
  const [{ data: conn }, kepgeoFlag] = await Promise.all([
    createAdminClient()
      .from("telematics_connections")
      .select("provider, enabled, last_sync_at, last_sync_status, last_sync_message")
      .eq("organization_id", orgId)
      .maybeSingle(),
    // Флаг платформы живёт у компании (180); депо смотрит через неё.
    kepgeoFlagFor(session.company?.id ?? orgId),
  ]);

  // KEPgeo подключается у компании: в депо говорим, куда идти; фирме, которую
  // провайдер выключил, — почему; без ключа от платформы — к кому обратиться.
  // Прежние Reveal/Geotab в базе (до 01.10) — это «не подключено».
  const hasKepgeo = conn?.provider === "kepgeo";
  const state: TelematicsState = isDepot
    ? kepgeoFlag ? "depot" : "notConnected"
    : !kepgeoFlag
      ? hasKepgeo ? "offByPlatform" : "notConnected"
      : hasKepgeo ? "connected" : "notConnected";
  const enabled = state === "connected" && Boolean(conn?.enabled);
  // Сводка сшивки — только у живого подключения: на паузе точки стёрты, и
  // «ни одна машина не на связи» было бы неправдой.
  const match = enabled ? await loadFleetMatch(orgId) : null;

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
        <p className="text-sm text-muted-foreground">
          {/* Платформе без сессии поддержки мешают не права фирмы, а закрытая
              поддержка — «их выдаёт администратор» было бы неправдой (qa 01.10). */}
          {t(locale, session.observerMode && !session.supportMode ? "telemObserverNeedsSupport" : "errNoRightsHere")}
        </p>
      )}
      <fieldset disabled={!canEdit} className="contents">
        <TelematicsForm
          state={state}
          enabled={enabled}
          lastSyncText={lastSyncText}
          lastSyncError={conn?.last_sync_status === "error" ? ((conn.last_sync_message as string) ?? "") : ""}
          match={match}
        />
      </fieldset>
      {/* Трекеры фирмы (этап 6) — только при живом подключении KEPgeo у компании.
          Список идёт к Telematic, поэтому стримится: страница не ждёт провайдера. */}
      {enabled && (
        <Suspense fallback={<TrackersSkeleton title={t(locale, "kgTrkTitle")} />}>
          <TrackersSection canEdit={canEdit} />
        </Suspense>
      )}
    </div>
  );
}

function TrackersSkeleton({ title }: { title: string }) {
  return (
    <section className="space-y-3 rounded-2xl border border-border/60 bg-card/80 p-4 shadow-sm" aria-busy data-kw-loading="part">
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
