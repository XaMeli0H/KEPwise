// Экран «Настройки аудита» (спек § 7, экран 6): пороги правил с подписями и умолчаниями.
//
// Пороги — одни на ФИРМУ (решение владельца 3, 06.10; до 230 у каждой локации были свои,
// решение 38): строка настроек лежит в голове компании, как и всё топливо, и правка из любого
// депо меняет пороги всей фирмы. Это написано на экране, а не подразумевается: человек,
// поправивший порог в одном депо, должен знать, что второе депо считает по тем же числам.
//
// Строки настроек может не быть вовсе (решение 20) — она появляется при первом
// сохранении. До тех пор действуют умолчания кода, и экран говорит это прямо, а не
// выдаёт умолчания за настроенное.
//
// Право «просмотр» видит те же числа без формы: находку объясняет порог, и человеку,
// который её разбирает, числа нужны ровно так же, как тому, кто их правит.
import { redirect } from "next/navigation";
import { canEditModule, getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { formatNumber } from "@/lib/i18n/datetime";
import { getAuditSettings } from "@/lib/fuel-audit/findings-query";
import { AuditSettingsForm } from "@/components/fuel-audit/audit-settings-form";

export default async function FuelAuditSettingsPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "fuel")) redirect(homePath(session));

  const locale = resolveLocale(session.profile?.locale);
  const canEdit = canEditModule(session, "fuel");
  // Настройки читаются из головы компании (findings-query приводит локацию к голове).
  const { settings, saved } = await getAuditSettings(session.organization.id);
  const n = (value: number, digits = 0) => formatNumber(value, locale, digits);

  /** Те же подписи, что и в форме: два названия одного порога разошлись бы при первой правке. */
  const rows: { key: string; value: string }[] = [
    { key: "auditFieldA1Hours", value: n(settings.a1Hours) },
    { key: "auditFieldTankPercent", value: n(settings.a2TankPercent) },
    { key: "auditFieldMinLiters", value: n(settings.a3MinLiters, 1) },
    { key: "auditFieldNormTolerance", value: n(settings.normTolerancePercent) },
    { key: "auditFieldWindow", value: `${settings.a6From}–${settings.a6To}` },
    { key: "auditFieldCorridor", value: `${n(settings.plausibleMin, 1)}–${n(settings.plausibleMax, 1)}` },
    { key: "auditFieldMinDays", value: n(settings.pMinDays) },
    { key: "auditFieldMinKm", value: n(settings.pMinKm) },
    { key: "auditFieldKmTolerance", value: n(settings.kmTolerancePercent) },
    { key: "auditFieldGroupSize", value: n(settings.groupMinSize) },
    {
      key: "auditFieldWeights",
      value: `${n(settings.ruleWeights.hard, 1)} · ${n(settings.ruleWeights.soft, 1)} · ${n(settings.ruleWeights.info, 1)}`,
    },
    { key: "auditFieldStartMonth", value: settings.auditStartMonth ?? "—" },
    { key: "auditFieldReconcile", value: t(locale, settings.reconcileInvoices ? "yes" : "no") },
  ];

  return (
    <div className="space-y-3">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold">{t(locale, "auditSettingsTitle")}</h1>
        <p className="mt-1 text-sm leading-snug text-muted-foreground">
          {tFormat(locale, "auditSettingsScope", { org: session.company?.name ?? session.organization.name })}
        </p>
      </div>

      {!saved && (
        <p className="rounded-2xl bg-card p-4 text-sm leading-snug text-muted-foreground shadow-sm">
          {t(locale, "auditSettingsDefaults")}
        </p>
      )}

      {canEdit ? (
        <AuditSettingsForm settings={settings} />
      ) : (
        <dl className="divide-y divide-border rounded-2xl bg-card p-4 shadow-sm">
          {rows.map((r) => (
            <div key={r.key} className="flex flex-wrap items-baseline justify-between gap-2 py-2 first:pt-0 last:pb-0">
              <dt className="text-sm">{t(locale, r.key)}</dt>
              <dd className="text-sm font-semibold tabular-nums">{r.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
