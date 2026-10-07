// Подписи экрана передачи: коды базы → ключи словаря. Без I/O и без React —
// чтобы правило «значение вместо {n}, а не сырой код» держал тест, а не глаз.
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

/** Код для `tError` по одному элементу `blockers` превью: `lnkBlock_<код>[:значение]`. */
export function blockerErrorCode(raw: string): string {
  const { code, value } = parseBlocker(raw);
  return value ? `${blockerKey(code)}:${value}` : blockerKey(code);
}

/**
 * Код отказа действия → то, что отдать в `tError`. Метка пропавшего файла (`warranty`,
 * `photo`) переводится в название, а не показывается сырой; у отказа «данные
 * изменились» (`invalid_argument` у функции передачи) своя фраза — общий текст
 * `lnkErr_invalid_argument` говорит про шаги связки.
 */
export function transferErrorForUser(code: string | null, t: (key: string) => string): string | null {
  if (!code) return null;
  if (code === "lnkErr_invalid_argument") return "lnkTrChanged";
  const m = /^lnkErr_source_file_missing:(.+)$/s.exec(code);
  if (!m) return code;
  const key = fileLabelKey(m[1].trim());
  return `lnkErr_source_file_missing:${key ? t(key) : t("otherDoc")}`;
}
