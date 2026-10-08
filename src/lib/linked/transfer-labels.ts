// Подписи экрана передачи: коды базы → ключи словаря. Без I/O и без React —
// чтобы правило «значение вместо {n}, а не сырой код» держал тест, а не глаз.
import { formatDate } from "@/lib/i18n/datetime";
import { VEHICLE_DOC_KEY } from "@/lib/reports/labels";
import { blockerKey, parseBlocker } from "./logic";

/** Метки файлов, которые копировальщик называет в `lnkErr_source_file_missing:<метка>`. */
const FILE_LABEL_KEY: Record<string, string> = {
  ...VEHICLE_DOC_KEY,
  photo: "invPhoto",
  receipt: "invReceipt",
};

/** Ключ словаря для вида документа или слота файла; неизвестное — null. */
export function fileLabelKey(label: string): string | null {
  return FILE_LABEL_KEY[label] ?? null;
}

// Блокеры, у которых значение — день `ГГГГ-ММ-ДД` (решение AA): показываем датой локали.
const DATE_VALUE = new Set<string>(["unsigned_damage"]);

function shownValue(code: string, value: string, locale?: string): string {
  if (!locale || !DATE_VALUE.has(code) || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  return formatDate(value, null, locale) || value;
}

/**
 * Код для `tError` по одному элементу `blockers` превью: `lnkBlock_<код>[:значение]`.
 * С `locale` день неподписанного акта встаёт в текст датой («08.10.2026»), а не ISO.
 */
export function blockerErrorCode(raw: string, locale?: string): string {
  const { code, value } = parseBlocker(raw);
  return value ? `${blockerKey(code)}:${shownValue(code, value, locale)}` : blockerKey(code);
}

/**
 * Код отказа действия → то, что отдать в `tError`. Метка пропавшего файла (`warranty`,
 * `photo`) переводится в название, а не показывается сырой; у отказа «данные
 * изменились» (`invalid_argument` у функции передачи) своя фраза — общий текст
 * `lnkErr_invalid_argument` говорит про шаги связки.
 */
export function transferErrorForUser(
  code: string | null,
  t: (key: string) => string,
  locale?: string,
): string | null {
  if (!code) return null;
  if (code === "lnkErr_invalid_argument") return "lnkTrChanged";
  const blocker = /^lnkBlock_([a-z_]+):(.+)$/s.exec(code);
  if (blocker && DATE_VALUE.has(blocker[1])) return `lnkBlock_${blocker[1]}:${shownValue(blocker[1], blocker[2].trim(), locale)}`;
  const m = /^lnkErr_source_file_missing:(.+)$/s.exec(code);
  if (!m) return code;
  const key = fileLabelKey(m[1].trim());
  return `lnkErr_source_file_missing:${key ? t(key) : t("otherDoc")}`;
}
