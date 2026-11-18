// Название поля в находке R-F5 и в напоминании собирается как `maKeyField_${field}`
// (finding-view.ts, reminders-server.ts). Ключ с именем из переменной не видит ни тест
// паритета (ключа нет во всех шести языках сразу), ни `keys-exist.test.ts` (он сверяет
// только литералы). 17.11.2026 так и вышло: `betriebsnummer` разрешён миграцией 209 и
// типом `KeyDataEvent`, а перевода не было — человек увидел бы `maKeyField_betriebsnummer`.
import { describe, expect, it } from "vitest";
import { LOCALES } from "@/lib/i18n/locales";
import { messagesFor } from "@/lib/i18n/messages";
import type { KeyDataEvent } from "./rules";

// Новое значение в типе без строки здесь — ошибка сборки, а не сырой ключ на экране.
const KEY_DATA_FIELDS = {
  legal_name: true,
  address: true,
  hr_number: true,
  legal_form_code: true,
  betriebsnummer: true,
} satisfies Record<KeyDataEvent["field"], true>;

// Смена Geschäftsführer — не строка `ma_key_data_events`, её добавляет сам движок (rules.ts).
const ENGINE_FIELDS = ["director_in", "director_out"];

describe("Marktzugang: у каждого поля ключевых данных есть название", () => {
  const fields = [...Object.keys(KEY_DATA_FIELDS), ...ENGINE_FIELDS];
  it.each(LOCALES)("%s", (locale) => {
    const dict = messagesFor(locale);
    const missing = fields.filter((f) => !dict[`maKeyField_${f}`]);
    expect(missing, `нет перевода: ${missing.map((f) => `maKeyField_${f}`).join(", ")}`).toEqual([]);
  });
});
