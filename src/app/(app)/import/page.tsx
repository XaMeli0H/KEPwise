// src/app/(app)/import/page.tsx
import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { importConfigured } from "@/lib/import/ai";
import { ImportWizard } from "@/components/import/import-wizard";

export default async function ImportPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");

  const canAccess =
    isAdmin(session) ||
    hasModuleAccess(session, "fleet") ||
    hasModuleAccess(session, "fuel");
  if (!canAccess) redirect("/fleet");

  const locale = resolveLocale(session.profile?.locale);
  const configured = await importConfigured(session.organization.id);

  return (
    <div>
      <h1 className="mb-1 text-xl font-semibold">{t(locale, "importTitle")}</h1>
      <p className="mb-4 text-sm text-muted-foreground">{t(locale, "importDesc")}</p>
      {/* Без ключа ИИ разбор чужих файлов не работает, но шаблонный — работает:
          мастер показываем всегда, предупреждение ставим над ним. */}
      {!configured && (
        <p className="mb-4 rounded-2xl bg-card p-4 text-sm text-warning">
          {t(locale, "importNotConfigured")}
        </p>
      )}
      <ImportWizard />
    </div>
  );
}
