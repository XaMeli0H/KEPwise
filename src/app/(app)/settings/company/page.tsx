// «Компания»: название и часовой пояс (право «Настройки компании»), локации, связанные
// фирмы, подписка и счёт — каждый пункт по своему праву, как было в общей ленте.
import { redirect } from "next/navigation";
import { HubLink } from "@/components/ui/hub-link";
import { OrgNameForm } from "@/components/settings/org-name-form";
import { SettingsShell } from "@/components/settings/settings-shell";
import { TimezoneForm } from "@/components/settings/timezone-form";
import { canEditModule, canWrite, getSessionContext, hasModuleEditRight, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { orgEditState } from "@/lib/settings/org-edit";
import { settingsAccess } from "@/lib/settings/sections";

export default async function SettingsCompanyPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  const locale = resolveLocale(session.profile?.locale);
  const a = settingsAccess(session);
  // Просмотр настроек компании — не правка (B3): формы видны, но закрыты, и одна строка
  // объясняет почему. Админ в режиме «только чтение» по подписке формы видит открытыми:
  // причину (подписка) форма называет при сохранении.
  // Сотрудник с правом при «только чтение» — отдельная строка про подписку, не «нет прав».
  const editState = orgEditState({
    canEdit: canEditModule(session, "org"),
    hasRight: hasModuleEditRight(session, "org"),
    isAdmin: isAdmin(session),
    canWrite: canWrite(session),
  });
  const canEditOrg = editState === "edit";

  return (
    <SettingsShell session={session} locale={locale} active="company">
      {a.org && editState !== "edit" && (
        <p className="px-1 text-xs text-muted-foreground">
          {t(locale, editState === "subscription" ? "billingReadOnlyBanner" : "errNoRightsHere")}
        </p>
      )}
      <fieldset disabled={!canEditOrg} className="contents">
        {a.org && session.membership && session.organization.parent_id === null && (
          <section className="rounded-2xl bg-card p-4 shadow-sm">
            <p className="mb-2 text-sm font-medium">{t(locale, "orgName")}</p>
            <OrgNameForm value={session.organization.name} />
          </section>
        )}
        {a.org && (
          <section className="rounded-2xl bg-card p-4 shadow-sm">
            <p className="mb-2 text-sm font-medium">{t(locale, "timezone")}</p>
            <TimezoneForm value={session.organization.timezone ?? "Europe/Berlin"} />
          </section>
        )}
      </fieldset>
      {/* Депо (127): список площадок компании, создание, переименование. */}
      {a.depots && <HubLink href="/settings/depots" icon="grid" title={t(locale, "depots")} desc={t(locale, "depotsDesc")} />}
      {/* Связанные фирмы (236): свойство головной фирмы, в локации раздела нет;
          видит владелец или админ, подтверждает и рвёт только владелец. */}
      {a.linked && <HubLink href="/settings/linked" icon="swap" title={t(locale, "lnkTitle")} desc={t(locale, "lnkDesc")} />}
      {/* Подписка и счёт (142): клиент видит те же числа, что и мы в кабинете. */}
      {a.billing && <HubLink href="/settings/billing" icon="euro" title={t(locale, "billingMyTitle")} desc={t(locale, "billingMyDesc")} />}
    </SettingsShell>
  );
}
