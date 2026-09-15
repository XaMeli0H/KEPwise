// Экран загрузки выписки провайдера (спек § 6). Один экран — одно действие: выбрать файл,
// посмотреть, что приедет, загрузить.
//
// Право «просмотр» сюда не пускает: экран целиком про запись (спек § 9). Первый слой —
// гард ниже, второй — `canEditModule` внутри `previewStatement`/`importStatement` и политики
// RLS 151.
import { redirect } from "next/navigation";
import { canEditModule, getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { formatDate } from "@/lib/i18n/datetime";
import { getStatements } from "@/lib/fuel-audit/query";
import { FocusScreen } from "@/components/ui/focus-screen";
import { StatementImport } from "@/components/fuel-audit/statement-import";

export default async function FuelStatementImportPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "fuel")) redirect(homePath(session));
  // Запасной выход — раздел топлива, а не «/login»: право на чтение у человека есть.
  if (!canEditModule(session, "fuel")) redirect("/fuel");

  const locale = resolveLocale(session.profile?.locale);
  const tz = session.organization.timezone;
  const statements = await getStatements(session.organization.id);
  // Ещё ни одной выписки — экран так и говорит, вместо того чтобы молча показать пустую
  // форму (спек § 8): человек должен понимать, первый это файл или очередной.
  const last = statements[0] ?? null;

  return (
    <FocusScreen
      title={t(locale, "fuelStatementUpload")}
      subtitle={last ? null : t(locale, "fuelStatementNoneYet")}
    >
      {last && (
        <div className="rounded-2xl bg-card p-3 text-sm shadow-sm">
          <p className="text-xs text-muted-foreground">{t(locale, "fuelStatementLast")}</p>
          <p className="truncate font-medium">{last.file_name}</p>
          <p className="text-xs text-muted-foreground">
            <span className="tabular-nums">
              {formatDate(last.period_from, tz, locale)} – {formatDate(last.period_to, tz, locale)}
            </span>
            {" · "}
            {tFormat(locale, "fuelStatementDone", {
              new: last.rows_new,
              known: last.rows_known,
            })}
          </p>
        </div>
      )}
      <StatementImport cardFormPath="/cards/registry" tz={tz} />
    </FocusScreen>
  );
}
