// Фото в чате (17.10, решение владельца): аватар участника — фото из его карточки
// сотрудника (`employees.photo_path`, связь — `employees.user_id`). Отдельного фото
// профиля нет. Решение осознанное: кадровое фото так видят все коллеги по чату, а не
// только держатели «Сотрудников» — владелец выбрал это вместо фото, которое каждый
// ставит себе сам. Не «исправлять» как утечку без нового решения владельца.
//
// Водитель права на «Сотрудников» не имеет, поэтому строки и подпись — служебным
// ключом, но только для активных участников ЭТОЙ компании (членство в одной из её
// локаций) и только путь в папке фото ИМЕННО этого сотрудника (`employeePhotoSignedUrls`).
// Вызывающий обязан уже пройти гард чата (участник компании или сессия поддержки).
import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { companyOrgIdsOf } from "@/lib/personnel/sick-notes-server";

type OrgLike = { id: string; parent_id?: string | null };

export type ChatAvatarRow = { employeeId: string; photoPath: string };

/** Фото участников компании по id аккаунтов. Нет карточки, фото или членства — человека в ответе нет. */
export async function chatAvatarRows(org: OrgLike, userIds: string[]): Promise<Map<string, ChatAvatarRow>> {
  const out = new Map<string, ChatAvatarRow>();
  const ids = [...new Set(userIds.filter(Boolean))];
  if (!ids.length) return out;
  const orgIds = await companyOrgIdsOf(org);
  try {
    const admin = createAdminClient();
    // Участников в компании — десятки, не тысячи: потолок PostgREST в 1000 строк
    // здесь не достаётся, но и сам список ограничен `ids`.
    const [empRes, memRes] = await Promise.all([
      admin
        .from("employees")
        .select("id, user_id, photo_path")
        .in("user_id", ids)
        .in("organization_id", orgIds)
        .is("archived_at", null)
        .not("photo_path", "is", null)
        .order("id"),
      admin
        .from("organization_members")
        .select("user_id")
        .in("user_id", ids)
        .in("organization_id", orgIds)
        .eq("is_active", true),
    ]);
    if (empRes.error || memRes.error) return out;
    const members = new Set((memRes.data ?? []).map((r) => r.user_id as string));
    for (const r of (empRes.data ?? []) as { id: string; user_id: string; photo_path: string }[]) {
      if (!members.has(r.user_id) || out.has(r.user_id)) continue;
      out.set(r.user_id, { employeeId: r.id, photoPath: r.photo_path });
    }
  } catch {
    // Без ключа — без фото: чат покажет инициалы.
  }
  return out;
}
