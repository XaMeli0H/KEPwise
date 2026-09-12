// src/lib/personnel/onboarding-marks.ts — отметка пункта приёма в
// `employees.onboarding` (jsonb, ключ пункта → значение).
//
// Три поколения значений живут рядом и все значат «сделано»:
//   true                       — самые старые галочки;
//   "2026-09-10T…"             — дата отметки (107–124);
//   { at, by }                 — с 12.09: когда и КТО поставил (auth user id).
// Пустое значение (нет ключа, null, false, "") — не сделано. Читатели прогресса
// смотрят только на истинность, разбор нужен карточке: там под галочкой видно,
// кто и когда её поставил.

export interface OnboardingMark {
  /** Когда отмечено (ISO), null у самых старых галочек. */
  at: string | null;
  /** Кто отметил — `auth.users.id`; null, если отметка старше 12.09. */
  by: string | null;
}

/** Разобрать значение из jsonb; `null` — пункт не сделан. */
export function parseMark(value: unknown): OnboardingMark | null {
  if (!value) return null;
  if (typeof value === "string") return { at: value, by: null };
  if (typeof value === "object") {
    const v = value as { at?: unknown; by?: unknown };
    return {
      at: typeof v.at === "string" ? v.at : null,
      by: typeof v.by === "string" ? v.by : null,
    };
  }
  return { at: null, by: null };
}

/** Значение для записи: сделано сейчас этим пользователем. */
export function newMark(userId: string, now = new Date()): OnboardingMark {
  return { at: now.toISOString(), by: userId };
}
