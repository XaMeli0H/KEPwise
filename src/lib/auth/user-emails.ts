// src/lib/auth/user-emails.ts — почта входа нужных аккаунтов, а не первой страницы всех.
//
// M8 (прогон 27.09): «Команда и права», настройки и кабинет брали почты через
// `listUsers({ perPage: 200 | 1000 })` — первую страницу ВСЕХ аккаунтов
// платформы. С ростом числа фирм нужный человек уезжал на вторую страницу, и
// экран молча терял его почту и статус приглашения. Теперь читаем ровно те
// аккаунты, которые показываем, — по id, параллельно, но не больше
// `concurrency` запросов разом (сервер авторизации — общий на всех).
//
// Без новой функции в базе: чтение `auth.users` через SECURITY DEFINER было бы
// ещё одной дверью в таблицу аккаунтов, а admin-API уже закрыт сервисным ключом.

import { neverSignedIn } from "@/lib/team/member-email";

/** `signedIn` — был хотя бы один вход: такому человеку почту входа админ фирмы уже не меняет (13.11). */
export type AccountEmail = { email: string; confirmed: boolean; signedIn: boolean };

type AdminLike = {
  auth: {
    admin: {
      getUserById: (id: string) => Promise<{
        data: {
          user: { id: string; email?: string | null; confirmed_at?: string | null; last_sign_in_at?: string | null } | null;
        } | null;
        error: { message: string } | null;
      }>;
    };
  };
};

export async function emailsByUserIds(
  admin: AdminLike,
  ids: readonly string[],
  concurrency = 8,
): Promise<Map<string, AccountEmail>> {
  const unique = [...new Set(ids.filter(Boolean))];
  const out = new Map<string, AccountEmail>();
  let next = 0;
  const worker = async () => {
    while (next < unique.length) {
      const id = unique[next++];
      try {
        const { data, error } = await admin.auth.admin.getUserById(id);
        if (error || !data?.user) {
          if (error) console.warn("[emailsByUserIds]", id, error.message);
          continue;
        }
        out.set(id, {
          email: data.user.email ?? "",
          confirmed: Boolean(data.user.confirmed_at),
          signedIn: !neverSignedIn(data.user),
        });
      } catch (e) {
        console.warn("[emailsByUserIds]", id, e instanceof Error ? e.message : String(e));
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, unique.length)) }, worker));
  return out;
}
