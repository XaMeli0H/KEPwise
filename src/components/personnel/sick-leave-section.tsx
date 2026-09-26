// src/components/personnel/sick-leave-section.tsx
import { endSickLeave } from "@/lib/actions/personnel";
import { SickLeaveAddForm } from "@/components/personnel/sick-leave-add-form";
import { sickLeaveStats } from "@/lib/personnel/sick-leave";
import { formatDate, todayIn } from "@/lib/i18n/datetime";
import { SickLeaveRowActions } from "@/components/personnel/sick-leave-row-actions";
import { t, type Locale } from "@/lib/i18n/messages";
import type { SickLeave } from "@/types/database";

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
}: {
  orgId: string;
  employeeId: string;
  leaves: SickLeave[];
  /** Подписанные ссылки на сканы по пути (182); нет ссылки — нет права или файла. */
  certificateUrls?: Record<string, string>;
  today: string;
  locale: Locale;
  /** Часовой пояс фирмы: «сегодня» для закрытия больничного берётся из него. */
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
            {stats.episodes} · {stats.totalDays}d
            {stats.currentlyOff ? ` · ${t(locale, "currentlyOff")}` : ""}
          </span>
        )}
      </div>

      <ul className="space-y-2">
        {leaves.length === 0 && <li className="text-sm text-muted-foreground">{t(locale, "sickNone")}</li>}
        {leaves.map((leave) => (
          <li key={leave.id} className="rounded-xl border border-border p-3 text-sm">
            <div className="flex items-center justify-between gap-2">
            <span>
              {t(locale, "sickFrom")} {formatDate(leave.starts_on, null, locale)}{" "}
              {leave.ends_on
                ? `${t(locale, "sickUntil")} ${formatDate(leave.ends_on, null, locale)}`
                : `(${t(locale, "ongoing")})`}
            </span>
            {canEdit && !leave.ends_on && (
              <form
                action={async () => {
                  "use server";
                  await endSickLeave({
                    id: leave.id,
                    employee_id: employeeId,
                    // Считаем в момент нажатия, а не при отрисовке (вкладка могла
                    // висеть открытой через полночь) — и в поясе ФИРМЫ: UTC с
                    // полуночи до двух ночи по Берлину даёт вчера, а вчера может
                    // быть раньше начала больничного, и база отвечала отказом с
                    // сырым текстом ограничения.
                    ends_on: todayIn(timezone),
                  });
                }}
              >
                <button
                  type="submit"
                  className="text-xs text-blue-600 hover:underline"
                >
                  {t(locale, "endSickLeave")}
                </button>
              </form>
            )}
            </div>
            {/* Скан обязателен с 182; у старых записей его нет — говорим прямо, а не молчим. */}
            <p className="mt-1 text-xs">
              {leave.certificate_path && certificateUrls[leave.certificate_path] ? (
                <a
                  href={certificateUrls[leave.certificate_path]}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-blue-600 hover:underline"
                >
                  📎 {t(locale, "sickCertOpen")}
                </a>
              ) : leave.certificate_path ? (
                // Файл есть, ссылки нет: права на скан только у кадров и диспетчера — говорим это, а не подпись поля.
                <span className="text-muted-foreground">📎 {t(locale, "sickCertRestricted")}</span>
              ) : (
                <span className="text-warning">{t(locale, "sickCertMissing")}</span>
              )}
              {leave.note && <span className="text-muted-foreground"> · {leave.note}</span>}
            </p>
            {canEdit && <SickLeaveRowActions leave={leave} employeeId={employeeId} />}
          </li>
        ))}
      </ul>
        </>
      )}

      {showAdd && canEdit && (
        <div className={showList ? "mt-4 border-t border-border pt-4" : ""}>
          {/* Подпись нужна, только когда форма стоит под списком: на отдельном
              экране заголовок уже есть в шапке, и второй читается как ошибка. */}
          <SickLeaveAddForm orgId={orgId} employeeId={employeeId} returnTo={returnTo} showTitle={showList} />
        </div>
      )}
    </section>
  );
}
