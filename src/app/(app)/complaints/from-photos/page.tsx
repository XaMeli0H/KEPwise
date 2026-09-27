import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext, canEditModule, hasAiAccess } from "@/lib/auth/session";
import { todayIn } from "@/lib/i18n/datetime";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getComplaintDrivers, getRecentParcelNumbers } from "@/lib/complaints/query";
import { typeLabel } from "@/lib/complaints/labels";
import { orgSecretConfigured } from "@/lib/platform/secrets";
import { PhotoBatch } from "@/components/complaints/photo-batch";
import type { ComplaintType } from "@/types/database";

export default async function ComplaintsFromPhotosPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!canEditModule(session, "claims")) redirect("/complaints");
  const locale = resolveLocale(session.profile?.locale);
  const orgId = session.organization.id;

  // Без права на ИИ (module_access.ai = "none") каждая бумага падала бы отказом
  // маршрута распознавания — назад к жалобам, где пункта «С фото» и нет.
  if (!hasAiAccess(session)) redirect("/complaints");

  // Ключ, водители и номера посылок независимы — одной волной.
  const [aiKey, drivers, parcels] = await Promise.all([
    orgSecretConfigured(orgId, "ANTHROPIC_API_KEY"),
    getComplaintDrivers(orgId),
    getRecentParcelNumbers(orgId, todayIn(session.organization.timezone)),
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
    "complaintParcel",
    "aiLimitReached",
    "aiProviderLimit",
    "aiNoAccess",
    "aiUnavailable",
    "error",
  ] as const;
  const labels: Record<string, string> = {};
  for (const k of keys) labels[k] = t(locale, k);
  for (const tp of ["damage", "loss", "delay", "other"] as ComplaintType[]) {
    labels[`ctype_${tp}`] = typeLabel(tp, locale);
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <Link href="/complaints" className="text-muted-foreground">
          ←
        </Link>
        <h1 className="text-lg font-semibold">{t(locale, "cbatchTitle")}</h1>
      </div>
      <PhotoBatch
        orgId={orgId}
        drivers={drivers}
        existingParcels={[...parcels]}
        labels={labels}
      />
    </div>
  );
}
