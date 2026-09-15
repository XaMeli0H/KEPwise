// Настройки телематики (только админ организации): провайдер Reveal/Geotab/стаб,
// проверка связи, маппинг машин, ручной синк. Ночной синк — крон 03:00.
import { redirect } from "next/navigation";
import { getSessionContext, isAdmin, canWrite, canEditModule, hasModuleAccess } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { orgSecretConfigured } from "@/lib/platform/secrets";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { formatDateTime } from "@/lib/i18n/datetime";
import { TelematicsForm } from "@/components/settings/telematics-form";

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

  const [{ data: conn }, { data: mapRows }, { data: vehicles }, credsSaved] =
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
    ]);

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
    </div>
  );
}
