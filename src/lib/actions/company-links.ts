"use server";

// Связка фирм (236): предложить (платформа), подтвердить/отклонить (собственник
// стороны), разорвать, показать. Все вызовы функций базы идут клиентом СЕССИИ:
// права внутри функций смотрят `verified_uid()` и `is_platform_admin()`, а с
// сервисной ролью первый пуст, второе ложно, и любая ответила бы `forbidden`.
// Сервисный клиент здесь читает только НАЗВАНИЯ фирм по id из связок, которые
// сессия уже увидела (RLS организаций не показывает собственнику соседнюю фирму).
//
// Приватные помощники стоят выше первого экспорта: карта приложения режет файл по
// `export async function` и приписала бы их предыдущему действию.

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { requirePlatform } from "@/lib/auth/platform-guard";
import {
  assertCanWrite,
  assertNotDemo,
  canEditModule,
  getSessionContext,
  hasOrgContext,
  isAdmin,
  type OrgSessionContext,
} from "@/lib/auth/session";
import { linkSideFor, transferErrorCode } from "@/lib/linked/logic";
import { loadLinkedTeamCandidates, type LinkedTeamCandidate } from "@/lib/linked/team-candidates-server";
import type { CompanyLinkStatus } from "@/lib/linked/types";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { SessionContext } from "@/types/database";

/** Связка глазами активной фирмы (экран «Связанные фирмы» в настройках). */
export type CompanyLinkView = {
  id: string;
  status: CompanyLinkStatus;
  otherCompany: { id: string; name: string };
  /** Когда подтвердила наша сторона; null — ещё нет. */
  myConfirmedAt: string | null;
  otherConfirmedAt: string | null;
  proposedAt: string;
};

/** Связка глазами платформы (кабинет): обе стороны с именами и отметками. */
export type CompanyLinkAdminView = {
  id: string;
  status: CompanyLinkStatus;
  proposedAt: string;
  companyA: { id: string; name: string; confirmedAt: string | null };
  companyB: { id: string; name: string; confirmedAt: string | null };
};

type LinkRow = {
  id: string;
  company_a: string;
  company_b: string;
  status: CompanyLinkStatus;
  proposed_at: string;
  a_confirmed_at: string | null;
  b_confirmed_at: string | null;
};

const LINK_COLUMNS = "id, company_a, company_b, status, proposed_at, a_confirmed_at, b_confirmed_at";

function failLink(error: { message: string; code?: string }): never {
  throw new ActionError(transferErrorCode(error.message, "link", error.code));
}

async function companyNames(ids: string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  if (ids.length === 0) return names;
  const { data } = await createAdminClient().from("organizations").select("id, name").in("id", ids);
  for (const o of (data ?? []) as { id: string; name: string }[]) names.set(o.id, o.name);
  return names;
}

/** Собственник отвечает от имени своей фирмы: нужна организация в сессии. */
async function requireOrgSession(): Promise<SessionContext> {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Forbidden");
  return session;
}

/**
 * Тот же вход, что у действий «Команды» (`requireAdmin` в team.ts): админ-область
 * или право «Команда» на изменение, не демо, организация не в «только чтение».
 * Зеркало, а не вызов: team.ts — "use server", и его гард приватный. Меняется там —
 * править и здесь (второй фактор не требуется — решение владельца 20.09).
 */
async function requireTeamHolder(): Promise<OrgSessionContext> {
  const session = await getSessionContext();
  if (!hasOrgContext(session) || (!isAdmin(session) && !canEditModule(session, "team"))) {
    throw new ActionError("Forbidden");
  }
  assertNotDemo(session);
  assertCanWrite(session);
  return session;
}

export async function proposeCompanyLink(companyA: string, companyB: string): Promise<{ id: string }> {
  const session = await requirePlatform();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("propose_company_link", { p_a: companyA, p_b: companyB });
  if (error) failLink(error);
  // Пустой ответ без ошибки — не успех: вызывающий получил бы { id: null }.
  if (typeof data !== "string" || !data) throw new ActionError("errSaveFailed");
  // Тот же образец, что `logPlatformAction` в platform.ts (там он не экспортирован:
  // из файла «use server» это был бы вызываемый из браузера action). По записи на
  // каждую сторону — админы обеих фирм видят действие провайдера.
  const { error: logError } = await supabase.from("platform_access_log").insert(
    [companyA, companyB].map((organization_id) => ({
      admin_user_id: session.userId,
      organization_id,
      action: "propose_company_link",
    })),
  );
  if (logError) console.error("platform_access_log (propose_company_link):", logError.message);
  revalidatePath("/", "layout");
  return { id: data };
}

