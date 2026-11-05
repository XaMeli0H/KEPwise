// src/lib/auth/consent-memory.ts — память галочек экрана входа на этом устройстве (05.11).
//
// Владелец: «чтобы галочки, если мы их уже нажали, оставались нажатыми». Но экран входа один
// на устройство, а планшет у водителей бывает общий: галочки, запомненные «для устройства»,
// стояли бы уже нажатыми у следующего человека, а заранее отмеченная галочка — не согласие
// (CJEU C-673/17 Planet49). Поэтому память — ПО ПОЧТЕ: галочки восстанавливаются, только когда
// в поле та же почта, что их ставила. Почта лежит не открытым текстом, а хешем SHA-256.
//
// Память — удобство, не источник правды: согласие на ИИ живёт в профиле (272), AVV — у фирмы.
// Хранилище может отказать (приватный режим, запрет сайта) — тогда просто нет памяти.

export const CONSENT_MEMORY_KEY = "kw-login-consents";

export type RememberedConsents = { avv: boolean; ai: boolean };
type Store = Record<string, RememberedConsents>;

/** Почта, по которой ищем: без пробелов и регистра, как её сравнивает вход. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export async function emailKey(email: string): Promise<string | null> {
  const e = normalizeEmail(email);
  if (!e.includes("@")) return null;
  try {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`kepwise:${e}`));
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return null; // нет crypto.subtle (http без TLS) — без памяти
  }
}

function readStore(): Store {
  try {
    const raw = localStorage.getItem(CONSENT_MEMORY_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    return parsed && typeof parsed === "object" ? (parsed as Store) : {};
  } catch {
    return {};
  }
}

function writeStore(store: Store): void {
  try {
    localStorage.setItem(CONSENT_MEMORY_KEY, JSON.stringify(store));
  } catch {
    /* хранилище недоступно — без памяти */
  }
}

export async function recallConsents(email: string): Promise<RememberedConsents | null> {
  const key = await emailKey(email);
  if (!key) return null;
  const v = readStore()[key];
  return v ? { avv: v.avv === true, ai: v.ai === true } : null;
}

export async function rememberConsents(email: string, consents: RememberedConsents): Promise<void> {
  const key = await emailKey(email);
  if (!key) return;
  const store = readStore();
  if (!consents.avv && !consents.ai) delete store[key];
  else store[key] = consents;
  writeStore(store);
}

/**
 * Отзыв согласия на ИИ в профиле: на этом устройстве галочка ИИ больше не ставится сама —
 * ни у кого (почту человека профиль сюда не передаёт, а снять лишнее безвредно: соседу по
 * общему планшету придётся лишь поставить галочку заново).
 */
export function forgetAiConsents(): void {
  const store = readStore();
  for (const k of Object.keys(store)) store[k] = { ...store[k], ai: false };
  writeStore(store);
}
