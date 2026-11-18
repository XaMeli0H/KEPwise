"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { explainDbError } from "./explain-error";
import { siteUrl } from "@/lib/site";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  getSessionContext,
  isAdmin,
  isOwner,
  canEditModule,
  assertCanWrite,
  assertNotDemo,
  SubscriptionReadOnlyError,
  refuseEdit,
} from "@/lib/auth/session";
import { checkGrant, checkTarget, grantRefusalKey } from "@/lib/team/grant-limits";
import { normalizeViewOnly } from "@/lib/team/module-access";
import { memberEmailPlan } from "@/lib/team/member-email";
import { authErrorKey } from "@/lib/auth/auth-errors";
import { findUserIdByEmail, probeEmailRegistered } from "@/lib/auth/admin-users";
import { recordAuditEvent } from "@/lib/audit/log";
import { loadLinkedTeamCandidates } from "@/lib/linked/team-candidates-server";
import { isUuid } from "@/lib/linked/transfer-paths";
import { changedModuleKeys } from "@/lib/audit/access-payload";
import type { ModuleAccess, SessionContext } from "@/types/database";

/**
 * Журнал изменений доступа (M7, прогон 27.09). Кто кому выдал или снял права,
 * сменил почту входа, сбросил 2FA, отключил или удалил аккаунт — раньше не
 * оставляло следа нигде. Пишется ПОСЛЕ сделанного изменения: сбой журнала не
 * повод сказать человеку «не получилось», когда доступ уже изменён, — поэтому
 * громко в лог, но без отказа. Ни паролей, ни адресов почты в запись не кладём:
 * журнал читают участники фирмы.
 */
async function auditAccess(
  session: SessionContext,
  action: string,
  targetUserId: string,
  payload: Record<string, unknown> = {},
): Promise<void> {
  if (!session.organization) return;
  try {
    await recordAuditEvent({
      organizationId: session.organization.id,
      actorId: session.userId,
      entityType: "account",
      entityId: targetUserId,
      action,
      payload,
    });
  } catch (e) {
    console.error("[team/audit]", action, e instanceof Error ? e.message : String(e));
  }
}

async function requireAdmin() {
  const session = await getSessionContext();
  // С 14.09 (145) раздел открывает и отдельное право «Команда и права», а не
  // только админ-область: собственник должен мочь выйти из операционки. Что
  // именно такой человек вправе выдать — ограничивает `checkGrant` ниже.
  if (
    !session ||
    !session.organization ||
    (!isAdmin(session) && !canEditModule(session, "team"))
  ) {
    throw refuseEdit(session);
  }
  // Публичное демо (212): приглашения, права, почта входа, 2FA и удаление
  // аккаунтов закрыты для всех в демо-компании — письма ушли бы на чужие
  // адреса, а отключённый посетитель запер бы демо для всех. Все экспортные
  // действия файла проходят через эту функцию.
  assertNotDemo(session);
  // ВТОРОЙ ФАКТОР ЗДЕСЬ БОЛЬШЕ НЕ ТРЕБУЕТСЯ (решение владельца 20.09). Раньше
  // управление командой было закрыто до ввода кода — и экраном, и здесь, чтобы
  // прямой вызов не обошёл экран. Теперь второй фактор — дело добровольное:
  // человеку он советуется напоминанием, а доступ решают только права.
  //
  // Цена решения названа прямо, чтобы её не пришлось выяснять заново: этот
  // раздел раздаёт доступы и меняет почту входа, поэтому угнанный пароль
  // администратора теперь открывает фирму целиком. Защиту от прямого вызова
  // мимо экрана продолжают держать проверки прав ниже, но не второй фактор.
  // Гейт биллинга: в read-only орг управление аккаунтами/правами закрыто (запись).
  assertCanWrite(session);
  return session;
}

/**
 * `requireAdmin` для действий, которые отвечают результатом `{ ok, error }`, а не
 * исключением (F-R2, 27.09): read-only фирма получает код `subscription_read_only`
 * текстом в форме, а не экран ошибки вместо карточки сотрудника.
 */
async function requireAdminOrRefusal(): Promise<SessionContext | { refused: string }> {
  try {
    return await requireAdmin();
  } catch (e) {
    if (e instanceof SubscriptionReadOnlyError) return { refused: "subscription_read_only" };
    if (e instanceof ActionError && e.digest === "errDemoRestricted") return { refused: e.digest };
    throw e;
  }
}

/**
 * Действия на уровне аккаунта (почта входа, 2FA) — только админ/владелец/
 * платформа в режиме поддержки. `requireAdmin` пускает и держателя `team`.
 */
async function requireAdminOnly(): Promise<{ session: SessionContext } | { refused: string }> {
  // Через отказ-значение, а не исключение: клиент `credential-field` не ловит throw, и
  // read-only фирма получала экран ошибки вместо строки под полем (17.11.2026).
  const session = await requireAdminOrRefusal();
  if ("refused" in session) return session;
  return isAdmin(session) ? { session } : { refused: "errAccountAdminOnly" };
}

/**
 * Выдающий для лимита выдачи; `null` — не ограничен (владелец, платформа).
 * Админ без владения проходит `checkGrant` как «полный», но админ-область за
 * него всё равно не выдаётся — это делает сам вызов.
 */
function granterOf(session: SessionContext): { access: ModuleAccess; isOwner: boolean } | null {
  if (isOwner(session) || session.isPlatformAdmin) return null;
  return { access: (session.membership?.module_access ?? {}) as ModuleAccess, isOwner: false };
}

/**
 * Можно ли этому человеку работать с целью (149): не-админ не трогает себя,
 * владельца, админа и людей только из чужих локаций. База откажет и сама, но
 * одним общим кодом — здесь человек получает точную причину до вызова.
 */
