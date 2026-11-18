// src/app/(app)/import/page.tsx
import Link from "next/link";
import { homePath } from "@/lib/auth/home";
import { redirect } from "next/navigation";
import { canEditModule, getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { allowedImportSections } from "@/lib/import/template-access";
import type { ImportSection } from "@/lib/import/schema";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { aiOrgStatus } from "@/lib/ai/client";
import { importUploadState, UPLOAD_STATE_KEYS } from "@/lib/import/access-state";
import { ImportWizard } from "@/components/import/import-wizard";

// Импорт штрафов за годы (сотни строк: сопоставление, запись, архив) идёт server action
// этой страницы и дольше обычного лимита функции. `maxDuration` страницы действует и на
// её server actions (docs: route-segment-config/maxDuration), иначе Vercel оборвал бы
// запись посреди партии.
export const maxDuration = 300;

export default async function ImportPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");

  const canAccess =
    isAdmin(session) ||
    hasModuleAccess(session, "fleet") ||
    hasModuleAccess(session, "fuel") ||
    // Лист сотрудников грузит кадровик (`hr`): архив его пускает, маршрут разбора и
    // allowedImportSections — тоже, а страница отправляла домой (17.11.2026).
    hasModuleAccess(session, "hr") ||
    // «Инвентарь» (225): лист «Inventar» грузит и тот, у кого только этот раздел, —
    // но с правом ПРАВКИ (M14): с одним просмотром здесь нечего делать, мастер
    // был бы пуст, а ссылка в «Инструментах» и так требует правку.
    canEditModule(session, "inventory") ||
    // Лист «Bußgelder» (штрафы): тот, у кого только «ДТП и штрафы» с правкой.
    canEditModule(session, "incidents");
  if (!canAccess) redirect(homePath(session));

  const locale = resolveLocale(session.profile?.locale);
  const aiStatus = await aiOrgStatus(session.organization.id);
  // Листы — по праву записи (то же правило, что и в самом импорте и в
  // маршруте шаблона): роль «топливо» не получает шаблон сотрудников.
  const allowed: ImportSection[] = allowedImportSections(session);
  // Нет ни одного листа — зона файла бессмысленна: любой файл получил бы 403, а это
  // читалось как «файл плохой» (17.11.2026). Называем причину вместо мастера.
  const uploadState = importUploadState(session, allowed.length);

  return (
    <div>
      <h1 className="mb-1 page-title">{t(locale, "importTitle")}</h1>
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
      {aiStatus !== "ready" && (
        <p className="mb-4 rounded-2xl bg-card p-4 text-sm text-warning">
          {t(locale, aiStatus === "off" ? "aiDisabledByOrg" : "importNotConfigured")}
        </p>
      )}
      {uploadState === "ok" ? (
        <ImportWizard allowed={allowed} />
      ) : (
        <p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground">
          {t(locale, UPLOAD_STATE_KEYS[uploadState])}
        </p>
      )}
    </div>
  );
}
