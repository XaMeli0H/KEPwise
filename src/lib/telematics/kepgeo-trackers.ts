// Трекеры фирмы (спек 2026-09-26, этап 6): чистая логика без I/O — проверка
// IMEI, приведение госномера, разбор ответов `/v1/vehicles`, перевод причин
// отказа Telematic в ключи словаря, подсказка номеров. Всё, что здесь решается,
// проверяется тестами, а не глазами (kepgeo-trackers.test.ts).
//
// Трекер — вещь хоста (§ 2.5): фирма берёт свободный из склада по IMEI и
// возвращает туда же. Правила приведения повторяют `manage.py` Telematic
// (`normalized_imei`, `_clean_plate`): спрашивать надо ровно тем значением,
// которое туда ляжет, иначе лишний пробел обойдёт проверку «уже стоит».

import { plateKey } from "./map";

/** Длина IMEI — как в Telematic (`IMEI_LENGTH`). Luhn там не проверяется, и у нас тоже. */
export const IMEI_LENGTH = 15;

/**
 * IMEI в том виде, в каком его примет Telematic: обрезаны только края
 * (`str.strip()`), внутри — ровно 15 цифр. Пробел внутри номера — отказ, а не
 * «сообразительная» склейка: номер с корпуса переписывают целиком.
 */
export function normalizeImei(raw: string | null | undefined): string | null {
  const cleaned = (raw ?? "").trim();
  if (cleaned.length !== IMEI_LENGTH || !/^\d+$/.test(cleaned)) return null;
  return cleaned;
}

/** Госномер к единому виду, как `_clean_plate`: лишние пробелы схлопнуты, заглавные. */
export function normalizePlate(raw: string | null | undefined): string {
  return (raw ?? "").split(/\s+/).filter(Boolean).join(" ").toUpperCase();
}

/**
 * Марки, у которых в KEPgeo есть значок (`brands.py`). Чужое слово Telematic
 * отклоняет (`409 bad-passport`), поэтому в форме — выбор, а не свободный ввод.
 */
export const KEPGEO_BRANDS: readonly { id: string; name: string }[] = [
  { id: "man", name: "MAN" },
  { id: "mercedes", name: "Mercedes-Benz" },
  { id: "fiat", name: "Fiat" },
  { id: "ford", name: "Ford" },
  { id: "vw", name: "Volkswagen" },
  { id: "renault", name: "Renault" },
  { id: "peugeot", name: "Peugeot" },
  { id: "citroen", name: "Citroën" },
  { id: "opel", name: "Opel" },
  { id: "toyota", name: "Toyota" },
  { id: "nissan", name: "Nissan" },
  { id: "volvo", name: "Volvo" },
  { id: "iveco", name: "Iveco" },
  { id: "maxus", name: "Maxus" },
  { id: "daf", name: "DAF" },
  { id: "scania", name: "Scania" },
  { id: "isuzu", name: "Isuzu" },
  { id: "dacia", name: "Dacia" },
];

const BRAND_IDS = new Set(KEPGEO_BRANDS.map((b) => b.id));

/** Марка из списка или пусто; чужое слово — `null` («не принято»), не молчание. */
export function normalizeBrand(raw: string | null | undefined): string | "" | null {
  const cleaned = (raw ?? "").trim().toLowerCase();
  if (!cleaned) return "";
  return BRAND_IDS.has(cleaned) ? cleaned : null;
}

/** Строка машины фирмы из `GET /v1/vehicles` — то, что видит экран. */
export interface FirmTracker {
  /** Постоянный номер машины в KEPgeo (`veh_N`); переживает замену трекера. */
  id: string;
  plate: string;
  name: string;
  imei: string;
  trackerModel: string | null;
  brand: string | null;
  vehicleModel: string | null;
  /**
   * Объём бака, который знает KEPgeo (из паспорта; выведенный из показаний
   * сюда не идёт), и чьё это число: `link` — приехало из карточки машины
   * KEPwise, `manual` — вписано в паспорте KEPgeo руками. Видно в строке
   * трекера: расхождение с карточкой машины находят глазами, а не в логе.
   */
  tankLiters: number | null;
  tankFrom: "link" | "manual" | null;
}