async function targetRefusal(
  session: SessionContext,
  target: { user_id: string; is_owner: boolean; module_access: ModuleAccess | null },
  accountWide: boolean,
): Promise<string | null> {
  const full = isAdmin(session);
  if (full) return null;
  // ВСЕ членства человека в компании, включая локации, которых вызывающий не
  // видит: RLS и `company_members` показывают ему только свои. Иначе правило
  // «на весь аккаунт» не отличило бы человека из двух локаций от своего.
  // Чтение сервисным клиентом строго в границах компании; нет ключа — отказ.
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return "serviceKeyMissing";
  }
  const companyId = session.company!.id;
  const { data: orgs, error: oErr } = await admin
    .from("organizations")
    .select("id")
    .or(`id.eq.${companyId},parent_id.eq.${companyId}`);
  const companyOrgIds = (orgs ?? []).map((o) => o.id as string);
  const { data: rows, error: mErr } = companyOrgIds.length
    ? await admin
        .from("organization_members")
        .select("organization_id")
        .eq("user_id", target.user_id)
        .in("organization_id", companyOrgIds)
    : { data: [], error: null };
  if (oErr || mErr) {
    console.error("[team/targetRefusal]", oErr?.message ?? mErr?.message);
    return "error";
  }
  return checkTarget(
    { userId: session.userId, depotIds: session.depots.map((d) => d.id), full },
    {
      userId: target.user_id,
      isOwner: target.is_owner,
      access: target.module_access ?? {},
      depotIds: (rows ?? []).map((r) => r.organization_id as string),
    },
    { accountWide },
  );
}

/**
 * Права и депо человека (127): права одни на компанию, пишутся во все его
 * строки членства функцией базы; `depotIds` — в каких депо у него доступ
 * (не передан — как сейчас). Прямой записи в organization_members нет.
 */
export async function updateMemberAccess(memberId: string, moduleAccess: ModuleAccess, depotIds?: string[]) {
  const session = await requireAdmin();
  const supabase = await createClient();
  const companyIds = session.depots.map((d) => d.id);

  // Доступ владельца менять нельзя.
  const { data: target } = await supabase
    .from("organization_members")
    .select("user_id, is_owner, module_access")
    .eq("id", memberId)
    .in("organization_id", companyIds)
    .maybeSingle();
  if (!target) throw new ActionError("notFound");
  if (target.is_owner) throw new ActionError("errOwnerProtected");
  // Не-админ: не себя, не админа, только в своих локациях (149).
  const refusal = await targetRefusal(session, {
    user_id: target.user_id as string,
    is_owner: Boolean(target.is_owner),
    module_access: target.module_access as ModuleAccess | null,
  }, false);
  if (refusal) throw new ActionError(refusal);

  // Право «Администрирование» выдаёт/снимает только владелец (или платформенный админ).
  // normalizeViewOnly — ДО checkGrant: иначе "reports": "edit" от держателя с
  // "reports": "view" читался бы как повышение и получал отказ там, где после
  // понижения до view он законен (пикер такого не пришлёт, но action вызывают и
  // напрямую).
  const next: ModuleAccess = normalizeViewOnly({ ...moduleAccess });
  const cur = (target.module_access ?? {}) as ModuleAccess;
  if (!isOwner(session) && !session.isPlatformAdmin) {
    if (cur.admin) next.admin = cur.admin;
    else delete next.admin;
  }

  // Выдать можно только то, что есть у тебя самого: иначе человек с правом
  // «Команда и права» выписал бы себе всё, чего у него нет. Отбирать можно
  // всегда — это не повышение. Платформенный админ действует как владелец.
  const granter = granterOf(session);
  const grantRefusal = granter ? grantRefusalKey(checkGrant(granter, next, cur)) : null;
  if (grantRefusal) throw new ActionError(grantRefusal);

  let depots = depotIds;
  if (!depots) {
    const { data: rows } = await supabase
      .from("organization_members")
      .select("organization_id")
      .eq("user_id", target.user_id as string)
      .in("organization_id", companyIds);
    depots = (rows ?? []).map((r) => r.organization_id as string);
  }
  const { error } = await supabase.rpc("company_set_member_access", {
    p_company: session.company!.id,
    p_user: target.user_id as string,
    p_access: next,
    p_depots: depots,
  });
  // Причину базы — словами: лимит выдачи, своя строка, защищённый админ (149).
  if (error) throw new ActionError(explainDbError(error));
  // Только названия изменённых модулей — не полные наборы прав до и после (журнал читают все члены).
  await auditAccess(session, "access_changed", target.user_id as string, {
    modules: changedModuleKeys(cur, next),
    depots,
  });
  revalidatePath("/settings/team");
  revalidatePath("/", "layout");
}

// Пригласить в организацию: GoTrue сам создаёт пользователя БЕЗ пароля и шлёт
// письмо со ссылкой на /auth/callback, где человек задаёт пароль сам. Пароля не
// видит никто, включая админа. inviteUserByEmail — admin-эндпоинт, капча к нему
// не применяется (в отличие от публичного /recover).
/**
 * Аккаунт «наш» — только если все его членства внутри этой компании и он не
 * платформенный. Иначе смена почты, сброс 2FA и удаление auth-аккаунта
 * (admin-API GoTrue) были бы доступны админу компании над чужим человеком
 * (128: захват аккаунта через членство).
 */
async function userConfinedToCompany(
  admin: ReturnType<typeof createAdminClient>,
  userId: string,
  depotIds: string[],
): Promise<boolean> {
  const [{ data: platform, error: pErr }, { data: outside, error: oErr }, { data: attached, error: aErr }] = await Promise.all([
    admin.from("platform_admins").select("user_id").eq("user_id", userId).maybeSingle(),
    admin.from("organization_members").select("id").eq("user_id", userId).not("organization_id", "in", `(${depotIds.join(",")})`).limit(1),
    // Прикреплённый аккаунт (177) — чужой, даже если других членств у него сейчас нет:
    // человек завёл его не по приглашению этой фирмы. Без этой проверки админ фирмы
    // прикреплял «ничейный» аккаунт бывшего сотрудника и менял ему почту входа
    // (проверка безопасности 12.11). То же правило в базе — account_confined_to_company.
    admin.from("organization_members").select("id").eq("user_id", userId).in("organization_id", depotIds).eq("attached", true).limit(1),
  ]);
  // Fail-closed: не смогли проверить — считаем, что человек может быть чужим.
  if (pErr || oErr || aErr) {
    console.error("[team/userConfinedToCompany]", pErr?.message ?? oErr?.message ?? aErr?.message);
    return false;
  }
  return !platform && !(outside?.length) && !(attached?.length);
}

