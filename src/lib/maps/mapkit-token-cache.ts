// Токен Apple MapKit JS у клиента: в памяти и в localStorage до «exp − 60 с».
// Так карта аварии, КЕПгео и предзагрузка берут один токен, а не по запросу на
// каждую; повторный заход на карту не ждёт сеть. С 11.11 — localStorage вместо
// sessionStorage: приложение на телефоне, закрытое и открытое снова в пределах
// получаса, не ходит за токеном заново (он живёт 30 минут и привязан к сайту, не
// к человеку; при выходе из аккаунта стирается вместе с регионами карты).
const TOKEN_URL = "/api/maps/token";
const STORAGE_KEY = "kw-mapkit-token";
const SKEW_MS = 60_000;
/** Токен без читаемого exp считаем годным недолго. */
const UNKNOWN_EXP_TTL_MS = 5 * 60_000;

/** 401/403: не вошёл или нет доступа — повтор не поможет. */
export class MapkitAuthError extends Error {
  constructor(public status: number) {
    super(`token ${status}`);
    this.name = "MapkitAuthError";
  }
}

type Cached = { token: string; exp: number };

let memory: Cached | null = null;
let inflight: Promise<string> | null = null;
/**
 * Поколение кеша: invalidate его меняет. Запрос, ушедший до сброса, свой
 * ответ в кеш уже не кладёт — иначе отвергнутый Apple токен вернулся бы.
 */
let generation = 0;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Момент истечения (мс) из поля exp JWT; нет — через UNKNOWN_EXP_TTL_MS. */
function expiryOf(token: string): number {
  try {
    const part = token.split(".")[1] ?? "";
    const json = atob(part.replace(/-/g, "+").replace(/_/g, "/"));
    const exp = Number((JSON.parse(json) as { exp?: unknown }).exp);
    if (Number.isFinite(exp) && exp > 0) return exp * 1000;
  } catch {
    // не JWT — ниже запасной срок
  }
  return Date.now() + UNKNOWN_EXP_TTL_MS;
}

const fresh = (c: Cached | null): c is Cached => !!c && c.exp - SKEW_MS > Date.now();

function readStored(): Cached | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const c = JSON.parse(raw) as Partial<Cached>;
    if (typeof c.token === "string" && typeof c.exp === "number") return { token: c.token, exp: c.exp };
  } catch {
    // хранилище недоступно — работаем из памяти
  }
  return null;
}

function store(c: Cached): void {
  memory = c;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(c));
  } catch {
    // не страшно: память остаётся
  }
}

/** Токен со своего сервера; сеть моргнула — пробуем снова, пауза растёт до 30 с. */
async function fetchToken(): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(TOKEN_URL, { cache: "no-store", credentials: "same-origin" });
      if (res.ok) return await res.text();
      if (res.status === 401 || res.status === 403) throw new MapkitAuthError(res.status);
      // Ключ не настроен — повтор не поможет.
      if (res.status === 503) throw new Error(`token ${res.status}`);
    } catch (e) {
      if (e instanceof MapkitAuthError) throw e;
      if (e instanceof Error && e.message.startsWith("token ")) throw e;
    }
    await sleep(Math.min(30_000, 1_000 * 2 ** attempt));
  }
}

/** Токен MapKit: из кеша, пока не истёк (с запасом минута), иначе с сервера. */
export function getMapkitToken(): Promise<string> {
  if (fresh(memory)) return Promise.resolve(memory.token);
  const stored = readStored();
  if (fresh(stored)) {
    memory = stored;
    return Promise.resolve(stored.token);
  }
  if (inflight) return inflight;
  const gen = generation;
  const p = fetchToken()
    .then((token) => {
      if (gen === generation) store({ token, exp: expiryOf(token) });
      return token;
    })
    .finally(() => {
      if (inflight === p) inflight = null;
    });
  inflight = p;
  return p;
}

/**
 * Источник токена для `authorizationCallback` MapKit. Первый вызов после
 * `mapkit.init` берёт кеш (вход в карту не ждёт сеть). Следующие вызовы MapKit
 * делает, когда прежний токен ему уже не годится, — тогда кеш забываем и
 * просим у сервера свежий: иначе MapKit получал бы тот же отвергнутый токен.
 */
export function mapkitAuthorizationSource(): () => Promise<string> {
  let calls = 0;
  return () => {
    if (calls++ > 0) invalidateMapkitToken();
    return getMapkitToken();
  };
}

/** Apple отвергла токен — забываем его везде, чтобы следующий запрос был свежим. */
export function invalidateMapkitToken(): void {
  resetMapkitTokenCache();
}

/** Сброс кеша (тесты и invalidateMapkitToken). */
export function resetMapkitTokenCache(): void {
  generation++;
  memory = null;
  inflight = null;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // нечего сбрасывать
  }
}
