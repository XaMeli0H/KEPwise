// src/lib/incidents/form-input.ts — разбор полей формы раздела «ДТП и штрафы».
//
// Жил в `fines.ts`, переехал сюда, когда те же поля появились у ДТП. Копия была
// бы вторым ответом на один вопрос: перевод локальной минуты в UTC обязан быть
// ОДИНАКОВЫМ у подсказки водителя и у записи — иначе экран спрашивает план на
// 13-е, а сохраняет происшествие 12-го (стык № 2 фазы 1).
//
// Без I/O и без "use server": чистый разбор строк, который зовут оба файла
// экшенов. Отказ — `ActionError` с кодом: `throw new Error` в прод-сборке
// теряет текст, и человек видит «Ошибка» вместо причины.
import { ActionError } from "@/lib/actions/action-error";
import { localToUtcIso } from "@/lib/fuel-audit/normalize";
import type { FineDriverSource } from "@/types/database";

/**
 * Календарная дата из формы: пусто — пусто, иначе строго `YYYY-MM-DD`.
 *
 * Без этой проверки кривая строка доезжала бы до Postgres, и человек вместо
 * «дата не распознана» видел бы общее «Ошибка»: текст базы мы намеренно
 * маскируем, а разбирать его на клиенте нечем.
 */
export function dateOrNull(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) {
    throw new ActionError("invalid_date");
  }
  return s;
}

/**
 * Момент события из `<input type="datetime-local">` — в пояс ФИРМЫ, а не сервера.
 *
 * Поле отдаёт «2026-06-12T23:50» без зоны, и `new Date(...)` прочитал бы это в поясе
 * процесса: на Vercel это UTC, и берлинское происшествие в 23:50 уехало бы на
 * следующий день — мимо плана туров, мимо журнала закреплений и мимо статистики за
 * месяц (спек § 7). Поэтому локальную минуту переводим в UTC явно, тем же
 * `localToUtcIso`, которым это делает разбор выписки за топливо.
 */
export function momentToUtcIso(raw: string, tz: string): string {
  const m = raw.trim().match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::\d{2})?$/);
  if (!m) throw new ActionError("invalid_date");
  const [, day, hh, mm] = m;
  if (Number.isNaN(Date.parse(day)) || Number(hh) > 23 || Number(mm) > 59) {
    throw new ActionError("invalid_date");
  }
  return localToUtcIso(`${day}T${hh}:${mm}`, tz);
}

/**
 * Момент в будущем — опечатка, а не факт (M3, 27.09). Запас в десять минут —
 * на расхождение часов телефона и сервера: «сейчас» с телефона, отстающего на
 * минуту, не должно отказывать.
 */
export const FUTURE_TOLERANCE_MS = 10 * 60_000;
export function isFutureMoment(utcIso: string, now: Date = new Date()): boolean {
  const at = Date.parse(utcIso);
  return Number.isFinite(at) && at > now.getTime() + FUTURE_TOLERANCE_MS;
}

/** Источник из формы: подсказка приносит его скрытым полем, человек — «manual». */
export function driverSourceOf(form: FormData): FineDriverSource {
  const raw = String(form.get("driver_source") ?? "").trim();
  return raw === "plan" || raw === "assignment" || raw === "current" ? raw : "manual";
}

/**
 * Координата с телефона: число или пусто. Диапазон — тот же, что в констрейнте
 * 164 (`lat -90..90`, `lng -180..180`).
 *
 * Браузер отдаёт координаты числом, но форма — строкой, и «52,5» с запятой из
 * немецкой клавиатуры доехало бы до Postgres ошибкой типа: человек увидел бы
 * «Ошибка» на экране, где он всего лишь нажал «взять с карты».
 */
export function coordOrNull(raw: FormDataEntryValue | null, max: 90 | 180): number | null {
  const s = String(raw ?? "").trim().replace(",", ".");
  if (!s) return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n < -max || n > max) throw new ActionError("invalid_coords");
  return n;
}

/**
 * Пара координат из формы. Одна широта без долготы — не место, а мусор: то же
 * правило стоит констрейнтом `accidents_latlng_pair`, но объяснить его человеку
 * должны мы, а не текст Postgres.
 */
export function coordPair(form: FormData): { lat: number | null; lng: number | null } {
  const lat = coordOrNull(form.get("lat"), 90);
  const lng = coordOrNull(form.get("lng"), 180);
  if ((lat === null) !== (lng === null)) throw new ActionError("invalid_coords");
  return { lat, lng };
}