/** Компания и её депо из сессии — параметр функций членства (127). */
function companyOf(session: SessionContext): { id: string; depotIds: string[] } {
  return { id: session.company!.id, depotIds: session.depots.map((d) => d.id) };
}

/**
 * Есть ли у аккаунта членство в депо этой компании. `null` — проверить не
 * удалось: вызывающий отказывает, а не идёт веткой «чужой аккаунт» (M8, 27.09 —
 * раньше адрес искали по первой тысяче аккаунтов платформы, и человек своей же
 * фирмы за её пределами попадал в «чужие», где ему переписывали права).
 */
async function isUserInCompany(
  admin: ReturnType<typeof createAdminClient>,
  userId: string,
  depotIds: string[],
): Promise<boolean | null> {
  const { data, error } = await admin
    .from("organization_members")
    .select("id")
    .eq("user_id", userId)
    .in("organization_id", depotIds)
    .limit(1);
  if (error) {
    console.error("[team/isUserInCompany]", error.message);
    return null;
  }
  return Boolean(data?.length);
}

/**
 * Права к выдаче: нормализованный набор и отказ лимита выдачи (149). Один код на
 * приглашение по почте и на добавление из связанной фирмы — лимиты не расходятся.
 * Новый человек: для ИИ отсутствие «none» — это выдача.
 */
function grantedAccess(
  moduleAccess: ModuleAccess,
  allowAdminGrant: boolean,
  granter: { access: ModuleAccess; isOwner: boolean } | null,
): { access: ModuleAccess } | { error: string } {
  const access: ModuleAccess = normalizeViewOnly({ ...moduleAccess });
  if (!allowAdminGrant) delete access.admin;
  const refusal = granter ? grantRefusalKey(checkGrant(granter, access, {}, { targetIsNew: true })) : null;
  return refusal ? { error: refusal } : { access };
}

/**
 * Прикрепить СУЩЕСТВУЮЩИЙ аккаунт к фирме членством. Пускать или нет, решает база
 * (175/177): здесь не дублируем правило, чтобы оно не разошлось с тем, что реально стоит.
 * Единственный путь записи и для «существующий адрес», и для «Добавить из фирмы “Б”».
 */
async function attachExistingAccount(
  company: { id: string; depotIds: string[] },
  userId: string,
  access: ModuleAccess,
  depotIds: string[] | undefined,
  /** Код для отказа базы, который `explainDbError` не распознал: у каждого пути свой. */
  fallbackError: string,
  /** Метка пути в логе. */
  logLabel: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const supabase = await createClient();
  const { error: attachErr } = await supabase.rpc("company_set_member_access", {
    p_company: company.id,
    p_user: userId,
    p_access: access,
    p_depots: depotIds ?? company.depotIds.slice(0, 1),
    // Существующий аккаунт всегда «прикреплённый»: база сама ставит признак только тому,
    // у кого есть членства в других фирмах, а у ничейного аккаунта их нет.
    p_attached: true,
  });
  if (attachErr) {
    console.error(`[${logLabel}] attach existing failed:`, attachErr.message);
    return { ok: false, error: explainDbError(attachErr, fallbackError) };
  }
  revalidatePath("/settings/team");
  return { ok: true };
}