export async function respondCompanyLink(linkId: string, accept: boolean): Promise<void> {
  const session = await requireOrgSession();
  // Подтверждение создаёт связку — фирме в режиме «только чтение» нельзя.
  // Отказаться можно всегда: отказ ничего не создаёт.
  if (accept) assertCanWrite(session);
  const supabase = await createClient();
  const { error } = await supabase.rpc("respond_company_link", { p_link: linkId, p_accept: accept });
  if (error) failLink(error);
  revalidatePath("/", "layout");
}

/** Разрыв собственником фирмы (настройки). Платформа рвёт через `platformDissolveCompanyLink`. */
export async function dissolveCompanyLink(linkId: string): Promise<void> {
  const session = await requireOrgSession();
  assertCanWrite(session);
  const supabase = await createClient();
  const { error } = await supabase.rpc("dissolve_company_link", { p_link: linkId });
  if (error) failLink(error);
  revalidatePath("/", "layout");
}

/** Разрыв платформой из кабинета: гард админ-хоста и запись в журнал доступа. */
export async function platformDissolveCompanyLink(linkId: string): Promise<void> {
  const session = await requirePlatform();
  const supabase = await createClient();
  // Стороны читаем ДО разрыва и без них не разрываем: иначе действие провайдера
  // осталось бы без записи в журнале доступа обеих фирм.
  const { data: link, error: readError } = await supabase
    .from("company_links")
    .select("company_a, company_b")
    .eq("id", linkId)
    .maybeSingle();
  if (readError) {
    console.error("company_links (platformDissolveCompanyLink):", readError.message);
    failLink(readError);
  }
  if (!link) throw new ActionError("lnkErr_not_found");
  const { error } = await supabase.rpc("dissolve_company_link", { p_link: linkId });
  if (error) failLink(error);
  const { error: logError } = await supabase.from("platform_access_log").insert(
    [link.company_a as string, link.company_b as string].map((organization_id) => ({
      admin_user_id: session.userId,
      organization_id,
      action: "dissolve_company_link",
    })),
  );
  if (logError) console.error("platform_access_log (dissolve_company_link):", logError.message);
  revalidatePath("/", "layout");
}

/** Связки активной фирмы (головной организации сессии), новые сверху. */
export async function listCompanyLinks(): Promise<CompanyLinkView[]> {
  const session = await getSessionContext();
  const companyId = session?.company?.id;
  if (!session || !companyId) throw new ActionError("Forbidden");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("company_links")
    .select(LINK_COLUMNS)
    .or(`company_a.eq.${companyId},company_b.eq.${companyId}`)
    .order("proposed_at", { ascending: false });
  if (error) failLink(error);
  const mine: { row: LinkRow; side: "a" | "b" }[] = [];
  for (const row of (data ?? []) as LinkRow[]) {
    const side = linkSideFor(row, companyId);
    if (side) mine.push({ row, side });
  }
  const otherId = (x: { row: LinkRow; side: "a" | "b" }) => (x.side === "a" ? x.row.company_b : x.row.company_a);
  const names = await companyNames(mine.map(otherId));
  return mine.map((x) => ({
    id: x.row.id,
    status: x.row.status,
    otherCompany: { id: otherId(x), name: names.get(otherId(x)) ?? "" },
    myConfirmedAt: x.side === "a" ? x.row.a_confirmed_at : x.row.b_confirmed_at,
    otherConfirmedAt: x.side === "a" ? x.row.b_confirmed_at : x.row.a_confirmed_at,
    proposedAt: x.row.proposed_at,
  }));
}

/** Все связки для кабинета платформы. */
export async function listAllCompanyLinks(): Promise<CompanyLinkAdminView[]> {
  await requirePlatform();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("company_links")
    .select(LINK_COLUMNS)
    .order("proposed_at", { ascending: false });
  if (error) failLink(error);
  const rows = (data ?? []) as LinkRow[];
  const names = await companyNames([...new Set(rows.flatMap((r) => [r.company_a, r.company_b]))]);
  return rows.map((r) => ({
    id: r.id,
    status: r.status,
    proposedAt: r.proposed_at,
    companyA: { id: r.company_a, name: names.get(r.company_a) ?? "", confirmedAt: r.a_confirmed_at },
    companyB: { id: r.company_b, name: names.get(r.company_b) ?? "", confirmedAt: r.b_confirmed_at },
  }));
}

/**
 * Люди связанных фирм для «Добавить из фирмы “Б”» в «Команде»: члены АКТИВНО связанных
 * фирм (и их локаций), которых ещё нет в нашей команде. Только id аккаунта, имя и
 * название фирмы — почт, телефонов и прав чужой фирмы тут нет. Добавление — отдельным
 * действием `addLinkedTeamMember` (team.ts), которое проверяет кандидата заново.
 */
export async function linkedTeamCandidates(): Promise<LinkedTeamCandidate[]> {
  const session = await requireTeamHolder();
  return loadLinkedTeamCandidates(session, await createClient());
}
