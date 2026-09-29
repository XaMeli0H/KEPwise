// Marktzugang в режиме «только чтение» (решение владельца 28.09): документы
// смотрят и скачивают, загрузка и правка закрыты. Кнопки при этом просто
// исчезают — без строки человек не понял бы, куда делась загрузка.
// То же для права «просмотр» (QA 29.09): поля выключены — скажем почему.
import { canWrite } from "@/lib/auth/session";
import { t, type Locale } from "@/lib/i18n/messages";
import type { SessionContext } from "@/types/database";

export function MaReadOnlyNotice({
  session,
  locale,
  canEdit = true,
  editElsewhere = false,
}: {
  session: SessionContext;
  locale: Locale;
  /** Право на правку по базе и подписке (`maPageContext`). */
  canEdit?: boolean;
  /** Правка разрешена в другой организации фирмы, не в активной (R2). */
  editElsewhere?: boolean;
}) {
  if (!canWrite(session)) {
    return (
      <p role="status" className="rounded-2xl border border-warning/40 bg-warning/10 p-3 text-sm">
        {t(locale, "maReadOnlyNotice")}
      </p>
    );
  }
  if (!canEdit) {
    return (
      <p role="status" className="rounded-2xl bg-muted p-3 text-sm text-muted-foreground">
        {t(locale, editElsewhere ? "maEditElsewhereNotice" : "maViewOnlyNotice")}
      </p>
    );
  }
  return null;
}

/**
 * Реестр не открыт: провайдер-наблюдатель без сеанса поддержки (207 пускает
 * провайдера только в сеансе). Без этой строки он видел бы пустые трекеры и
 * решил бы, что у фирмы ничего нет (QA 29.09).
 */
export function MaNoAccess({ locale }: { locale: Locale }) {
  return (
    <div className="space-y-3">
      <h1 className="text-xl font-semibold">{t(locale, "marktzugang")}</h1>
      <p role="status" className="rounded-2xl bg-card p-4 text-sm shadow-sm">
        {t(locale, "maSupportOnly")}
      </p>
    </div>
  );
}