// Право «Администрирование» в наборе доступа может выдать только владелец.
// `invited` отвечает ровно на «письмо ушло?» и не зависит от `ok`/`userId`: после
// успешного inviteUserByEmail упасть может ещё вставка членства, и тогда молчать
// нельзя — иначе админ решит, что приглашения не было, и заведёт второй аккаунт.
//
// Внутреннее ядро: отдаёт userId, наружу его не показываем (см. grantEmployeeAccess).
async function inviteToOrg(
  company: { id: string; depotIds: string[] },
  input: { fullName: string; email: string; moduleAccess: ModuleAccess; depotIds?: string[] },
  allowAdminGrant: boolean,
  /** Лимит выдачи (149); `null` — выдающий не ограничен. */
  granter: { access: ModuleAccess; isOwner: boolean } | null,
  /** Для письма-приглашения: «<кто> зовёт тебя в <фирма>» (supabase/templates/invite.html). */
  letter: { orgName: string; invitedBy: string },
): Promise<{ ok: boolean; error?: string; invited?: boolean; userId?: string }> {
  // Лимит выдачи — ДО письма: после inviteUserByEmail отказ базы оставил бы
  // человеку письмо в аккаунт, который тут же сносится.
  const granted = grantedAccess(input.moduleAccess, allowAdminGrant, granter);
  if ("error" in granted) return { ok: false, error: granted.error };
  const access = granted.access;

  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: false, error: "serviceKeyMissing" };
  }

  const email = input.email.trim();
  const fullName = input.fullName.trim();

  // Занятость адреса проверяем ДО письма: inviteUserByEmail не ошибается на
  // адресе с непринятым приглашением — он повторно шлёт письмо и возвращает
  // уже существующего (возможно, ЧУЖОГО) пользователя. Без этой проверки мы бы
  // перезаписали его профиль сервисным клиентом и втащили его в свою орг.
  // "unknown" трактуем как отказ: без подтверждения «адрес свободен» писать
  // сервисным клиентом нельзя (проверка ходит в тот же Supabase, что и invite).
  const probe = await probeEmailRegistered(email);
  if (probe === "exists") {
    // Адрес уже в команде этой компании (в другом депо) — не второй аккаунт, а
    // галочка депо в «Команде и правах».
    // Аккаунт ищем точным адресом (findUserIdByEmail), не первой страницей всех.
    const userId = await findUserIdByEmail(email);
    if (!userId) return { ok: false, error: "error" };
    const inCompany = await isUserInCompany(admin, userId, company.depotIds);
    if (inCompany === null) return { ok: false, error: "error" };
    if (inCompany) return { ok: false, error: "errAlreadyInCompany" };
    // 23.09: человек работает в двух фирмах ОДНИМ аккаунтом. Письма нет —
    // аккаунт у него уже есть, войдёт прежним паролем и выберет фирму в шапке.
    const attached = await attachExistingAccount(company, userId, access, input.depotIds, "emailExists", "team/inviteToOrg");
    if (!attached.ok) return { ok: false, error: attached.error };
    // invited:false — письма не было, и экран обязан сказать именно это.
    return { ok: true, invited: false, userId };
  }
  if (probe === "unknown") return { ok: false, error: "error" };

  const { data, error } = await admin.auth.admin.inviteUserByEmail(email, {
    redirectTo: `${siteUrl}/auth/callback`,
    data: { full_name: fullName, org_name: letter.orgName, invited_by: letter.invitedBy },
  });
  // Письмо не ушло — пользователь не создан. «Аккаунт есть, войти некому» не бывает.
  if (error || !data?.user) return { ok: false, error: authErrorKey(error?.message) };

  // Страховка от гонки (два админа зовут один адрес одновременно): у только что
  // созданного пользователя членств нет вообще. Есть — значит вернулся чужой,
  // и трогать его профиль/членства мы не имеем права.
  const { data: existing, error: raceErr } = await admin
    .from("organization_members")
    .select("id")
    .eq("user_id", data.user.id)
    .limit(1);
  // Fail-closed: выборка не удалась — трактуем как «гонка не исключена», не
  // как «гонки нет», иначе рискуем перезаписать профиль/членства чужого юзера.
  if (raceErr) {
    console.error("[team/inviteToOrg] race check failed:", raceErr.message);
    return { ok: false, error: "error" };
  }
  // Раз inviteUserByEmail дошёл сюда без ошибки, а у вернувшегося юзера уже
  // есть чужое членство — это не наш свежесозданный аккаунт, а чужой
  // непринятый (confirmed_at is null, см. admin-users.ts): GoTrue в этом
  // случае молча шлёт письмо ПОВТОРНО. invited:true — письмо реально ушло.
  if (existing?.length) return { ok: false, invited: true, error: "emailExists" };

  await admin.from("profiles").upsert({ id: data.user.id, full_name: fullName });
  // Членство — только функцией компании (127): права одни, депо — выбранные.
  const supabase = await createClient();
  const { error: mErr } = await supabase.rpc("company_set_member_access", {
    p_company: company.id,
    p_user: data.user.id,
    p_access: access,
    p_depots: input.depotIds ?? company.depotIds.slice(0, 1),
  });
  // Сырой текст Postgres пользователю не показываем — generic-ключ + лог.
  if (mErr) {
    console.error("[team/inviteToOrg] membership insert failed:", mErr.message);
    // Распознанная причина базы (лимит выдачи, одна локация, чужой аккаунт) —
    // словами; всё прочее — общий ключ.
    const code = explainDbError(mErr, "error");
    // Аккаунт без членства — мёртвый: повторное приглашение упрётся в
    // «адрес занят», а войти ему некуда. Сносим (он наш: членств не было),
    // чтобы админ мог просто попробовать снова.
    const { error: dErr } = await admin.auth.admin.deleteUser(data.user.id);
    if (dErr) console.error("[team/inviteToOrg] cleanup failed:", dErr.message);
    return { ok: false, invited: !!dErr, error: code };
  }
  revalidatePath("/settings/team");
  return { ok: true, invited: true, userId: data.user.id };
}

// Свободного приглашения «имя + почта» больше нет (решение владельца 17.10):
// доступ новому человеку выдаётся только выбором сотрудника — `grantEmployeeAccess`.
// Иначе в фирме копились аккаунты без карточки, и ни табельного номера, ни
// документов, ни туров за таким аккаунтом не было.

/**
 * «Добавить из фирмы “Б”» (Task 10): человек связанной фирмы получает членство в нашей.
 * Приходит id аккаунта, а не почта: адрес чужого человека клиенту не отдаётся и здесь
 * не нужен. Кандидата сервер проверяет заново — userId из браузера не доказывает, что
 * человек состоит в АКТИВНО связанной фирме (связку могли разорвать, пока форма была
 * открыта). Права, лимит выдачи и «Администрирование — только владельцу» — как у
 * приглашения; письма нет.
 */
export async function addLinkedTeamMember(input: {
  userId: string;
  moduleAccess: ModuleAccess;
  /** Депо с доступом; не передано — текущее. */
  depotIds?: string[];
}): Promise<{ ok: boolean; error?: string }> {
  const session = await requireAdmin();
  if (!isUuid(input.userId)) return { ok: false, error: "forbidden" };
  let isCandidate: boolean;
  try {
    isCandidate = (await loadLinkedTeamCandidates(session, await createClient())).some((c) => c.userId === input.userId);
  } catch (e) {
    console.error("[team/addLinkedTeamMember] candidates:", e instanceof Error ? e.message : String(e));
    return { ok: false, error: "error" };
  }
  // Связку разорвали или человек ушёл из той фирмы, пока форма была открыта.
  if (!isCandidate) return { ok: false, error: "lnkErr_candidate_gone" };
  const granted = grantedAccess(input.moduleAccess, isOwner(session) || Boolean(session.isPlatformAdmin), granterOf(session));
  if ("error" in granted) return { ok: false, error: granted.error };
  const depotIds = input.depotIds ?? [session.organization!.id];
  const attached = await attachExistingAccount(
    companyOf(session),
    input.userId,
    granted.access,
    depotIds,
    "error",
    "team/addLinkedTeamMember",
  );
  if (!attached.ok) return { ok: false, error: attached.error };
  await auditAccess(session, "account_attached", input.userId, { access: granted.access, depots: depotIds, via: "linked_company" });
  return { ok: true };
}

