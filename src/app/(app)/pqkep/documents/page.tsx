// src/app/(app)/pqkep/documents/page.tsx — PQ-KEP: реестр Nachweise (10 справок фирмы),
// загрузка PDF/сканов, история версий, статусы обновления.
import Link from "next/link";
import { redirect } from "next/navigation";
import { NachweisCard } from "@/components/pqkep/nachweis-card";
import { canEditModule, getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getPqNachweise } from "@/lib/pqkep/query";
import { getSignedUrls } from "@/lib/storage/client";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { PQ_DOCUMENT_TYPES } from "@/types/database";
import type { PqDocumentType } from "@/types/database";

// until_expiry-типы: valid_until вводится вручную (для остальных цикл считает
// его сам из issued_on — см. NACHWEIS_RULES/nachweisValidUntil).
const UNTIL_EXPIRY_TYPES: PqDocumentType[] = ["bg_verkehr", "gueterkraft_lizenz"];

export default async function PqDocumentsPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "compliance")) redirect("/fleet");
  const locale = resolveLocale(session.profile?.locale);
  // view-уровень видит реестр, но не редактирует (сервер всё равно проверит).
  const canEdit = isAdmin(session) || canEditModule(session, "compliance");
  const admin = isAdmin(session);
  const today = new Date().toISOString().slice(0, 10);

  const { documents, gueterkraftRequired } = await getPqNachweise(session.organization.id);
  const filePaths = documents
    .map((d) => d.file_path)
    .filter((p): p is string => Boolean(p));
  const signedUrls = await getSignedUrls(STORAGE_BUCKETS.documents, filePaths, 3600);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">{t(locale, "maDocumentsTitle")}</h1>
        <Link href="/pqkep" className="text-xs text-muted-foreground hover:underline">
          ✕ {t(locale, "cancel")}
        </Link>
      </div>

      {/* min-w-0: сбрасывает дефолтный min-inline-size fieldset'а, иначе ломается mobile
          (см. /pqkep/data). Delete-кнопка истории гейтится отдельно по isAdmin —
          admin всегда имеет canEdit=true (bypass), конфликта с fieldset нет. */}
      <fieldset disabled={!canEdit} className="min-w-0 space-y-3">
        {PQ_DOCUMENT_TYPES.map((docType) => {
          const entries = documents.filter((d) => d.doc_type === docType);
          // Güterkraftverkehrslizenz нужна только при N2/N3 в парке — остальные 9
          // типов обязательны всегда.
          const required = docType === "gueterkraft_lizenz" ? gueterkraftRequired : true;
          return (
            <NachweisCard
              key={docType}
              locale={locale}
              docType={docType}
              entries={entries}
              required={required}
              today={today}
              signedUrls={signedUrls}
              showValidUntil={UNTIL_EXPIRY_TYPES.includes(docType)}
              showLabel={docType === "krankenkasse"}
              canEdit={canEdit}
              isAdmin={admin}
            />
          );
        })}
      </fieldset>
    </div>
  );
}
