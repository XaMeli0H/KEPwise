// Проверка «этот email уже занят?» до отправки приглашения.
//
// Зачем отдельный модуль, а не SDK: `inviteUserByEmail` НЕ считает ошибкой
// повторное приглашение адреса, чьё приглашение ещё не принято
// (`confirmed_at is null`) — он молча шлёт письмо второй раз и возвращает
// УЖЕ СУЩЕСТВУЮЩЕГО пользователя. Ошибку `email_exists` он даёт только тем,
// кто приглашение принял. Значит, на одном ответе invite проверку «занято»
// не построить: чужой непринятый аккаунт выглядит как только что созданный,
// и дальше по коду его профиль перезаписывается, а откат его удаляет.
//
// В SDK фильтра по email нет, поэтому ходим в admin REST GoTrue
// `GET /auth/v1/admin/users?filter=<email>` сервисным ключом — тот же приём,
// что в `requestPasswordReset` (`src/lib/actions/auth.ts`).
//
// Модуль без "use server": его импортируют и team.ts, и platform.ts.

export type EmailProbe = "exists" | "absent" | "unknown";

type AdminUser = { id?: string; email?: string | null };

// GoTrue-фильтр ищет по ПОДСТРОКЕ: по `bob@x.com` вернётся и `bobby@x.com`,
// и `bob@x.com.br`. Поэтому сверяем точное совпадение без учёта регистра.
export function hasExactEmail(users: AdminUser[], email: string): boolean {
  return exactUser(users, email) !== null;
}

/** Тот же точный поиск, но с id: нужен, чтобы добавить существующий аккаунт во вторую фирму (23.09). */
export function exactUser(users: AdminUser[], email: string): AdminUser | null {
  const needle = email.trim().toLowerCase();
  if (!needle) return null;
  return users.find((u) => (u.email ?? "").trim().toLowerCase() === needle) ?? null;
}

// "unknown" — проверить не удалось (нет ключа, сеть, нечитаемый ответ).
// Вызывающий обязан трактовать его как отказ: без подтверждения «адрес
// свободен» нельзя ни писать в чужой профиль, ни удалять пользователя при
// откате. Проверка ходит в тот же Supabase, что и сам invite, поэтому
// «проверка упала, а invite бы прошёл» — практически невозможный случай.
export async function probeEmailRegistered(email: string): Promise<EmailProbe> {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!serviceKey || !url) return "unknown";
  try {
    // per_page: без него GoTrue отдаёт дефолтную (первую) страницу — при точном
    // совпадении на не-первой странице проверка молча решит, что адрес свободен.
    const res = await fetch(
      `${url}/auth/v1/admin/users?filter=${encodeURIComponent(email.trim())}&per_page=200`,
      {
        headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
        cache: "no-store",
      },
    );
    if (!res.ok) return "unknown";
    const body = (await res.json()) as { users?: AdminUser[] };
    if (!Array.isArray(body.users)) return "unknown";
    return hasExactEmail(body.users, email) ? "exists" : "absent";
  } catch {
    return "unknown";
  }
}

/**
 * Найти id аккаунта по адресу. Человек работает в двух фирмах одним аккаунтом:
 * вторая фирма не создаёт ему новый, а добавляет членство к существующему
 * (23.09). Возвращаем null, если адрес свободен ИЛИ проверить не удалось —
 * вызывающий обязан трактовать null как «нельзя», а не «свободен».
 */
export async function findUserIdByEmail(email: string): Promise<string | null> {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!serviceKey || !url) return null;
  try {
    const res = await fetch(
      `${url}/auth/v1/admin/users?filter=${encodeURIComponent(email.trim())}&per_page=200`,
      { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` }, cache: "no-store" },
    );
    if (!res.ok) return null;
    const body = (await res.json()) as { users?: AdminUser[] };
    if (!Array.isArray(body.users)) return null;
    return exactUser(body.users, email)?.id ?? null;
  } catch {
    return null;
  }
}