/**
 * Откат выдачи, когда карточку привязать не удалось. Новый аккаунт (письмо ушло)
 * удаляется целиком — членств вне этой выдачи у него нет (см. inviteToOrg).
 * Прикреплённый существующий — теряет членства в депо этой компании: до выдачи
 * его в компании не было (`isUserInCompany`), чужие фирмы не трогаем.
 * true — откат удался.
 */
async function rollbackGrant(userId: string, invited: boolean, depotIds: string[]): Promise<boolean> {
  try {
    const admin = createAdminClient();
    if (invited) {
      const { error } = await admin.auth.admin.deleteUser(userId);
      if (error) console.error("[team/grantEmployeeAccess] rollback deleteUser:", error.message);
      return !error;
    }
    const { error } = await admin.from("organization_members").delete().eq("user_id", userId).in("organization_id", depotIds).select("id");
    if (error) console.error("[team/grantEmployeeAccess] rollback membership:", error.message);
    return !error;
  } catch (e) {
    console.error("[team/grantEmployeeAccess] rollback:", e instanceof Error ? e.message : String(e));
    return false;
  }
}

/**
 * Выдать доступ сотруднику: приглашение (ядро `inviteToOrg`) + `employees.user_id`.
 * С 17.10 это ЕДИНСТВЕННЫЙ путь нового доступа — и из карточки сотрудника, и из
 * «Команды и прав»: аккаунт всегда рождается привязанным к карточке.
 *
 * Карточку сервер проверяет заново, браузеру не верим: сотрудник должен жить в
 * одной из локаций компании, доступных вызывающему (RLS это же и держит), быть не
 * в архиве и без аккаунта. Имя — из карточки, если форма его не прислала.
 * Депо доступа: переданные, иначе локация самой карточки.
 */
export async function grantEmployeeAccess(input: {
  employeeId: string;
  /** Имя для приглашения; не передано — из карточки. */
  fullName?: string;
  email: string;
  moduleAccess: ModuleAccess;
  /** Депо с доступом (127); не передано — локация карточки. */
  depotIds?: string[];
}): Promise<{ ok: boolean; error?: string; invited?: boolean }> {
  const gate = await requireAdminOrRefusal();
  if ("refused" in gate) return { ok: false, error: gate.refused };
  const session = gate;
  if (!isUuid(input.employeeId)) return { ok: false, error: "notFound" };
  if (!input.email?.trim()) return { ok: false, error: "accountEmailRequired" };
  const companyDepotIds = session.depots.map((d) => d.id);
  // Депо доступа — только локации компании вызывающего: id из браузера не доказывает ничего.
  if (input.depotIds && (input.depotIds.length === 0 || input.depotIds.some((d) => !companyDepotIds.includes(d)))) {
    return { ok: false, error: "notFound" };
  }
  const supabase = await createClient();

  const { data: emp, error: empErr } = await supabase
    .from("employees")
    .select("id, user_id, organization_id, full_name, archived_at")
    .eq("id", input.employeeId)
    .in("organization_id", companyDepotIds)
    .maybeSingle();
  if (empErr) {
    console.error("[team/grantEmployeeAccess] employee:", empErr.message);
    return { ok: false, error: "error" };
  }
  if (!emp) return { ok: false, error: "notFound" };
  if (emp.user_id) return { ok: false, error: "alreadyLinked" };
  if (emp.archived_at) return { ok: false, error: "errEmployeeArchived" };
  const empOrgId = emp.organization_id as string;
  const fullName = input.fullName?.trim() || (emp.full_name as string);
  const depotIds = input.depotIds ?? [empOrgId];

  const res = await inviteToOrg(
    companyOf(session),
    { fullName, email: input.email, moduleAccess: input.moduleAccess, depotIds },
    isOwner(session) || Boolean(session.isPlatformAdmin),
    granterOf(session),
    { orgName: session.company?.name ?? session.organization?.name ?? "", invitedBy: session.profile?.full_name ?? "" },
  );
  // Признак отправки письма прокидываем как есть: он живёт отдельно от ok/userId
  // (см. inviteToOrg). userId наружу не отдаём — он нужен только здесь.
  if (!res.ok || !res.userId) return { ok: false, invited: res.invited, error: res.error };

  // Привязка — сервисным клиентом (security-guard 17.10): оператор этого действия —
  // держатель «Команды и прав», а запись в `employees` RLS открывает только правке
  // «Персонала»/«Автопарка». Клиентом сессии такой держатель получал письмо ушедшим,
  // а UPDATE — ноль строк: аккаунт без карточки, ровно то, что здесь запрещено.
  // Карточка уже проверена выше клиентом сессии; фильтр тот же, гонку держит
  // `.is("user_id", null)`.
  let linkOk = false;
  let linkCode = "error";
  try {
    const { data: linked, error: linkErr } = await createAdminClient()
      .from("employees")
      // Новый доступ снимает отметку «сам удалил аккаунт» (273).
      .update({ user_id: res.userId, account_self_deleted_at: null })
      .eq("id", input.employeeId)
      .eq("organization_id", empOrgId)
      .is("user_id", null)
      .select("id");
    if (linkErr) {
      if (linkErr.code === "23505") linkCode = "alreadyLinked";
      else console.error("[team/grantEmployeeAccess] link failed:", linkErr.message);
    } else if (linked?.length) {
      linkOk = true;
    } else {
      // Гонка: карточку успели связать параллельно — чужую связь не перезаписываем.
      linkCode = "alreadyLinked";
    }
  } catch (e) {
    console.error("[team/grantEmployeeAccess] link failed:", e instanceof Error ? e.message : String(e));
  }
  if (!linkOk) {
    // Аккаунт без карточки не оставляем: откатываем ровно то, что сделали выше.
    const rolledBack = await rollbackGrant(res.userId, Boolean(res.invited), companyDepotIds);
    // Откат не удался и письмо ушло — экран обязан сказать, что приглашение было.
    return { ok: false, invited: Boolean(res.invited) && !rolledBack, error: linkCode };
  }
  await auditAccess(session, "employee_access_granted", res.userId, {
    employeeId: input.employeeId,
    access: input.moduleAccess,
    depots: depotIds,
    invited: res.invited ?? false,
  });
  revalidatePath(`/employees/${input.employeeId}`);
  revalidatePath("/settings/team");
  // invited:false — существующий аккаунт прикреплён членством, письма не было.
  return { ok: true, invited: res.invited ?? false };
}

