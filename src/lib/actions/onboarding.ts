"use server";

// Настройка приёма на работу: чек-листы компании в две колонки.
//
// Это правила, а не работа с конкретным человеком: право — «Чек-лист приёма»
// (145) или админ.
// Удалить можно всё, включая пункты шаблона: у компании свой процесс, и спорить
// с ним бессмысленно. Кнопка «вернуть исходный набор» существует ровно затем,
// чтобы удаление было не страшным.
//
// 12.09: должности, ответственные, сроки и выключение из настройки убраны по
// решению пользователя — «просто конфигуратор чек-листов». Остались: добавить,
// переименовать (свои), перенести в другую колонку, выше/ниже, удалить.
// 21.09 должности вернулись, но на отдельном пункте; 22.09 владелец перенёс их
// на КОЛОНКУ (`setOnboardingGroupRoles`, миграция 171): на приёме думают
// списками — «бухгалтеру операционный лист не нужен вовсе». Точечное
// ограничение пункта убрано совсем. Ответственных и сроков по-прежнему нет.

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { assertCanWrite, canEditModule, getSessionContext, hasModuleAccess } from "@/lib/auth/session";
import { explainDbError } from "./explain-error";
import type { OnboardingGroup } from "@/lib/personnel/onboarding-items";
import { isJobRole } from "@/lib/personnel/job-roles";
import { getOnboardingItems } from "@/lib/personnel/onboarding-query";
import { cleanMerges, planStandardUpgrade } from "@/lib/personnel/onboarding-standard";
import { standardLabelsAllLocales } from "@/lib/personnel/onboarding-standard-labels";
import type { JobRole } from "@/types/database";

// Гард раздела (B2, прогон 14.09): админ ИЛИ право «Чек-лист приёма: изменять». Раньше тут
// стоял только админ, а страница уже пускала по праву — человек получал отказ
// сразу после выдачи. `canEditModule` включает админа и гейт подписки; когда
// дело в подписке, причину называем ею.
async function requireAdmin() {
  const session = await getSessionContext();
  if (!session?.organization) throw new ActionError("Forbidden");
  if (!canEditModule(session, "onboarding")) {
    assertCanWrite(session);
    throw new ActionError("Forbidden");
  }
  return session;
}

/** Чтение раздела: просмотра достаточно (админ видит всё). */
async function requireView() {
  const session = await getSessionContext();
  if (!session?.organization || !hasModuleAccess(session, "onboarding")) throw new ActionError("Forbidden");
  return session;
}

const cleanGroup = (group: OnboardingGroup | undefined): OnboardingGroup =>
  group === "office" ? "office" : "field";

/**
 * Ключ своего пункта. Латиница из названия плюс хвост — на случай, когда
 * названия совпали или написаны не латиницей (у нас шесть языков, и «Спецовка»
 * даст пустой слаг).
 *
 * Ключ не показывается человеку, но живёт вечно: по нему лежат отметки в
 * `employees.onboarding`. Поэтому он неизменен после создания — переименование
 * названия ключа не трогает.
 */
function customKey(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 24);
  const tail = Math.random().toString(36).slice(2, 8);
  return slug ? `x_${slug}_${tail}` : `x_${tail}`;
}

export async function addOnboardingItem(input: { title: string; group: OnboardingGroup }) {
  const session = await requireAdmin();
  const title = input.title.trim().slice(0, 120);
  if (!title) throw new ActionError("onboardingItemNoTitle");
  const supabase = await createClient();
  const orgId = session.organization!.id;

  // Новый пункт встаёт в конец: порядок задаёт компания, и вклинивать чужую
  // строку в середину списка мы не вправе.
  const { data: last } = await supabase
    .from("onboarding_items")
    .select("sort_order")
    .eq("organization_id", orgId)
    .order("sort_order", { ascending: false })
    .limit(1)
    .maybeSingle();

  const { error } = await supabase.from("onboarding_items").insert({
    organization_id: orgId,
    key: customKey(title),
    title,
    sort_order: ((last?.sort_order as number) ?? 0) + 1,
    is_default: false,
    item_group: cleanGroup(input.group),
  });
  if (error) throw new ActionError(explainDbError(error));
  revalidatePath("/settings/onboarding");
}

