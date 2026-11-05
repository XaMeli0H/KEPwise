// Тексты блока «Digitaler Fahrzeugschein» на карточке машины (спек §6.1): состояние
// оригинала словами, а не рамкой. Чистая функция без запросов — её проверяет тест блока.
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import { formatDate } from "@/lib/i18n/datetime";
import type { VehicleDfz } from "@/types/database";
import type { DfzCopy } from "./copies";
import { qrDeadline, qrPhase } from "./qr";

/** Какие кнопки оригинала положены: из этого же решения рисуется и текст. */
export type DfzBlockKind = "none" | "qr" | "qr_expired" | "active" | "invalid";

export type DfzStateText = {
  kind: DfzBlockKind;
  /** Строки текста состояния — первая главная. */
  lines: string[];
  tone: "muted" | "ok" | "warning" | "danger";
};

export function dfzStateText(locale: Locale, row: VehicleDfz | null, today: string): DfzStateText {
  const d = (iso: string | null) => formatDate(iso, null, locale);
  if (!row || row.state === "none") {
    return { kind: "none", lines: [t(locale, "dfzNone"), t(locale, "dfzNoneHint")], tone: "muted" };
  }
  if (row.state === "qr_issued") {
    const issued = row.qr_issued_on ?? today;
    const phase = qrPhase(issued, today);
    if (phase === "expired") {
      return {
        kind: "qr_expired",
        lines: [t(locale, "dfzQrExpired"), tFormat(locale, "dfzQrIssued", { date: d(issued) })],
        tone: "warning",
      };
    }
    return {
      kind: "qr",
      lines: [
        tFormat(locale, "dfzQrIssued", { date: d(issued) }),
        tFormat(locale, "dfzQrDeadline", { date: d(qrDeadline(issued)) }),
      ],
      tone: phase === "expiring" ? "warning" : "muted",
    };
  }
  if (row.state === "active") {
    const holder = row.holder_note.trim();
    return {
      kind: "active",
      lines: [
        tFormat(locale, "dfzActiveSince", { date: d(row.activated_on) }),
        `${t(locale, "dfzHolderNote")}: ${holder || t(locale, "dfzHolderUnknown")}`,
      ],
      tone: "ok",
    };
  }
  return {
    kind: "invalid",
    lines: [tFormat(locale, "dfzInvalidSince", { date: d(row.invalidated_on) })],
    tone: "danger",
  };
}

/** «Ссылка истекла»: копия ждёт подтверждения дольше суток (ссылка i-Kfz живёт 24 часа). */
export function copyLinkExpired(copy: DfzCopy, today: string): boolean {
  return copy.status === "pending" && today > copy.since;
}