// Привязать существующий аккаунт к сотруднику.
export async function linkEmployeeAccount(
  employeeId: string,
  memberId: string,
): Promise<{ ok: boolean; error?: string }> {
  const gate = await requireAdminOrRefusal();
  if ("refused" in gate) return { ok: false, error: gate.refused };
  const session = gate;
  const orgId = session.organization!.id;
  if (!isUuid(employeeId) || !isUuid(memberId)) return { ok: false, error: "notFound" };
  const supabase = await createClient();

  const { data: emp } = await supabase
    .from("employees")
    .select("id, user_id, archived_at")
    .eq("id", employeeId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!emp) return { ok: false, error: "notFound" };
  if (emp.user_id) return { ok: false, error: "alreadyLinked" };
  // Те же проверки, что у grantEmployeeAccess: запись идёт служебным ключом, и
  // архивную карточку должен отвергнуть код, а не RLS (ревью 20.10).
  if (emp.archived_at) return { ok: false, error: "errEmployeeArchived" };

  const { data: member } = await supabase
    .from("organization_members")
    .select("user_id, is_owner, module_access")
    .eq("id", memberId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!member) return { ok: false, error: "notFound" };
  // Не-админ не привязывает к карточке ни свой аккаунт, ни аккаунт админа или
  // владельца (ревью безопасности 15.09): правила цели те же, что у прав.
  const refusal = await targetRefusal(
    session,
    {
      user_id: member.user_id as string,
      is_owner: Boolean(member.is_owner),
      module_access: member.module_access as ModuleAccess | null,
    },
    false,
  );
  if (refusal) return { ok: false, error: refusal };

  // Служебным ключом, как в grantEmployeeAccess (17.10): RLS `employees write` даёт
  // запись только «Персоналу»/«Автопарку», а привязывает и держатель «Команды и прав»
  // — под его сессией UPDATE молча возвращал ноль строк и «уже привязан». Карточка и
  // член уже проверены выше клиентом сессии; гонку держит `.is("user_id", null)`.
  let adminForLink;
  try {
    adminForLink = createAdminClient();
  } catch {
    return { ok: false, error: "serviceKeyMissing" };
  }
  const { data: updated, error } = await adminForLink
    .from("employees")
    .update({ user_id: member.user_id, account_self_deleted_at: null })
    .eq("id", employeeId)
    .eq("organization_id", orgId)
    .is("user_id", null)
    .is("archived_at", null)
    .select("id");
  if (error) {
    // 23505 — аккаунт уже привязан к другому сотруднику (уникальный индекс).
    if (error.code !== "23505") console.error("[team/linkEmployeeAccount]", error.message);
    return { ok: false, error: error.code === "23505" ? "alreadyLinked" : "error" };
  }
  if (!updated?.length) return { ok: false, error: "alreadyLinked" }; // сотрудник уже связан
  await auditAccess(session, "employee_access_linked", member.user_id as string, { employeeId });
  revalidatePath(`/employees/${employeeId}`);
  revalidatePath("/settings/team");
  return { ok: true };
}

// Отвязать аккаунт от сотрудника (аккаунт остаётся жить).
export async function unlinkEmployeeAccess(
  employeeId: string,
): Promise<{ ok: boolean; error?: string }> {
  const gate = await requireAdminOrRefusal();
  if ("refused" in gate) return { ok: false, error: gate.refused };
  const session = gate;
  const orgId = session.organization!.id;
  const supabase = await createClient();
  const { data: before } = await supabase
    .from("employees")
    .select("user_id")
    .eq("id", employeeId)
    .eq("organization_id", orgId)
    .maybeSingle();
  const { data: unlinked, error } = await supabase
    .from("employees")
    .update({ user_id: null })
    .eq("id", employeeId)
    .eq("organization_id", orgId)
    .select("id");
  if (error) {
    console.error("[team/unlinkEmployeeAccess]", error.message);
    return { ok: false, error: "error" };
  }
  if (!unlinked?.length) return { ok: false, error: "errNoRightsHere" };
  if (before?.user_id) await auditAccess(session, "employee_access_unlinked", before.user_id as string, { employeeId });
  revalidatePath(`/employees/${employeeId}`);
  revalidatePath("/settings/team");
  return { ok: true };
}

// Найти user_id члена (с защитой владельца). Возвращает userId или ошибку.
async function resolveMemberUser(
  memberId: string,
  /** Действие на весь аккаунт (удаление): цель только в локациях вызывающего. */
  accountWide: boolean,
): Promise<{ userId?: string; error?: string }> {
  const session = await requireAdmin();
  const supabase = await createClient();
  // Строка членства может лежать в любом депо компании (127).
  const { data: target } = await supabase
    .from("organization_members")
    .select("user_id, is_owner, module_access")
    .eq("id", memberId)
    .in("organization_id", session.depots.map((d) => d.id))
    .maybeSingle();
  if (!target) return { error: "notFound" };
  if (target.is_owner && !isOwner(session) && !session.isPlatformAdmin) return { error: "errOwnerProtected" };
  // Почта, 2FA и удаление идут admin-API мимо функций базы: правило цели (149)
  // здесь единственная защита админа от держателя права «Команда и права».
  const refusal = await targetRefusal(session, {
    user_id: target.user_id as string,
    is_owner: Boolean(target.is_owner),
    module_access: target.module_access as ModuleAccess | null,
  }, accountWide);
  if (refusal) return { error: refusal };
  return { userId: target.user_id as string };
}

