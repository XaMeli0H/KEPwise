// src/app/(app)/marktzugang/documents/page.tsx — Marktzugang: 32 документа листа
// заказчика «Dokument / Unterlagen — Unternehmer» (GLS/DPD, 137) в порядке бумаги:
// 1–14 нужны для договора и ad-hoc, 15–32 — только для договора. Загрузка
// PDF/сканов, история версий, статусы, «Nicht zutreffend».
import { MaReadOnlyNotice } from "@/components/marktzugang/read-only-notice";
import Link from "next/link";
import { homePath } from "@/lib/auth/home";
import { redirect } from "next/navigation";
import { NachweisCard } from "@/components/marktzugang/nachweis-card";
import { canEditModule, canWrite, getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { todayIn } from "@/lib/i18n/datetime";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { NACHWEIS_RULES, isDocRequired, type NachweisGroup } from "@/lib/marktzugang/nachweise";
import { getMaNachweise, getMaProfile } from "@/lib/marktzugang/query";
import { getSignedUrls } from "@/lib/storage/client";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { MA_DOCUMENT_TYPES } from "@/types/database";

const GROUPS: { group: NachweisGroup; labelKey: string }[] = [
  { group: "both", labelKey: "maGroupBoth" },
  { group: "contract", labelKey: "maGroupContract" },
];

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
  // Удаление — админское действие вне canEditModule, поэтому гейт подписки
  // здесь свой: в режиме только-чтения кнопка «Удалить» иначе оставалась видна,
  // а отказ гарда объяснялся «нет прав».
  const admin = isAdmin(session) && canWrite(session);
  const today = todayIn(session.organization.timezone);

  const [{ documents, gueterkraftRequired }, profile] = await Promise.all([
    getMaNachweise(session.organization.id),
    getMaProfile(session.organization.id),
  ]);
  const filePaths = documents
    .map((d) => d.file_path)
    .filter((p): p is string => Boolean(p));
  const signedUrls = await getSignedUrls(STORAGE_BUCKETS.documents, filePaths, 3600);

  // Заявление уже подано, только если профиль есть и его статус сдвинулся с
  // «не подано» — так же, как buildReadinessInput в readiness.ts (страница и
  // индекс готовности не должны разойтись).
  const registrationStarted = profile !== null && profile.bnetza_status !== "not_submitted";

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">{t(locale, "maDocumentsTitle")}</h1>
        {/* Это выход к обзору модуля, а не отмена действия: «Abbrechen» на
            списке документов спрашивает «отменить что?» — и попадает на снимок
            лендинга именно в таком виде. */}
        <Link href="/marktzugang" className="text-xs text-muted-foreground hover:underline">
          ← {t(locale, "back")}
        </Link>
      </div>

      <p className="rounded-2xl bg-card p-3 text-xs text-muted-foreground shadow-sm">
        Dokument / Unterlagen — Unternehmer (GLS / DPD)
      </p>
      <MaReadOnlyNotice session={session} locale={locale} />

      {/* Карточки короткие; формы — в меню «⋯» каждой карточки (само знает canEdit/isAdmin). */}
      <div className="space-y-3">
        {GROUPS.map(({ group, labelKey }) => (
          <div key={group} className="space-y-3">
            <p className="px-1 pt-1 text-sm font-semibold">{t(locale, labelKey)}</p>
            {MA_DOCUMENT_TYPES.filter((docType) => NACHWEIS_RULES[docType].group === group).map((docType) => {
              const entries = documents.filter((d) => d.doc_type === docType);
              const required = isDocRequired(docType, { gueterkraftRequired, registrationStarted });
              return (
                <NachweisCard
                  key={docType}
                  orgId={session.organization!.id}
                  locale={locale}
                  docType={docType}
                  entries={entries}
                  required={required}
                  today={today}
                  signedUrls={signedUrls}
                  canEdit={canEdit}
                  isAdmin={admin}
                />
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
