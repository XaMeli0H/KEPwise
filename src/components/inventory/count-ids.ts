// Мелочи экрана счёта без React: id отметки от клиента и число из поля.

/**
 * uuid v4 от клиента — id отметки или новой вещи: повтор из очереди с тем же
 * id база узнаёт (`duplicate`). `crypto.randomUUID` есть только в защищённом
 * контексте (https, localhost); на телефоне по адресу локальной сети его нет —
 * тогда собираем из `getRandomValues`.
 */
export function newClientId(): string {
  const c = globalThis.crypto;
  if (typeof c?.randomUUID === "function") return c.randomUUID();
  const b = new Uint8Array(16);
  c.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * Количество из поля: запятая или точка, не меньше нуля, до двух знаков
 * (numeric(12,2) в базе). Пусто, буквы, минус — null: кнопка «Записать»
 * не отправляет то, что база отвергнет.
 */
export function parseQty(raw: string): number | null {
  const s = raw.trim().replace(",", ".");
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : null;
}
