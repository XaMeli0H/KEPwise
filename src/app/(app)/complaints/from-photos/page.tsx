import { redirect } from "next/navigation";
import { getSessionContext, canEditModule, hasAiAccess } from "@/lib/auth/session";
import { todayIn } from "@/lib/i18n/datetime";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getComplaintPeople } from "@/lib/complaints/query";
import { BATCH_KINDS } from "@/lib/complaints/batch";
import { aiOrgConfigured } from "@/lib/ai/client";
import { PhotoBatch } from "@/components/complaints/photo-batch";

export default async function ComplaintsFromPhotosPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!canEditModule(session, "claims")) redirect("/complaints");
  const locale = resolveLocale(session.profile?.locale);
  const orgId = session.organization.id;

  // Без права на ИИ (module_access.ai = "none") каждая бумага падала бы отказом
  // маршрута распознавания — назад к жалобам, где пункта «С фото» и нет.
  if (!hasAiAccess(session)) redirect("/complaints");

  // Ключ и водители независимы — одной волной. Дубли против базы проверяет сам пакет
  // (findComplaintDuplicates по номеру задачи и посылки), не список «за 90 дней».
  const [aiKey, drivers] = await Promise.all([
    aiOrgConfigured(orgId),
    // Все люди для жалоб, уволенные с пометкой: автоопределение может выбрать уволенного, и
    // список с одними работающими показал бы «—», сохранив его id молча.
    getComplaintPeople(orgId, todayIn(session.organization.timezone)),
  ]);
  // Без ИИ-ключа страница не имеет смысла — назад к жалобам.
  if (!aiKey) redirect("/complaints");

  const keys = [
    "cbatchPick",
    "cbatchHint",
    "cbatchProcessing",
    "cbatchFail",
    "cbatchRetry",
    "cbatchDuplicate",
    "cbatchConfirm",
    "cbatchConfirmAll",
    "cbatchSaved",
    "cbatchPhotoFail",
    "cbatchPapers",
    "cbatchTaskExists",
    "cbatchOpenExisting",
    "cbatchParcelExists",
    "cbatchNoParcel",
    "cformDismissed",
    "cformDriverCheck",
    "complaintParcel",
    "aiLimitReached",
    "aiProviderLimit",
    "aiNoAccess",
    "aiUnavailable",
    "aiDisabledByOrg",
    // Отказ распознавания во «Все локации» (photoErrorKey, C8 08.10).
    "allLocPickToEdit",
    // Согласие на ИИ (272): карточка ждёт с «Zustimmen», если человек сказал «Nicht jetzt».
    "aiConsentRequired",
    "aiConsentAgree",
    "error",
  ] as const;
  const labels: Record<string, string> = {};
  for (const k of keys) labels[k] = t(locale, k);
  for (const k of BATCH_KINDS) labels[`ckind_${k}`] = t(locale, `ckind_${k}`);

  return (
    <div className="space-y-4">
      <h1 className="text-lg font-semibold">{t(locale, "cbatchTitle")}</h1>
      <PhotoBatch
        orgId={orgId}
        drivers={drivers}
        labels={labels}
      />
    </div>
  );
}
