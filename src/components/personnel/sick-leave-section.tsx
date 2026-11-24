// src/components/personnel/sick-leave-section.tsx
import { SickLeaveAddForm } from "@/components/personnel/sick-leave-add-form";
import { sickLeaveStats } from "@/lib/personnel/sick-leave";
import { dateIn, formatDate } from "@/lib/i18n/datetime";
import { SickLeaveEndButton, SickLeaveRowActions } from "@/components/personnel/sick-leave-row-actions";
import { SickCertControls, SickCertDetachButton } from "@/components/personnel/sick-leave-cert-controls";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import { SICK_NO_CERT_REASON_KEY, addIsoDays, sickCertState } from "@/lib/personnel/sick-certificate";
import type { SickLeave, SickLeaveCertificate } from "@/types/database";

/** Больничный со сканами (186): вложение `sick_leave_certificates`, [] без права. */
export type SickLeaveWithCertificates = SickLeave & {
  certificates: Pick<SickLeaveCertificate, "id" | "file_path" | "kind" | "created_at">[];
};

export function SickLeaveSection({
  orgId,
  employeeId,
  leaves,
  certificateUrls = {},
  today,
  locale,
  timezone,
  returnTo,
  showList = true,
  showAdd = true,
  canEdit = true,
  canSeeSickNotes = false,
  focusLeaveId,
}: {
  orgId: string;
  employeeId: string;
  leaves: SickLeaveWithCertificates[];
  /** Подписанные ссылки на сканы по пути; нет ссылки — нет файла или ключа. */
  certificateUrls?: Record<string, string>;
  /**
   * Право видеть сканы (hr|scheduling). Автопарк видит строки больничных, но
   * не сканы — ему не показываем ни скан, ни «ждём скан» (это было бы враньём).
   */
  canSeeSickNotes?: boolean;
  /** Больничный, к которому пришли из ленты напоминаний (?leave=<id>). */
  focusLeaveId?: string;
  today: string;
  locale: Locale;
  /** Часовой пояс фирмы: день загрузки скана и состояние «ждём скан» считаются в нём. */
  timezone: string | null;
  /** Куда уйти после записи — когда форма открыта отдельным экраном. */
  returnTo?: string;
  showList?: boolean;
  showAdd?: boolean;
  canEdit?: boolean;
}) {
  const stats = sickLeaveStats(leaves, today);

  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      {showList && (
        <>
      <div className="mb-3 flex items-center justify-between">
        <p className="text-sm font-semibold">{t(locale, "sickLeaves")}</p>
        {/* «0 · 0d» без подписей не читается. При нуле — словами. */}
        {leaves.length > 0 && (
          <span className="text-xs text-muted-foreground">
            {stats.episodes} · {stats.totalDays} {t(locale, "daysShort")}
            {stats.currentlyOff ? ` · ${t(locale, "currentlyOff")}` : ""}
          </span>
        )}
      </div>

      <ul className="space-y-2">
        {leaves.length === 0 && <li className="text-sm text-muted-foreground">{t(locale, "sickNone")}</li>}
        {leaves.map((leave) => (
          <li
            key={leave.id}
            id={`leave-${leave.id}`}
            className={`scroll-mt-20 rounded-xl border p-3 text-sm ${
              focusLeaveId === leave.id ? "border-accent ring-2 ring-accent/40" : "border-border"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
            <span>
              {t(locale, "sickFrom")} {formatDate(leave.starts_on, null, locale)}{" "}
              {leave.ends_on
                ? `${t(locale, "sickUntil")} ${formatDate(leave.ends_on, null, locale)}`
                : `(${t(locale, "ongoing")})`}
            </span>
            {canEdit && !leave.ends_on && <SickLeaveEndButton leaveId={leave.id} employeeId={employeeId} />}
            </div>
            {canSeeSickNotes ? (
              <SickCertBlock
                leave={leave}
                urls={certificateUrls}
                today={today}
                locale={locale}
                timezone={timezone}
                canEdit={canEdit}
                orgId={orgId}
                employeeId={employeeId}
                focused={focusLeaveId === leave.id}
              />
            ) : (
              leave.note && <p className="mt-1 text-xs text-muted-foreground">{leave.note}</p>
            )}
            {canEdit && (
              <SickLeaveRowActions
                // Даты в ключе: после сохранения строка приходит с новыми датами,
                // и поля пересоздаются с ними, а не держат старое состояние.
                key={`${leave.id}:${leave.starts_on}:${leave.ends_on ?? ""}`}
                leave={leave}
                employeeId={employeeId}
              />
            )}
          </li>
        ))}
      </ul>
        </>
      )}

      {showAdd && canEdit && (
        <div className={showList ? "mt-4 border-t border-border pt-4" : ""}>
          {/* Подпись нужна, только когда форма стоит под списком: на отдельном
              экране заголовок уже есть в шапке, и второй читается как ошибка. */}
          <SickLeaveAddForm
            orgId={orgId}
            employeeId={employeeId}
            returnTo={returnTo}
            showTitle={showList}
            withoutScan={canSeeSickNotes ? sickLeavesWithoutScan(leaves, today, timezone, locale) : []}
          />
        </div>
      )}
    </section>
  );
}

/**
 * Недавние записи без скана — кандидаты на «приложить к ней» вместо второго
 * больничного (прогулка 26.09, B1). Общая для формы в карточке и для формы
 * отсутствия в календаре.
 */
export function sickLeavesWithoutScan(
  leaves: SickLeaveWithCertificates[],
  today: string,
  timezone: string | null,
  locale: Locale,
): { id: string; label: string }[] {
  return leaves
    .filter((l) => {
      const state = certState(l, today, timezone);
      return (
        (state === "pending" || state === "overdue" || state === "legacy") &&
        (!l.ends_on || l.ends_on >= addIsoDays(today, -30))
      );
    })
    .map((l) => ({ id: l.id, label: formatDate(l.starts_on, null, locale) }));
}

function certState(leave: SickLeaveWithCertificates, today: string, timezone: string | null) {
  return sickCertState(
    {
      starts_on: leave.starts_on,
      ends_on: leave.ends_on,
      created_at: leave.created_at,
      createdDay: dateIn(leave.created_at, timezone),
      certificates: leave.certificates.length,
      no_certificate_at: leave.no_certificate_at,
    },
    today,
  );
}

/**
 * Сканы и их состояние у одной записи (186). Состояние считает та же функция,
 * что и лента напоминаний, — серое «ждём» и жёлтое «нет» совпадают с лентой.
 */
function SickCertBlock({
  leave,
  urls,
  today,
  locale,
  timezone,
  canEdit,
  orgId,
  employeeId,
  focused,
}: {
  leave: SickLeaveWithCertificates;
  urls: Record<string, string>;
  today: string;
  locale: Locale;
  timezone: string | null;
  canEdit: boolean;
  orgId: string;
  employeeId: string;
  focused: boolean;
}) {
  const state = certState(leave, today, timezone);
  const certs = [...leave.certificates].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const reason = leave.no_certificate_reason;
  return (
    <div className="mt-1 text-xs">
      {certs.length > 0 && (
        <ul className="space-y-1">
          {certs.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-2">
              {urls[c.file_path] ? (
                <a href={urls[c.file_path]} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">
                  📎 {t(locale, c.kind === "follow_up" ? "sickCertFollowUp" : "sickCertInitial")}
                </a>
              ) : (
                <span>📎 {t(locale, c.kind === "follow_up" ? "sickCertFollowUp" : "sickCertInitial")}</span>
              )}
              <span className="text-muted-foreground">{formatDate(c.created_at, timezone, locale)}</span>
              {canEdit && <SickCertDetachButton certificateId={c.id} />}
            </li>
          ))}
        </ul>
      )}
      {state === "marked" && reason && (
        <p className="text-muted-foreground">
          {tFormat(locale, "sickNoCertMarked", {
            reason:
              t(locale, SICK_NO_CERT_REASON_KEY[reason]) +
              (reason === "other" && leave.no_certificate_note ? ` — ${leave.no_certificate_note}` : ""),
          })}
        </p>
      )}
      {state === "not_needed" && <p className="text-muted-foreground">{t(locale, "sickCertNotNeeded")}</p>}
      {state === "pending" && <p className="text-muted-foreground">{t(locale, "sickCertPending")}</p>}
      {state === "overdue" && (
        <p className="font-medium text-warning">
          {tFormat(locale, "sickCertOverdue", { date: formatDate(leave.starts_on, null, locale) })}
        </p>
      )}
      {/* Записи до правила 26.09 и история задним числом: скана нет и не ждём — говорим прямо, а не молчим. */}
      {state === "legacy" && <p className="text-warning">{t(locale, "sickCertMissing")}</p>}
      {leave.note && <p className="text-muted-foreground">{leave.note}</p>}
      {canEdit && (
        <SickCertControls
          orgId={orgId}
          employeeId={employeeId}
          leaveId={leave.id}
          hasCertificates={certs.length > 0}
          marked={Boolean(leave.no_certificate_at)}
          defaultOpen={focused && certs.length === 0}
        />
      )}
    </div>
  );
}