// Повторно отправить приглашение: письмо потерялось/попало в спам. Работает
// ТОЛЬКО пока приглашение не принято — GoTrue шлёт его заново; принявшему он
// ответит email_exists. Пароль уже вошедшего сотрудника админ сменить не может
// вообще: публичный /recover требует капчу, а её токен добывается только в
// браузере самого человека («Забыли пароль?» на входе).
export async function resendMemberInvite(
  memberId: string,
): Promise<{ ok: boolean; error?: string }> {
  // Почту не меняет — правила цели без «всего аккаунта» достаточно.
  const { userId, error } = await resolveMemberUser(memberId, false);
  if (!userId) return { ok: false, error };
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: false, error: "serviceKeyMissing" };
  }
  const { data: found, error: gErr } = await admin.auth.admin.getUserById(userId);
  const email = found?.user?.email;
  if (gErr || !email) return { ok: false, error: "notFound" };

  const { error: iErr } = await admin.auth.admin.inviteUserByEmail(email, {
    redirectTo: `${siteUrl}/auth/callback`,
  });
  if (iErr) return { ok: false, error: authErrorKey(iErr.message) };
  return { ok: true };
}

// Сбросить 2FA сотрудника (потерял телефон): admin API удаляет его факторы,
// при следующем заходе в «Команда и права» он настроит аутентификатор заново.
export async function resetMemberTwoFa(memberId: string): Promise<{ ok: boolean; error?: string }> {
  // Только админ (прогон 14.09, захват аккаунта): сброс 2FA идёт admin-API мимо
  // правил базы и лимитом выдачи не ограничивается. С почтой и «забыли пароль»
  // держатель права «Команда и права» входил бы под чужим аккаунтом.
  const gate = await requireAdminOnly();
  if ("refused" in gate) return { ok: false, error: gate.refused };
  const { session } = gate;
  const { userId, error } = await resolveMemberUser(memberId, true);
  if (!userId) return { ok: false, error };
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: false, error: "serviceKeyMissing" };
  }
  // Аккаунт живёт и в другой фирме (или это провайдер): его защиту админ этой
  // фирмы не снимает — сбрасывает поддержка в кабинете платформы (U1, /qa 28.09).
  // Код говорит, к кому идти, а не общее «нет доступа».
  if (!(await userConfinedToCompany(admin, userId, session.depots.map((d) => d.id)))) {
    return { ok: false, error: "errTwoFaResetViaSupport" };
  }
  const { data, error: lErr } = await admin.auth.admin.mfa.listFactors({ userId });
  if (lErr) return { ok: false, error: authErrorKey(lErr.message) };
  for (const f of data?.factors ?? []) {
    const { error: dErr } = await admin.auth.admin.mfa.deleteFactor({ userId, id: f.id });
    if (dErr) return { ok: false, error: authErrorKey(dErr.message) };
  }
  await auditAccess(session, "two_fa_reset", userId, { factors: (data?.factors ?? []).length });
  return { ok: true };
}

// Сменить email (логин) аккаунта — только тому, кто ещё НИ РАЗУ не входил: исправление
// опечатки в приглашении (решение владельца 13.11.2026, правило — src/lib/team/member-email.ts).
// Кто уже входил, меняет почту сам в «Профиле», с подтверждением по ссылке на новый адрес:
// иначе админ мгновенно записывал на аккаунт любой адрес, и «Не помнишь пароль?» отдавало
// аккаунт владельцу этого адреса. Исключение — платформа в сессии поддержки: она меняет адрес
// и вошедшему, как раньше (единственный выход, когда человек потерял и почту, и пароль).
// `invited` — приглашение было не принято, письмо ушло на новый адрес (true) или уйти не
// смогло (false: адрес уже сменён, повторить можно кнопкой «Отправить приглашение повторно»).
export async function changeMemberEmail(
  memberId: string,
  email: string,
): Promise<{ ok: boolean; error?: string; invited?: boolean }> {
  if (!email.trim()) return { ok: false, error: "error" };
  // Только админ: см. resetMemberTwoFa — почта входа = ключ к аккаунту.
  const gate = await requireAdminOnly();
  if ("refused" in gate) return { ok: false, error: gate.refused };
  const { session } = gate;
  const { userId, error } = await resolveMemberUser(memberId, true);
  if (!userId) return { ok: false, error };
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: false, error: "serviceKeyMissing" };
  }
  if (!(await userConfinedToCompany(admin, userId, session.depots.map((d) => d.id)))) {
    return { ok: false, error: "forbidden" };
  }
  // Состояние аккаунта — из Auth, не с экрана: поле на экране спрятано, но действие зовётся
  // и мимо него. Не прочитали — отказ, а не смена вслепую.
  const { data: found, error: gErr } = await admin.auth.admin.getUserById(userId);
  if (gErr || !found?.user) return { ok: false, error: "notFound" };
  const plan = memberEmailPlan(found.user, email, { support: session.isPlatformAdmin });
  if (plan.kind === "same") return { ok: true };
  if (plan.kind === "refuse") return { ok: false, error: "errMemberEmailSelfOnly" };
  // Непринятое приглашение подтверждённым НЕ помечаем: подтверждённому адресу GoTrue
  // приглашение не шлёт, и человек с новым адресом остался бы без письма.
  const { error: uErr } = await admin.auth.admin.updateUserById(userId, {
    email: plan.email,
    email_confirm: plan.kind === "direct",
  });
  // Сырой текст GoTrue пользователю не показываем — сопоставляем через общий
  // маппер (см. auth-errors.ts), иначе UI замаскирует его в generic "Ошибка".
  if (uErr) return { ok: false, error: authErrorKey(uErr.message) };
  // Адресов в журнал не кладём — только факт смены (журнал читают участники фирмы).
  await auditAccess(session, "login_email_changed", userId);
  revalidatePath("/settings/team");
  if (plan.kind === "reinvite") {
    // Новое письмо делает ссылку из старого (на адрес с опечаткой) недействительной.
    const { error: iErr } = await admin.auth.admin.inviteUserByEmail(plan.email, {
      redirectTo: `${siteUrl}/auth/callback`,
    });
    if (iErr) console.error("[team/changeMemberEmail] invite to the new address failed:", iErr.message);
    return { ok: true, invited: !iErr };
  }
  return { ok: true };
}

