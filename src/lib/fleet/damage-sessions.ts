// Чистая логика сессий осмотра и ремонта: комплект подписей, открытые метки,
// разбор data URL подписи. Без I/O — используется клиентом и server actions.

import type { SignatureInput, SignatureRole } from '@/types/vehicle-inspection'

/** Максимальный размер PNG подписи (после декодирования base64). */
export const MAX_SIGNATURE_BYTES = 200 * 1024

const REQUIRED_ROLES: SignatureRole[] = ['driver', 'inspector']

/** Обязательные подписи для завершения: водитель + проверяющий, не более одной на роль. */
export function hasRequiredSignatures(signatures: Pick<SignatureInput, 'role'>[]): boolean {
  const roles = signatures.map((s) => s.role)
  const unique = new Set(roles)
  if (unique.size !== roles.length) return false
  return REQUIRED_ROLES.every((r) => unique.has(r))
}

/** Открытые метки: есть в осмотрах, но не закрыты позицией ремонта. */
export function openMarkIds(allMarkIds: string[], closedMarkIds: Iterable<string>): string[] {
  const closed = new Set(closedMarkIds)
  return allMarkIds.filter((id) => !closed.has(id))
}

/** PNG data URL → Buffer; null, если формат не PNG data URL или слишком большой. */
export function parseSignatureDataUrl(dataUrl: string): Buffer | null {
  const prefix = 'data:image/png;base64,'
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith(prefix)) return null
  const base64 = dataUrl.slice(prefix.length)
  if (base64.length === 0 || base64.length > MAX_SIGNATURE_BYTES * 2) return null
  // Строго алфавит base64 и ничего больше. Buffer.from(..., 'base64') посторонние
  // символы молча выбрасывает, поэтому «раскодировалось — значит валидно» не
  // проверка: строка вида «…KGgo=" onerror="…» декодировалась успешно, а в
  // отчёте становилась вторым атрибутом тега img и выполняла свой код.
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return null
  try {
    const buf = Buffer.from(base64, 'base64')
    if (buf.length === 0 || buf.length > MAX_SIGNATURE_BYTES) return null
    return buf
  } catch {
    return null
  }
}
