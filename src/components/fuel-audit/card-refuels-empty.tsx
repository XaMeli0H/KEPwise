// Пустой блок «Заправки» карточки карты — с объяснением, ПОЧЕМУ пусто (ревью RC 0.46, E1).
//
// Выписку Hoyer получает ФИРМА (решение владельца 28.09), и лежит она в одной локации. Если
// выписки в компании уже есть, а у карты строк нет, то «появятся, когда загрузишь выписку»
// — неправда: выписки загружены, и в них этой карты нет. Такой ответ человек проверит по
// бумаге, а прежний отправлял его грузить файл второй раз (в депо — задвоение, 201).
//
// Серверный компонент: обзор компании читается только тогда, когда блок пуст.
import Link from "next/link";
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
        <Link href="/fuel/transactions/import" className="mt-2 inline-block text-sm font-medium text-accent underline">
          {t(locale, "fuelStatementUpload")}
        </Link>
      )}
    </>
  );
}