// Удалить аккаунт с чисткой в БД: убираем членство в этой орг; если у пользователя нет
// других организаций — удаляем сам auth-аккаунт (каскадом чистятся profile/права). Владельца
// и себя удалить нельзя.
export async function deleteMember(memberId: string): Promise<{ ok: boolean; error?: string }> {
  const session = await requireAdmin();
  // Удаление сносит auth-аккаунт — необратимо. Как почта и 2FA, это действие
  // только админа; держатель права «Команда и права» может отключить аккаунт
  // (обратимо). Ревью безопасности 15.09, решение в qa/decisions.md.
  if (!isAdmin(session)) return { ok: false, error: "errDeleteAccountAdminOnly" };
  const { userId, error } = await resolveMemberUser(memberId, true);
  if (!userId) return { ok: false, error };
  if (userId === session.userId) return { ok: false, error: "errOwnAccess" };

  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: false, error: "serviceKeyMissing" };
  }
  // Из компании — целиком, во всех депо (127); функция чистит и ответственных.
  const supabase = await createClient();
  const { error: rpcErr } = await supabase.rpc("company_delete_member", {
    p_company: session.company!.id,
    p_user: userId,
  });
  if (rpcErr) return { ok: false, error: explainDbError(rpcErr, "error") };
  // Рвём связь с кадровыми записями компании (auth-юзер может жить в другой компании).
  await admin
    .from("employees")
    .update({ user_id: null })
    .in("organization_id", session.depots.map((d) => d.id))
    .eq("user_id", userId);
  const [{ data: others, error: othersErr }, { data: platform, error: platformErr }] = await Promise.all([
    admin.from("organization_members").select("id").eq("user_id", userId).limit(1),
    admin.from("platform_admins").select("user_id").eq("user_id", userId).maybeSingle(),
  ]);
  // Fail-closed (L, 27.09): упавшая проверка — не «других фирм нет». Раньше
  // ошибка читалась как пустой ответ, и аккаунт человека, работающего ещё в
  // одной фирме или на платформе, сносился целиком. Членство здесь уже снято,
  // поэтому это полусделанное удаление — называем его прямо.
  if (othersErr || platformErr) {
    console.error("[team/deleteMember] others check failed:", (othersErr ?? platformErr)?.message);
    await auditAccess(session, "account_removed_from_company", userId, { authDeleted: false });
    revalidatePath("/settings/team");
    return { ok: false, error: "errAccountDeleteHalfDone" };
  }
  // Auth-аккаунт сносим только за «нашим» человеком: платформенный или
  // состоящий в другой компании остаётся (128).
  let deleteAuth = (!others || others.length === 0) && !platform;
  // Что держит учётную запись (200): журналы, где автор — часть доказательства
  // (пробег, передачи карт, ремонты, жалобы, склад), стоят на `restrict`, и
  // удаление в Auth откатилось бы — экран говорил «удалить не удалось, пиши в
  // поддержку», хотя делать нечего. Спрашиваем ДО удаления: такую запись
  // оставляем (в фирму она уже не войдёт) и говорим это прямо (стыки 28.09, п. 4).
  let keptFor: string[] = [];
  if (deleteAuth) {
    const { data: blockers, error: blockErr } = await admin.rpc("account_delete_blockers", { p_user: userId });
    if (blockErr) console.error("[team/deleteMember] blockers check failed:", blockErr.message);
    keptFor = ((blockers ?? []) as string[]).filter(Boolean);
    if (keptFor.length) deleteAuth = false;
  }
  await auditAccess(session, deleteAuth ? "account_deleted" : "account_removed_from_company", userId, {
    authDeleted: deleteAuth,
    ...(keptFor.length ? { keptFor } : {}),
  });
  if (keptFor.length) {
    revalidatePath("/settings/team");
    return { ok: false, error: "errAccountKeptForRecords" };
  }
  if (deleteAuth) {
    // Без проверки ответа отказ GoTrue (например, триггер в БД) терялся: экран
    // говорил «удалено», а аккаунт оставался и мог войти. Членство к этому
    // моменту уже снято — строки в списке больше нет, повторить нечего, поэтому
    // отказ называем полусделанным своим кодом, а не общим «Ошибка» (26.09:
    // так падало удаление автора отметки «своих повреждений нет», см. 185).
    const { error: dErr } = await admin.auth.admin.deleteUser(userId);
    if (dErr) {
      console.error("[team/deleteMember] auth delete failed:", dErr.message);
      revalidatePath("/settings/team");
      return { ok: false, error: "errAccountDeleteHalfDone" };
    }
  }
  revalidatePath("/settings/team");
  return { ok: true };
}

// Деактивировать/вернуть аккаунт (владельца — нельзя).
export async function setMemberActive(memberId: string, active: boolean) {
  const session = await requireAdmin();
  const supabase = await createClient();

  const { data: target } = await supabase
    .from("organization_members")
    .select("user_id, is_owner, module_access")
    .eq("id", memberId)
    .in("organization_id", session.depots.map((d) => d.id))
    .maybeSingle();
  if (!target) throw new ActionError("notFound");
  if (target.is_owner) throw new ActionError("errOwnerProtected");
  // Отключение действует на весь аккаунт — цель только в моих локациях (149).
  const refusal = await targetRefusal(session, {
    user_id: target.user_id as string,
    is_owner: Boolean(target.is_owner),
    module_access: target.module_access as ModuleAccess | null,
  }, true);
  if (refusal) throw new ActionError(refusal);

  // Аккаунт отключается во всей компании, не в одном депо (127).
  const { error } = await supabase.rpc("company_set_member_active", {
    p_company: session.company!.id,
    p_user: target.user_id as string,
    p_active: active,
  });
  if (error) throw new ActionError(explainDbError(error));
  await auditAccess(session, active ? "account_reactivated" : "account_disabled", target.user_id as string);
  revalidatePath("/settings/team");
}