/** Устройство комнаты, которое в `/v1` не существует (без госномера и т.п.). */
export interface FirmTrackerProblem {
  name: string;
  imei: string;
  reason: string;
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function strOrNull(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v : null;
}

/** Одна строка машины из ответа Telematic; без `id` строки нет. */
export function parseFirmTracker(raw: unknown): FirmTracker | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = str(r.id);
  if (!id) return null;
  const tank =
    typeof r.tankLiters === "number" && Number.isFinite(r.tankLiters) && r.tankLitersDerived !== true
      ? r.tankLiters
      : null;
  return {
    id,
    plate: str(r.plate),
    name: str(r.name),
    imei: str(r.trackerId),
    trackerModel: strOrNull(r.trackerModel),
    brand: strOrNull(r.brand),
    vehicleModel: strOrNull(r.vehicleModel),
    tankLiters: tank,
    tankFrom: tank === null ? null : r.tankLitersFrom === "link" ? "link" : "manual",
  };
}

/** Разбор `GET /v1/vehicles`: машины + беды; мусор в списке пропускается, не роняет экран. */
export function parseFirmVehicles(body: unknown): { trackers: FirmTracker[]; problems: FirmTrackerProblem[] } {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const trackers = (Array.isArray(b.vehicles) ? b.vehicles : [])
    .map(parseFirmTracker)
    .filter((v): v is FirmTracker => v !== null);
  const problems = (Array.isArray(b.problems) ? b.problems : [])
    .filter((p): p is Record<string, unknown> => Boolean(p) && typeof p === "object")
    .map((p) => ({ name: str(p.name), imei: str(p.trackerId), reason: str(p.reason) }))
    .filter((p) => p.imei || p.name);
  return { trackers, problems };
}

/**
 * Причина отказа Telematic (`409 {reason}`) → ключ словаря. Известная причина
 * получает свой текст, неизвестная — общий `kgTrkRefused` с сырой причиной рядом.
 * Синонимы хоста (`relay`, `exists`, `assigned`…) тоже понимаем: контракт
 * писался двумя руками, и слово на той стороне может поменяться раньше нашего.
 */
export type TrackerRefusalKey =
  | "kgTrkRelayUp"
  | "kgTrkLimitHit"
  | "kgTrkNotInPool"
  | "kgTrkImeiBusy"
  | "kgTrkSameTracker"
  | "kgTrkBadImei"
  | "kgTrkBadPassport"
  | "kgTrkPlateRequired"
  | "kgTrkRefused";

const REASON_KEYS: Record<string, TrackerRefusalKey> = {
  "relay-raised": "kgTrkRelayUp",
  "relay-up": "kgTrkRelayUp",
  relay: "kgTrkRelayUp",
  "device-limit": "kgTrkLimitHit",
  "imei-not-in-pool": "kgTrkNotInPool",
  "not-in-stock": "kgTrkNotInPool",
  "not-in-pool": "kgTrkNotInPool",
  "imei-unknown": "kgTrkNotInPool",
  unknown: "kgTrkNotInPool",
  assigned: "kgTrkNotInPool",
  "not-assigned": "kgTrkNotInPool",
  foreign: "kgTrkNotInPool",
  "imei-exists": "kgTrkImeiBusy",
  exists: "kgTrkImeiBusy",
  "tracker-busy": "kgTrkImeiBusy",
  "same-tracker": "kgTrkSameTracker",
  "bad-imei": "kgTrkBadImei",
  "bad-passport": "kgTrkBadPassport",
  plate: "kgTrkPlateRequired",
  "plate-required": "kgTrkPlateRequired",
  "no-plate": "kgTrkPlateRequired",
};

export function trackerReasonKey(reason: string | null | undefined): TrackerRefusalKey {
  const r = (reason ?? "").trim().toLowerCase();
  return (r ? REASON_KEYS[r] : undefined) ?? "kgTrkRefused";
}

