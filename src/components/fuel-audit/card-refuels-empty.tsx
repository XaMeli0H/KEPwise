// Пустой блок «Заправки» карточки карты — с объяснением, ПОЧЕМУ пусто (ревью RC 0.46, E1).
//
// Топливо одно на фирму (230): выписки лежат в голове компании, из какой бы локации их ни
// грузили. Если выписки у фирмы уже есть, а у карты строк нет, то «появятся, когда загрузишь
// выписку» — неправда: выписки загружены, и в них этой карты нет. Такой ответ человек проверит
// по бумаге, а прежний отправлял его грузить тот же файл второй раз (его отклонит отпечаток).
//
// Серверный компонент: обзор компании читается только тогда, когда блок пуст.
import Link from "next/link";
import { buttonClasses } from "@/components/ui/button";
import { t, type Locale } from "@/lib/i18n/messages";
import { companyHasStatements, getCompanyFuelOverview } from "@/lib/fuel-audit/company-overview";

export async function CardRefuelsEmpty({ orgId, canEdit, locale }: { orgId: string; canEdit: boolean; locale: Locale }) {
  const company = await getCompanyFuelOverview(orgId);
  if (companyHasStatements(company)) {
    return <p className="text-sm text-muted-foreground">{t(locale, "fcNoRefuelsInStatements")}</p>;
  }
  return (
    <>
      <p className="text-sm text-muted-foreground">{t(locale, "fcNoRefuels")}</p>
      {canEdit && (
        <Link href="/fuel/transactions/import" className={buttonClasses("secondary", "mt-2")}>
          {t(locale, "fuelStatementUpload")}
        </Link>
      )}
    </>
  );
}
