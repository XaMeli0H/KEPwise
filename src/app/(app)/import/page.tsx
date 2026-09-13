// src/app/(app)/import/page.tsx
import Link from "next/link";
import { homePath } from "@/lib/auth/home";
import { redirect } from "next/navigation";
import { canEditModule, getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import type { ImportSection } from "@/lib/import/schema";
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
  if (!canAccess) redirect(homePath(session));

  const locale = resolveLocale(session.profile?.locale);
  const configured = await importConfigured(session.organization.id);
  // Листы — по праву записи (то же правило, что и в самом импорте): роль
  // «топливо» не должна получать шаблон сотрудников, который потом откажет.
  const allowed: ImportSection[] = [
    ...(canEditModule(session, "fleet") ? (["vehicles"] as const) : []),
    ...(canEditModule(session, "hr") ? (["employees"] as const) : []),
    ...(canEditModule(session, "fuel") ? (["cards", "fuel"] as const) : []),
    ...(canEditModule(session, "scheduling") ? (["leaves"] as const) : []),
    ...(canEditModule(session, "inspection") || canEditModule(session, "fleet") ? (["damages"] as const) : []),
  ];

  return (
    <div>
      <h1 className="mb-1 text-xl font-semibold">{t(locale, "importTitle")}</h1>
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="text-sm text-muted-foreground">{t(locale, "importDesc")}</p>
        {/* Вход в архив держим рядом с самой загрузкой: человек вспоминает про
            «что я вчера залил» ровно в тот момент, когда пришёл загружать снова. */}
        <Link href="/import/runs" className="text-sm underline">
          {t(locale, "importRunsTitle")}
        </Link>
      </div>
      {/* Без ключа ИИ разбор чужих файлов не работает, но шаблонный — работает:
          мастер показываем всегда, предупреждение ставим над ним. */}
      {!configured && (
        <p className="mb-4 rounded-2xl bg-card p-4 text-sm text-warning">
          {t(locale, "importNotConfigured")}
        </p>
      )}
      <ImportWizard allowed={allowed} />
    </div>
  );
}
