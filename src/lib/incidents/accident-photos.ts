// src/lib/incidents/accident-photos.ts — правила фото ДТП (миграция 185).
//
// Чистые функции: без базы и хранилища. Их зовут и экран (что показать и какую
// кнопку выключить), и сервер (что разрешить), чтобы правило было одно.
//
// Три решения владельца 26.09 держит этот файл:
//   • шаг «Фото» обязателен для бланка — хотя бы один снимок или отметка «Фото
//     нет» с причиной (photoStepDone живёт рядом с шагом «Повреждения» в
//     accident-signatures.ts); подписи от фото не зависят;
//   • снимок, вшитый в собранный Unfallbericht, — улика и не удаляется
//     (отметку `in_report_at` ставит сборка — миграция 185, находка A1);
//   • в бланк идёт ограниченное число снимков, остальные называются числом, а
//     не обрезаются молча.

import { formatDateTime } from "@/lib/i18n/datetime";
import type { AccidentPhotoKind } from "@/types/database";

export type { AccidentPhotoKind };

/** Виды снимка — тот же перечень, что в check-констрейнте 185. */
export const ACCIDENT_PHOTO_KINDS: AccidentPhotoKind[] = [
  "scene",
  "own_vehicle",
  "other_vehicle",
  "other_plate_docs",
  "signs",
  "other",
];

export function isAccidentPhotoKind(v: unknown): v is AccidentPhotoKind {
  return typeof v === "string" && (ACCIDENT_PHOTO_KINDS as string[]).includes(v);
}

/** Ключи словаря для чипа вида на экране. */
export const ACCIDENT_PHOTO_KIND_KEY: Record<AccidentPhotoKind, string> = {
  scene: "accPhotoKindScene",
  own_vehicle: "accPhotoKindOwn",
  other_vehicle: "accPhotoKindOther",
  other_plate_docs: "accPhotoKindPlateDocs",
  signs: "accPhotoKindSigns",
  other: "accPhotoKindMisc",
};

/**
 * Подпись вида в бланке — по-немецки и константой, как весь текст бланка
 * (document.tsx): страховая читает его по-немецки при любом языке интерфейса.
 */
export const ACCIDENT_PHOTO_KIND_DE: Record<AccidentPhotoKind, string> = {
  scene: "Unfallstelle",
  own_vehicle: "Fahrzeug A",
  other_vehicle: "Fahrzeug B",
  other_plate_docs: "Kennzeichen / Dokumente B",
  signs: "Verkehrszeichen / Markierung",
  other: "Sonstiges",
};

/**
 * Снимков за один раз. Больше на обочине не снимают, а пачка в сотню файлов с
 * медленной сети — это десять минут без ответа.
 */
export const MAX_PHOTOS_PER_UPLOAD = 20;

/** Снимков у одного ДТП всего: защита от бесконечной галереи, не бизнес-правило. */
export const MAX_PHOTOS_PER_ACCIDENT = 100;

/**
 * Снимков в одном Unfallbericht. Бланк держится в памяти серверной функции и
 * кладётся в Storage; уменьшенный снимок (1200 px, JPEG 70 %, как в досье) —
 * 150–400 КБ, 24 штуки — 4–10 МБ. Второй предел — байтовый.
 */
export const MAX_REPORT_PHOTOS = 24;
export const MAX_REPORT_PHOTO_BYTES = 20 * 1024 * 1024;

/**
 * Можно ли удалить (или поправить) снимок. Нельзя, если он вшит в собранный
 * Unfallbericht: `in_report_at` ставит сама сборка ровно тем строкам, которые
 * ушли в PDF (находка прогулки A1). Снимки сверх потолка бланка и добавленные
 * после сборки ни в одном бланке не были — ошибся, снял не то, убрал.
 */
export function photoDeletable(inReportAt: string | null): boolean {
  return !inReportAt;
}

/**
 * Какие снимки идут в бланк: первые `MAX_REPORT_PHOTOS` по времени загрузки —
 * порядок, в котором их видит карточка. Остальные не пропадают — бланк пишет их число
 * (`omitted`), а сами они лежат в деле.
 */
export function pickReportPhotos<T extends { created_at: string }>(
  photos: T[],
  cap: number = MAX_REPORT_PHOTOS,
): { picked: T[]; omitted: number } {
  const sorted = [...photos].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  const picked = sorted.slice(0, Math.max(0, cap));
  return { picked, omitted: sorted.length - picked.length };
}

/** Своя папка снимков ДТП в бакете documents: второй сегмент `incidents` — политика 162. */
export function accidentPhotoPrefix(orgId: string, accidentId: string): string {
  return `${orgId}/incidents/accidents/${accidentId}/photos/`;
}

/**
 * Путь снимка лежит в папке ЭТОГО ДТП — то же правило, что check-констрейнт
 * `accident_photos_path_own` (185). Первый сегмент — любая организация: после
 * переезда машины файл остаётся под префиксом старого депо. Проверяется перед
 * каждым действием служебным ключом (удаление, подпись ссылки, сборка бланка):
 * служебный ключ границ организаций не знает.
 */
export function isAccidentPhotoPath(path: string, accidentId: string): boolean {
  if (typeof path !== "string" || path.length > 500) return false;
  const m = path.match(/^([0-9a-f-]{36})\/incidents\/accidents\/([0-9a-f-]{36})\/photos\/([A-Za-z0-9._-]+)$/);
  if (!m) return false;
  const name = m[3];
  return m[2] === accidentId && name !== "." && name !== "..";
}

/**
 * Подпись снимка в приложении бланка. Время съёмки из EXIF — «aufgenommen»;
 * его нет — честно «hochgeladen» с временем загрузки (находка прогулки A2):
 * страховая сравнивает время снимка с временем ДТП, и выдать загрузку за
 * съёмку значило бы соврать в документе. Язык — всегда немецкий (бланк).
 */
export function photoCaption(
  p: { kind: AccidentPhotoKind | null; taken_at: string | null; created_at: string },
  tz: string,
): string {
  const kind = p.kind ? ACCIDENT_PHOTO_KIND_DE[p.kind] : null;
  const when = p.taken_at
    ? `aufgenommen ${formatDateTime(p.taken_at, tz, "de")}`
    : `hochgeladen ${formatDateTime(p.created_at, tz, "de")}`;
  return [kind, when].filter(Boolean).join(" · ");
}

/**
 * Что показать в строке списка ДТП про снимки (QA 26.09, T6):
 *   • `count` — снимки есть, значок камеры с числом;
 *   • `no_photos_mark` — отметка «Фото нет» с причиной: нейтрально, это решение
 *     человека, а не недоделка;
 *   • `missing` — жёлтое «без фото»: дело ещё в работе, машины можно доснять;
 *   • `null` — ошибочное или урегулированное ДТП: предупреждать не о чем.
 *     Урегулированное закрыто — жёлтая метка навсегда повисла бы на каждом
 *     старом деле до 185, и предупреждение перестали бы читать вовсе.
 */
export type AccidentPhotoBadge = "count" | "no_photos_mark" | "missing" | null;

export function accidentPhotoBadge(a: {
  photos: number;
  noPhotos: boolean;
  voided: boolean;
  settled: boolean;
}): AccidentPhotoBadge {
  if (a.photos > 0) return "count";
  if (a.voided) return null;
  if (a.noPhotos) return "no_photos_mark";
  if (a.settled) return null;
  return "missing";
}

/** Длина причины «Фото нет» — тот же предел, что в check 185. */
export const MAX_NO_PHOTOS_REASON = 500;
