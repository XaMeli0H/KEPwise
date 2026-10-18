// src/lib/actions/responsibilities.ts
"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, canEditModule, assertCanWrite } from "@/lib/auth/session";
import { explainDbError } from "./explain-error";
import type { ResponsibilityCategory } from "@/types/database";

// Гард раздела (B2, прогон 14.09): админ ИЛИ право «Ответственные: изменять». Раньше тут
// стоял только админ, а страница уже пускала по праву — человек получал отказ
// сразу после выдачи. `canEditModule` включает админа и гейт подписки; когда
// дело в подписке, причину называем ею.
async function requireAdmin() {
  const session = await getSessionContext();
  if (!session?.organization) throw new ActionError("Forbidden");
  if (!canEditModule(session, "responsibilities")) {
    assertCanWrite(session); // read-only орг не меняет назначения ответственных
    throw new ActionError("Forbidden");
  }
  return session;
}

type Slot = 1 | 2;

/**
 * Поставить человека ответственным за раздел (271: до двух равных). Один человек
 * в разделе — один раз. Второй слот при обоих пустых — в первый (второго без
 * первого не заводим); одинокий второй слот (первый снят каскадом или руками)
 * правится на своём месте — замена остаётся заменой, а не добавлением.
 *
 * `expectedMemberId` — кого форма видела в этом слоте (null — пусто). Пустое место
 * заполняем INSERT: занял другой админ — уникальность слота, respSlotTaken. Занятое
 * меняем UPDATE с условием «там всё ещё тот, кого видели»: ноль строк — его успели
 * заменить или снять, тоже respSlotTaken. Так гонка двух админов получает отказ, а
 * не тихое «кто последний, тот и прав» (спек Р.3).
 */
export async function setResponsibility(input: {
  category: ResponsibilityCategory;
  slot: Slot;
  memberId: string;
  expectedMemberId: string | null;
}) {
  const session = await requireAdmin();
  const orgId = session.organization!.id;
  const supabase = await createClient();
  // Ответственный — участник ЭТОЙ организации: id чужого человека ложился в
  // строку, и задачи уходили тому, кто их не увидит (ревью безопасности 15.09).
  const [{ data: member }, { data: current, error: readError }] = await Promise.all([
    supabase
      .from("organization_members")
      .select("id")
      .eq("id", input.memberId)
      .eq("organization_id", orgId)
      .maybeSingle(),
    supabase
      .from("org_responsibilities")
      .select("slot, member_id")
      .eq("organization_id", orgId)
      .eq("category", input.category),
  ]);
  if (!member) throw new ActionError("notFound");
  if (readError) throw new ActionError(explainDbError(readError));
  const rows = (current ?? []) as { slot: Slot; member_id: string }[];
  const slot: Slot = input.slot === 2 && rows.length === 0 ? 1 : input.slot;
  const already = rows.find((r) => r.member_id === input.memberId);
  if (already) {
    // Тот же человек на своём месте — нечего менять (двойной тап, повторный выбор).
    if (already.slot === slot) return;
    throw new ActionError("respSameMemberTwice");
  }

  if (!input.expectedMemberId) {
    const { error } = await supabase
      .from("org_responsibilities")
      .insert({ organization_id: orgId, category: input.category, slot, member_id: input.memberId });
    if (error) {
      // Двойной тап: первый запрос уже поставил этого же человека сюда — не отказ.
      if (error.code === "23505") {
        const { data: now } = await supabase
          .from("org_responsibilities")
          .select("slot, member_id")
          .eq("organization_id", orgId)
          .eq("category", input.category)
          .eq("slot", slot)
          .eq("member_id", input.memberId)
          .maybeSingle();
        if (now) return;
      }
      throw new ActionError(explainDbError(error));
    }
  } else {
    const { data: hit, error } = await supabase
      .from("org_responsibilities")
      .update({ member_id: input.memberId })
      .eq("organization_id", orgId)
      .eq("category", input.category)
      .eq("slot", slot)
      .eq("member_id", input.expectedMemberId)
      .select("id");
    if (error) throw new ActionError(explainDbError(error));
    // Ноль строк — в слоте уже не тот, кого видела форма (или политика отказала).
    if (!hit?.length) throw new ActionError("respSlotTaken");
  }
  revalidatePath("/settings/responsibilities");
}

/**
 * Снять ответственного из слота. Сняли первого при заполненном втором — второй
 * переезжает в первый (второго без первого не бывает). Два шага, а не одна
 * транзакция: между ними маршрут и экран читают строки по порядку слотов, так что
 * одинокий второй слот ведёт себя как первый.
 */
export async function clearResponsibility(input: { category: ResponsibilityCategory; slot: Slot }) {
  const session = await requireAdmin();
  const orgId = session.organization!.id;
  const supabase = await createClient();
  const { data: gone, error } = await supabase
    .from("org_responsibilities")
    .delete()
    .eq("organization_id", orgId)
    .eq("category", input.category)
    .eq("slot", input.slot)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  // Пусто — слот уже сняли (другой админ, двойной тап) или политика отказала.
  if (!gone?.length) throw new ActionError("notFound");
  if (input.slot === 1) {
    const { error: moveError } = await supabase
      .from("org_responsibilities")
      .update({ slot: 1 })
      .eq("organization_id", orgId)
      .eq("category", input.category)
      .eq("slot", 2)
      .select("id");
    // Пустой результат — второго не было, переезжать некому.
    if (moveError) {
      revalidatePath("/settings/responsibilities");
      throw new ActionError(explainDbError(moveError));
    }
  }
  revalidatePath("/settings/responsibilities");
}
