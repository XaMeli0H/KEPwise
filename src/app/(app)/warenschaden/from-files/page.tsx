// «Из файлов» (спек «Приход бумаги», п. 2): пачка бумаг Auftraggeber → карточки по посылкам →
// подтверждение по одной и всех. `?parcel=<номер>` — ссылка «Бумага пришла» с карточки
// ожидаемого: номер подставляется файлам, у которых его не прочиталось.
// Права на ИИ здесь не требуются: текстовый PDF читается шаблоном; скан без ИИ даёт
// пустую карточку с причиной отказа (п. 9).
import { redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { getSessionContext, canEditModule } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { todayIn } from "@/lib/i18n/datetime";
import { getComplaintPeople } from "@/lib/warenschaden/people-server";
import { getWarenschadenExtraParcels, getWarenschadenList } from "@/lib/warenschaden/query";
import { existingByParcel } from "@/lib/warenschaden/batch";
import { FileBatch } from "@/components/warenschaden/file-batch";

export default async function WarenschadenFromFilesPage({
  searchParams,
}: {
  searchParams: Promise<{ parcel?: string }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!canEditModule(session, "claims")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const orgId = session.organization.id;
  const timeZone = session.organization.timezone || "Europe/Berlin";
  const { parcel: rawParcel } = await searchParams;
  // Номер посылки любого вида (у Auftraggeber бывают и буквенные ссылки): только обрезка пробелов
  // и предел длины. Значение из адреса уходит в подпись (React экранирует) и в группировку.
  const parcel = (rawParcel ?? "").trim();
  const fallbackParcel = parcel.length <= 40 ? parcel : "";

  // Одна волна: люди для выбора водителя и требования организации — для групп без UHB
  // («Приложить к существующему»).
  const [people, claims, extraParcels] = await Promise.all([
    getComplaintPeople(orgId, todayIn(timeZone)),
    getWarenschadenList(orgId, { strict: true, timeZone }),
    getWarenschadenExtraParcels(orgId),
  ]);

  return (
    <div className="space-y-4">
      <h1 className="page-title">{t(locale, "uhbBatchTitle")}</h1>
      <FileBatch
        orgId={orgId}
        people={people}
        existing={existingByParcel(claims, extraParcels)}
        fallbackParcel={fallbackParcel}
      />
    </div>
  );
}
