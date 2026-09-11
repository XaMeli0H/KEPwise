// src/app/(app)/marktzugang/documents/page.tsx — Marktzugang: реестр Nachweise
// (9 справок фирмы, § 6 PostG), загрузка PDF/сканов, история версий, статусы.
import Link from "next/link";
import { homePath } from "@/lib/auth/home";
import { redirect } from "next/navigation";
import { NachweisCard } from "@/components/marktzugang/nachweis-card";
import { canEditModule, getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { exemptionRoute, isDocRequired, EXEMPTION_LABEL_KEY } from "@/lib/marktzugang/exemptions";
import { getMaNachweise, getMaProfile } from "@/lib/marktzugang/query";
import { getSignedUrls } from "@/lib/storage/client";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { MA_DOCUMENT_TYPES } from "@/types/database";
import type { MaDocumentType } from "@/types/database";

// until_expiry-типы: valid_until вводится вручную (для остальных цикл считает
// его сам из issued_on — см. NACHWEIS_RULES/nachweisValidUntil).
const UNTIL_EXPIRY_TYPES: MaDocumentType[] = ["gueterkraft_lizenz"];

export default async function MaDocumentsPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "compliance")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  // view-уровень видит реестр, но не редактирует (сервер всё равно проверит).
  // Без `isAdmin ||`: canEditModule уже включает админа И гейт подписки. С обходом
  // кнопки оставались активными в режиме только чтения, а отказ гарда говорил
  // администратору «обратись к администратору».
  const canEdit = canEditModule(session, "compliance");
  const admin = isAdmin(session);
  const today = new Date().toISOString().slice(0, 10);

  const [{ documents, gueterkraftRequired }, profile] = await Promise.all([
    getMaNachweise(session.organization.id),
    getMaProfile(session.organization.id),
  ]);
  const filePaths = documents
    .map((d) => d.file_path)
    .filter((p): p is string => Boolean(p));
  const signedUrls = await getSignedUrls(STORAGE_BUCKETS.documents, filePaths, 3600);

  const route = exemptionRoute(documents, today);
  // Заявление уже подано, только если профиль есть и его статус сдвинулся с
  // «не подано» — так же, как buildReadinessInput в readiness.ts (страница и
  // индекс готовности не должны разойтись).
  const registrationStarted = profile !== null && profile.bnetza_status !== "not_submitted";
  const routeLabelKey = EXEMPTION_LABEL_KEY[route];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">{t(locale, "maDocumentsTitle")}</h1>
        <Link href="/marktzugang" className="text-xs text-muted-foreground hover:underline">
          ✕ {t(locale, "cancel")}
        </Link>
      </div>

      <div className="rounded-2xl bg-card p-3 text-xs text-muted-foreground shadow-sm">
        <p>{t(locale, routeLabelKey)}</p>
        {(route === "gueterkraft" || route === "zuverlaessigkeit") && (
          <p className="mt-1">{t(locale, "maExemptionHint")}</p>
        )}
      </div>

      {/* min-w-0: сбрасывает дефолтный min-inline-size fieldset'а, иначе ломается mobile
          (см. /marktzugang/subcontractors). Delete-кнопка копий гейтится отдельно по isAdmin —
          admin всегда имеет canEdit=true (bypass), конфликта с fieldset нет. */}
      <fieldset disabled={!canEdit} className="min-w-0 space-y-3">
        {MA_DOCUMENT_TYPES.map((docType) => {
          const entries = documents.filter((d) => d.doc_type === docType);
          const required = isDocRequired(docType, route, { gueterkraftRequired, registrationStarted });
          return (
            <NachweisCard
              key={docType}
              locale={locale}
              docType={docType}
              entries={entries}
              required={required}
              routeLabelKey={routeLabelKey}
              today={today}
              signedUrls={signedUrls}
              showValidUntil={UNTIL_EXPIRY_TYPES.includes(docType)}
              canEdit={canEdit}
              isAdmin={admin}
            />
          );
        })}
      </fieldset>
    </div>
  );
}