/**
 * Переименовать пункт. У пункта шаблона подпись из словаря на шести языках, но
 * шаблон — лист одной компании, и другая вправе написать своё (прогулка
 * 12.09): текст компании перекрывает словарь, пустой текст возвращает словарь.
 * У своего пункта пустого названия быть не может — словаря за ним нет.
 */
export async function renameOnboardingItem(input: { id: string; title: string }) {
  const session = await requireAdmin();
  const title = input.title.trim().slice(0, 120);
  const supabase = await createClient();
  const orgId = session.organization!.id;
  if (!title) {
    const { data: row } = await supabase
      .from("onboarding_items")
      .select("is_default")
      .eq("id", input.id)
      .eq("organization_id", orgId)
      .maybeSingle();
    if (!row?.is_default) throw new ActionError("onboardingItemNoTitle");
  }
  const { data, error } = await supabase
    .from("onboarding_items")
    .update({ title })
    .eq("id", input.id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!data?.length) throw new ActionError("errNoRightsHere");
  revalidatePath("/settings/onboarding");
}

/** Перенести пункт в другую колонку. Место в порядке сохраняется. */
export async function moveOnboardingItem(input: { id: string; group: OnboardingGroup }) {
  const session = await requireAdmin();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("onboarding_items")
    .update({ item_group: cleanGroup(input.group) })
    .eq("id", input.id)
    .eq("organization_id", session.organization!.id)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!data?.length) throw new ActionError("errNoRightsHere");
  revalidatePath("/settings/onboarding");
}

/**
 * Кому положена КОЛОНКА. Пустой список — всем, как было до всякой настройки.
 *
 * Значения вне списка должностей молча отбрасываются: они никому не
 * соответствовали бы и только прятали бы колонку от всех.
 *
 * Запись проверяем `.select()`: политика 171 отдаёт ноль строк без ошибки, и
 * «сохранено» без проверки означало бы, что у человека без права настройка
 * выглядит применённой, а в базе её нет.
 */
export async function setOnboardingGroupRoles(input: { group: OnboardingGroup; roles: JobRole[] }) {
  const session = await requireAdmin();
  const roles = Array.from(new Set(input.roles.filter(isJobRole)));
  const group = cleanGroup(input.group);
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("onboarding_group_roles")
    .upsert(
      { organization_id: session.organization!.id, item_group: group, roles },
      { onConflict: "organization_id,item_group" },
    )
    .select("item_group");
  if (error) throw new ActionError(explainDbError(error));
  if (!data?.length) throw new ActionError("errNoRightsHere");
  revalidatePath("/settings/onboarding");
  // Карточка сотрудника и список считают прогресс от применимых пунктов —
  // выключенная колонка меняет знаменатель у всех людей этой должности.
  revalidatePath("/employees", "layout");
  revalidatePath("/reminders");
}

/**
 * Сдвинуть пункт на шаг внутри его колонки. Колонка перенумеровывается целиком:
 * после переносов между колонками и «+100» для своих пунктов номера не
 * сплошные, и обмен двух значений мог бы ничего не изменить.
 */
export async function reorderOnboardingItem(input: { id: string; direction: "up" | "down" }) {
  const session = await requireAdmin();
  const supabase = await createClient();
  const orgId = session.organization!.id;
  const { data: rows, error } = await supabase
    .from("onboarding_items")
    .select("id, item_group, sort_order")
    .eq("organization_id", orgId)
    .order("sort_order", { ascending: true });
  if (error) throw new ActionError(explainDbError(error));
  const me = (rows ?? []).find((r) => r.id === input.id);
  if (!me) throw new ActionError("errNoRightsHere");
  const column = (rows ?? []).filter((r) => r.item_group === me.item_group).map((r) => r.id as string);
  const at = column.indexOf(input.id);
  const to = input.direction === "up" ? at - 1 : at + 1;
  if (to < 0 || to >= column.length) return;
  column.splice(at, 1);
  column.splice(to, 0, input.id);
  // Номера колонки идут с шагом 10 от её первого: вторая колонка живёт в своих
  // числах, и пересечение с ней ни на что не влияет — порядок важен внутри.
  const base = me.item_group === "field" ? 1 : 1000;
  const results = await Promise.all(
    column.map((id, i) =>
      supabase
        .from("onboarding_items")
        .update({ sort_order: base + i * 10 })
        .eq("id", id)
        .eq("organization_id", orgId),
    ),
  );
  const failed = results.find((r) => r.error);
  if (failed?.error) throw new ActionError(explainDbError(failed.error));
  revalidatePath("/settings/onboarding");
}

