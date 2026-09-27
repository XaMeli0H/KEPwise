// src/lib/personnel/onboarding-marks.ts — отметка пункта приёма в
// `employees.onboarding` (jsonb, ключ пункта → значение).
//
// Три поколения значений живут рядом и все значат «сделано»:
//   true                       — самые старые галочки;
//   "2026-09-10T…"             — дата отметки (107–124);
//   { at, by }                 — с 12.09: когда и КТО поставил (auth user id);
//   { at, by, source, ref }    — с 28.09 (204): поставлено АКТОМ передачи машины или
//                                карты (source = "handover", ref — id строки журнала),
//                                at — дата акта, by — аккаунт, оформивший акт.
// Пустое значение (нет ключа, null, false, "") — не сделано. Читатели прогресса
// смотрят только на истинность, разбор нужен карточке: там под галочкой видно,
// кто и когда её поставил.

import { formatDate, formatDateTime } from "@/lib/i18n/datetime";
import { interpolate } from "@/lib/i18n/interpolate";

export interface OnboardingMark {
  /** Когда отмечено (ISO), null у самых старых галочек. */
  at: string | null;
  /** Кто отметил — `auth.users.id`; null, если отметка старше 12.09. */
  by: string | null;
  /** Отметку поставил акт передачи (204), а не человек галочкой. */
  source?: "handover";
}

/** Разобрать значение из jsonb; `null` — пункт не сделан. */
export function parseMark(value: unknown): OnboardingMark | null {
  if (!value) return null;
  if (typeof value === "string") return { at: value, by: null };
  if (typeof value === "object") {
    const v = value as { at?: unknown; by?: unknown; source?: unknown };
    const mark: OnboardingMark = {
      at: typeof v.at === "string" ? v.at : null,
      by: typeof v.by === "string" ? v.by : null,
    };
    if (v.source === "handover") mark.source = "handover";
    return mark;
  }
  return { at: null, by: null };
}

/** Значение для записи: сделано сейчас этим пользователем. */
export function newMark(userId: string, now = new Date()): OnboardingMark {
  return { at: now.toISOString(), by: userId };
}

/**
 * Подпись под галочкой. Ручная — «Имя · дата, время» (время просили явно: по одной
 * дате не отличить отметку при приёме от поставленной задним числом вечером).
 * Из акта передачи — «автоматически по акту передачи от ДД.ММ.ГГГГ»: кадровик должен
 * видеть, что галочку поставил не человек, и где искать основание.
 *
 * Дата акта — ISO-время (204: у карты полдень дня передачи в поясе фирмы), показываем
 * день в поясе фирмы. Голый день (`2026-09-03`, ранняя редакция 204) — без пояса, иначе
 * полночь UTC западнее Гринвича уехала бы на вчера.
 */
export function onboardingMarkLabel(
  mark: OnboardingMark,
  opts: { author?: string | null; tz: string; locale: string; t: (key: string) => string },
): string {
  if (mark.source === "handover") {
    const date = mark.at
      ? /^\d{4}-\d{2}-\d{2}$/.test(mark.at)
        ? formatDate(`${mark.at}T12:00:00Z`, "UTC", opts.locale)
        : formatDate(mark.at, opts.tz, opts.locale)
      : "";
    return interpolate(opts.t("onboardingMarkByHandover"), { date }).trim();
  }
  const parts = [opts.author || null, mark.at ? formatDateTime(mark.at, opts.tz, opts.locale) : null];
  return parts.filter(Boolean).join(" · ");
}