/**
 * Предел трекеров фирмы. `/v1/vehicles` его не отдаёт — число живёт только в
 * `detail` отказа `device-limit` («…исчерпан: 10.»). Берём первое целое из
 * текста; текста нет или числа нет — предел неизвестен, экран показывает
 * счётчик без знаменателя.
 */
export function limitFromDetail(detail: unknown): number | null {
  if (typeof detail !== "string") return null;
  const m = detail.match(/\d+/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Подсказка госномера: машины фирмы (включая депо), чьего номера нет ни на
 * одном трекере — как в хост-кабинете. Сшивка карты идёт по номеру, и опечатка
 * в нём молча оставила бы машину «без трекера». Сравнение по `plateKey`
 * («B-KEP 1011» = «BKEP1011»), вывод — как записано в парке, по алфавиту.
 */
export function freePlateSuggestions(vehiclePlates: readonly string[], trackerPlates: readonly string[]): string[] {
  const taken = new Set(trackerPlates.map(plateKey).filter(Boolean));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const plate of vehiclePlates) {
    const key = plateKey(plate);
    if (!key || taken.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push(plate);
  }
  return out.sort((a, b) => a.localeCompare(b));
}

/** Номер уже стоит на другом трекере фирмы (кроме `exceptId`) — две машины под одним номером карта не разведёт. */
export function plateTakenBy(trackers: readonly FirmTracker[], plate: string, exceptId?: string): FirmTracker | null {
  const key = plateKey(plate);
  if (!key) return null;
  return trackers.find((v) => v.id !== exceptId && plateKey(v.plate) === key) ?? null;
}

/** Поля паспорта машины из формы, уже приведённые; `null` — что-то не принято. */
export interface TrackerPassport {
  plate: string;
  name: string;
  brand: string;
  model: string;
}

export type PassportError = "kgTrkPlateRequired" | "kgTrkBadPassport";

/** Паспорт для POST/PUT: госномер обязателен, марка — из списка, остальное обрезано. */
export function cleanPassport(input: { plate?: unknown; name?: unknown; brand?: unknown; model?: unknown }): TrackerPassport | PassportError {
  const plate = normalizePlate(typeof input.plate === "string" ? input.plate : "");
  if (!plate) return "kgTrkPlateRequired";
  if (plate.length > 20) return "kgTrkBadPassport";
  const brand = normalizeBrand(typeof input.brand === "string" ? input.brand : "");
  if (brand === null) return "kgTrkBadPassport";
  const name = (typeof input.name === "string" ? input.name : "").trim().slice(0, 60);
  const model = (typeof input.model === "string" ? input.model : "").trim().slice(0, 40);
  return { plate, name, brand, model };
}

/**
 * Подпись под полем госномера в форме «Зарегистрировать трекер» (/qa 26.09, E2):
 * есть машины без трекера — «подсказки — машины фирмы без трекера»; нет (парк
 * пуст или у всех уже трекер) — пустой список под этой подписью врал бы, и
 * человек вбивал номер, которого нет в парке, а карта писала «Нет в автопарке».
 * Номер не из парка форма по-прежнему принимает (машину могут завести позже).
 */
export function plateHintKey(freePlates: readonly string[]): "kgTrkPlateSuggestHint" | "kgTrkPlateHintNone" {
  return freePlates.length > 0 ? "kgTrkPlateSuggestHint" : "kgTrkPlateHintNone";
}

/**
 * Свежий список после удавшейся записи (аудит 27.09, M4): отказ его чтения —
 * `null` с записью в лог, а не исключение. Запись уже случилась; исключение
 * показало бы «Ошибка», и человек повторил бы её (второй трекер, второй возврат).
 */
export async function listAfterWrite<T>(build: () => Promise<T>): Promise<T | null> {
  try {
    return await build();
  } catch (e) {
    console.error("[kepgeo trackers] list after write", e);
    return null;
  }
}
