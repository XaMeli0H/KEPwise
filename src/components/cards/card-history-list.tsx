// Лента «История» топливной карты: передачи под подпись и просмотры PIN вместе,
// новые сверху (решение владельца 27.09). Серверный компонент — общий для
// карточки (начало ленты) и экрана «Вся история».
import Link from "next/link";
import { t, tFormat } from "@/lib/i18n/messages";
import { formatDate, formatDateTime } from "@/lib/i18n/datetime";
import type { Locale } from "@/lib/i18n/locales";
import { handoverNoteKey, type CardHistoryEvent } from "@/lib/cards/history";
import { AppIcon } from "@/components/ui/app-icon";

export function CardHistoryList({
  events,
  locale,
  tz,
  voidableId = null,
  voidHref = null,
  voidBlockedNote = null,
}: {
  events: CardHistoryEvent[];
  locale: Locale;
  tz: string | null | undefined;
  /** Последняя неотменённая передача (198) — у неё ссылка «Отменить запись». */
  voidableId?: string | null;
  /** Куда ведёт «Отменить запись» (панель на карточке); null — без права записи. */
  voidHref?: string | null;
  /**
   * Последнюю запись отменить нельзя — причина словами вместо ссылки (QA 28.09, R4): база
   * всё равно откажет, и обещать отмену незачем.
   */
  voidBlockedNote?: string | null;
}) {
  const place = (name: string) => name || t(locale, "depotHead");
  if (events.length === 0) {
    return <p className="text-sm text-muted-foreground">{t(locale, "historyNone")}</p>;
  }
  return (
    <ul className="space-y-3">
      {events.map((e) =>
        e.kind === "move" ? (
          <li key={`m-${e.id}`} className="flex gap-3">
            <AppIcon name="map" className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-2">
                <p className="min-w-0 text-sm font-medium">
                  {tFormat(locale, "fcEvMoved", { from: place(e.fromName), to: place(e.toName) })}
                </p>
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                  {formatDateTime(e.at, tz, locale)}
                </span>
              </div>
              {/* Метку перенос снимает или возвращает не молча (QA 28.09, U4). */}
              {e.labelBefore && (
                <p className="text-xs text-warning">
                  {tFormat(locale, "fcMoveLabelDropped", { label: e.labelBefore, to: place(e.toName) })}
                </p>
              )}
              {e.labelRestored && (
                <p className="text-xs text-muted-foreground">
                  {tFormat(locale, "fcMoveLabelRestored", { label: e.labelRestored })}
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                {e.authorIsSupport ? t(locale, "authorKepwiseSupport") : e.authorName}
              </p>
            </div>
          </li>
        ) : e.kind === "pin" ? (
          <li key={`p-${e.id}`} className="flex gap-3">
            <AppIcon name="eye" className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-2">
                <p className="truncate text-sm font-medium">{t(locale, "fcEvPinViewed")}</p>
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                  {formatDateTime(e.at, tz, locale)}
                </span>
              </div>
              {/* Поддержка KEPwise, вошедшая в фирму, — так и подписана: фирма обязана
                  видеть, что PIN смотрел провайдер (ночной аудит 27.09). */}
              {(e.userIsSupport || e.userName) && (
                <p className="truncate text-xs text-muted-foreground">
                  <AppIcon name="user" className="inline size-3 -translate-y-px" />{" "}
                  {e.userIsSupport ? t(locale, "authorKepwiseSupport") : e.userName}
                </p>
              )}
            </div>
          </li>
        ) : (
          <li key={`h-${e.id}`} className={`flex gap-3 ${e.voided ? "opacity-60" : ""}`}>
            <AppIcon
              name="card"
              className={`mt-0.5 size-5 shrink-0 ${e.voided ? "text-muted-foreground" : e.action === "issued" ? "text-warning" : "text-success"}`}
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-2">
                {/* Отменённая запись (198) остаётся в ленте — зачёркнутой и с причиной ниже. */}
                <p className={`truncate text-sm font-medium ${e.voided ? "line-through" : ""}`}>
                  {t(locale, e.action === "issued" ? "fcEvIssued" : "fcEvReturned")}
                  {e.employeeName && ` · ${e.employeeName}`}
                </p>
                {/* Передача датируется днём на бумаге, а не моментом ввода. */}
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                  {formatDate(e.day, null, locale)}
                </span>
              </div>
              <p className="text-xs text-muted-foreground">
                {/* Две подписи (181): водитель и кто выдал/принял; у старых строк — одна. */}
                {[
                  e.driverSigned && `✓ ${t(locale, "handoverRoleDriver")}`,
                  e.companySigned && `✓ ${e.companySignerName || t(locale, "handoverRoleCompany")}`,
                  // У системной записи автора нет по устройству (161): показываем, ЧТО
                  // её оформило, — иначе в документе на 10 лет стояло бы «неизвестно кто».
                  e.source === "system"
                    ? t(locale, "cardHandoverBySystem")
                    : e.authorIsSupport
                      ? t(locale, "authorKepwiseSupport")
                      : e.authorName,
                  // Служебная пометка миграции 151 лежит в базе по-русски — показываем её
                  // подписью на языке экрана, а не сырой строкой.
                  handoverNoteKey(e.note) ? t(locale, handoverNoteKey(e.note) as string) : e.note,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              {e.voided && (
                <p className="text-xs text-danger">
                  {tFormat(locale, "fcEvVoided", { reason: e.voided.reason })}
                  {" · "}
                  {e.voided.bySupport ? t(locale, "authorKepwiseSupport") : e.voided.byName}
                  {" · "}
                  {formatDateTime(e.voided.at, tz, locale)}
                </p>
              )}
              {!e.voided && voidHref && e.id === voidableId && (
                <Link
                  prefetch={false}
                  scroll={false}
                  href={voidHref}
                  className="mt-1 inline-block text-xs font-medium text-accent underline"
                >
                  {t(locale, "fcVoidHandover")}
                </Link>
              )}
              {!e.voided && voidBlockedNote && e.id === voidableId && (
                <p className="mt-1 text-xs text-muted-foreground">{voidBlockedNote}</p>
              )}
            </div>
          </li>
        ),
      )}
    </ul>
  );
}
