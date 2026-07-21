// src/components/personnel/ausweis-notice-section.tsx — § 2a SchwarzArbG:
// журнал вручений уведомления работнику (append-only, см. миграцию 070).
// Рендерится только для водителей (e.is_driver), своя карточка рядом с
// секцией документов карточки сотрудника — паттерн см. documents-section.tsx.
import { recordAusweisNotice } from "@/lib/actions/personnel";
import { SubmitButton } from "@/components/ui/submit-button";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";

export interface AusweisNoticeRow {
  id: string;
  notified_on: string;
  url: string | null;
}

export function AusweisNoticeSection({
  employeeId,
  notices,
  locale,
  canEdit,
}: {
  employeeId: string;
  notices: AusweisNoticeRow[];
  locale: Locale;
  canEdit: boolean;
}) {
  async function record() {
    "use server";
    await recordAusweisNotice({ employee_id: employeeId });
  }

  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-sm font-semibold">{t(locale, "ausweisNoticeTitle")}</p>
        <a
          href={`/employees/${employeeId}/ausweis-notice`}
          target="_blank"
          rel="noopener noreferrer"
          className="shrink-0 text-xs font-medium text-blue-600 hover:underline"
        >
          {t(locale, "ausweisNoticeOpen")}
        </a>
      </div>

      {notices.length === 0 ? (
        <span className="inline-flex rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-700">
          {t(locale, "ausweisNoticeNone")}
        </span>
      ) : (
        <ul className="space-y-1.5">
          {notices.map((n) => (
            <li key={n.id} className="flex items-center justify-between gap-2 text-sm">
              <span>{tFormat(locale, "ausweisNoticeAt", { date: n.notified_on })}</span>
              {n.url && (
                <a
                  href={n.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="shrink-0 text-xs text-blue-600 hover:underline"
                >
                  ↗
                </a>
              )}
            </li>
          ))}
        </ul>
      )}

      {canEdit && (
        <form action={record} className="mt-3">
          <SubmitButton variant="secondary" className="w-full">
            {t(locale, "ausweisNoticeRecord")}
          </SubmitButton>
        </form>
      )}
    </div>
  );
}
