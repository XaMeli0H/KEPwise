// Меню «⋯» вкладки «Аудит» (спек § 4.1): цены, файлы и откат, пороги аудита и — тем, кто
// может писать в топливо, — загрузка файла. С 03.11 (владелец) здесь же обе истории:
// передач карт (право то же, что у аудита) и передач машин — только тем, кто видит
// автопарк, иначе пункт вёл бы на отказ. Пункты — обычные ссылки на прежние адреса.
import { SectionMenu, type SectionMenuItem } from "@/components/ui/section-menu";
import { t, type Locale } from "@/lib/i18n/messages";

export function AuditMenu({ locale, canEdit, canFleet }: { locale: Locale; canEdit: boolean; canFleet: boolean }) {
  const items: SectionMenuItem[] = [
    ...(canEdit ? [{ label: t(locale, "fuelMenuUpload"), href: "/fuel/transactions/import", icon: "plus" as const }] : []),
    { label: t(locale, "fcHoTitle"), href: "/cards/handovers", icon: "clock" },
    ...(canFleet ? [{ label: t(locale, "vhHoTitle"), href: "/fleet/handovers", icon: "clock" as const }] : []),
    { label: t(locale, "fuelPricesTitle"), href: "/fuel/prices", icon: "list" },
    { label: t(locale, "fuelMenuFiles"), href: "/fuel/transactions/statements", icon: "file" },
    { label: t(locale, "cardsAuditSettings"), href: "/fuel/settings", icon: "settings" },
  ];
  return <SectionMenu items={items} />;
}