/**
 * Сколько карточек уже отмечены по этому пункту. Число показываем ПЕРЕД
 * удалением: сама отметка в `employees.onboarding` останется в базе, но из
 * карточек исчезнет, и человек должен понимать масштаб.
 */
export async function countOnboardingItemUsage(itemId: string): Promise<number> {
  const session = await requireView();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { data: item } = await supabase
    .from("onboarding_items")
    .select("key")
    .eq("id", itemId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!item) return 0;

  // Отметки лежат в jsonb плоскими ключами; фильтр по ключу делаем на сервере
  // базы, чтобы не тащить в приложение весь штат.
  const { count } = await supabase
    .from("employees")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", orgId)
    .not(`onboarding->>${item.key as string}`, "is", null);
  return count ?? 0;
}

export async function deleteOnboardingItem(itemId: string) {
  const session = await requireAdmin();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("onboarding_items")
    .delete()
    .eq("id", itemId)
    .eq("organization_id", session.organization!.id)
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  if (!data?.length) throw new ActionError("errNoRightsHere");
  revalidatePath("/settings/onboarding");
}

/**
 * Перейти на стандартный список (204): недостающие стандартные пункты, колонки и
 * порядок стандарта, объединение своих пунктов с новыми стандартными — отметки
 * сотрудников переносятся со своего ключа на стандартный в той же транзакции, след — в
 * журнале. Переименованные фирмой стандартные пункты сохраняют своё название.
 *
 * План пересчитывается здесь же: предпросмотр мог устареть (кто-то удалил пункт в
 * соседней вкладке), и объединение с тем, чего уже нет, отбрасывается. База проверит то
 * же ещё раз и откажет целиком, а не применит половину.
 *
 * Заменяет прежнюю «Вернуть исходный набор»: та докладывала недостающие пункты молча,
 * рядом со своими пунктами фирмы под тем же смыслом — дубли в каждой карточке.
 */
export async function upgradeOnboardingToStandard(input: {
  merges: { from: string; to: string }[];
}): Promise<{ added: number; moved: number; merged: { from: string; to: string; employees: number }[] }> {
  const session = await requireAdmin();
  const orgId = session.organization!.id;
  const items = await getOnboardingItems(orgId);
  const plan = planStandardUpgrade(items, standardLabelsAllLocales());
  const ownKeys = new Set(items.filter((i) => !i.isDefault).map((i) => i.key));
  const merges = cleanMerges(plan, ownKeys, Array.isArray(input?.merges) ? input.merges : []);

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("upgrade_onboarding_to_standard", {
    p_org: orgId,
    p_merges: merges,
  });
  if (error) {
    if (error.message.includes("onboarding_merge_invalid")) throw new ActionError("onboardingMergeInvalid");
    throw new ActionError(explainDbError(error));
  }
  const result = (data ?? {}) as {
    added?: string[];
    moved?: string[];
    merged?: { from?: string; to?: string; title?: string; employees?: number }[];
  };
  revalidatePath("/settings/onboarding");
  // Новые пункты меняют знаменатель прогресса у всех, кто ещё не оформлен.
  revalidatePath("/employees", "layout");
  revalidatePath("/reminders");
  return {
    added: result.added?.length ?? 0,
    moved: result.moved?.length ?? 0,
    // Объединение необратимо (кнопки «назад» нет): человеку показываем, ЧТО с чем слилось —
    // «свой → стандартный», а не только число. Id людей, чьи отметки переехали, база
    // оставила в журнале (205) — по ним ошибку правят руками.
    merged: (result.merged ?? []).map((m) => ({
      from: m.title || m.from || "",
      to: m.to ?? "",
      employees: m.employees ?? 0,
    })),
  };
}
