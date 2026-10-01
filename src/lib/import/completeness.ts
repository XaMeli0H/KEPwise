// Чистая разметка неполных строк импорта: каких полезных полей не хватает.
// Строка всё равно импортируется (пустые значения допустимы) — но человек,
// делающий импорт, сразу видит, что дозаполнить вручную. Без I/O.

import { licenceCountryCode } from "@/lib/personnel/licence";
import type { AnalyzeResult } from "./schema";

/** id → i18n-ключ подписи поля (ключи уже существуют во всех 6 локалях). */
export const MISSING_FIELD_LABEL_KEYS: Record<string, string> = {
  phone: "phone",
  employed_since: "employedSince",
  vin: "vin",
  licence_country: "licenceCountry",
  nationality: "nationality",
  year: "year",
  odometer: "odometer",
};

/**
 * Страна прав, которую не удалось прочитать кодом. Человек пишет её на своём
 * языке («Rumänien»), а хранится она кодом ISO; угадывать нельзя — «RU» это
 * Россия. Такое значение в базу не уедет, и сказать об этом надо ДО импорта,
 * а не отказом базы после.
 */
function unreadableCountry(raw: unknown): boolean {
  return typeof raw === "string" && raw.trim() !== "" && licenceCountryCode(raw) === null;
}

function missingOf(pairs: [string, unknown][]): string[] | undefined {
  const missing = pairs
    .filter(([, v]) => v == null || v === "")
    .map(([field]) => field);
  return missing.length ? missing : undefined;
}

/** Помечает кандидатов `missing: [...]`; в остальном результат не меняется. */
export function markMissing(result: AnalyzeResult): AnalyzeResult {
  return {
    ...result,
    vehicles: result.vehicles.map((r) => ({
      ...r,
      missing: missingOf([
        ["vin", r.vin],
        ["year", r.year],
        ["odometer", r.current_odometer],
      ]),
    })),
    employees: result.employees.map((r) => ({
      ...r,
      missing: missingOf([
        ["phone", r.phone],
        // Стажёр без контракта — не «неполный»: дата контракта появится позже.
        ["employed_since", r.employed_since || (r.internship_started_on ? "ok" : "")],
        // Непустая, но нечитаемая страна — тоже «дозаполнить»: пустой её
        // считать нельзя, человек что-то написал.
        ["licence_country", unreadableCountry(r.licence_country) ? "" : "ok"],
        // Гражданство (215) — тот же код ISO-2: «Rumänien» не уедет, сказать до импорта.
        ["nationality", unreadableCountry(r.nationality) ? "" : "ok"],
      ]),
    })),
    fuel: result.fuel.map((r) => ({
      ...r,
      missing: missingOf([["odometer", r.odometer]]),
    })),
  };
}
