// Marktzugang в режиме «только чтение» (решение владельца 28.09): документы
// смотрят и скачивают, загрузка и правка закрыты. Кнопки при этом просто
// исчезают — без строки человек не понял бы, куда делась загрузка.
import { canWrite } from "@/lib/auth/session";
import { t, type Locale } from "@/lib/i18n/messages";
import type { SessionContext } from "@/types/database";

export function MaReadOnlyNotice({ session, locale }: { session: SessionContext; locale: Locale }) {
  if (canWrite(session)) return null;
  return (
    <p role="status" className="rounded-2xl border border-warning/40 bg-warning/10 p-3 text-sm">
      {t(locale, "maReadOnlyNotice")}
    </p>
  );
}
