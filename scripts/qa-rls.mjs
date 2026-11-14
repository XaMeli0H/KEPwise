#!/usr/bin/env node
// scripts/qa-rls.mjs — изоляция арендаторов, проверенная исполнением.
//
// До этого оба слоя защиты — гард в действии и политика в базе — проверялись
// чтением кода. Чтение не ловит того, что видно только запросом: витрина без
// `security_invoker` не применяет RLS нижних таблиц, хелпер прав пропускает
// платформенного админа, право выдано, а политики нет.
//
// Проверка идёт по КАЖДОЙ таблице из карты (qa/map.json), а не по списку
// руками: новая таблица попадает под проверку в тот же день, когда появилась.
//
// Два утверждения:
//   1. Обычный сотрудник не видит ни одной строки чужой организации.
//   2. Роль anon не видит ничего вообще.
//
// Запуск: npm run qa:rls (нужен поднятый локальный стек supabase).

import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const CONTAINER = process.env.KEPWISE_DB_CONTAINER ?? "supabase_db_kepwise";
const map = JSON.parse(readFileSync("qa/map.json", "utf8"));

const psql = (sql) =>
  execFileSync("docker", ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-t", "-A", "-F", "|", "-c", sql], {
    encoding: "utf8",
  }).trim();

const rows = (sql) => psql(sql).split("\n").filter(Boolean).map((l) => l.split("|"));

// Кого проверяем: обычный сотрудник компании, не владелец и не платформенный.
const [member] = rows(`
  select m.user_id, m.organization_id
  from public.organization_members m
  left join public.platform_admins p on p.user_id = m.user_id
  where m.is_active and not m.is_owner and p.user_id is null
  limit 1
`);
if (!member) {
  console.error("Нет обычного сотрудника в базе — сначала npm run seed");
  process.exit(1);
}
const [userId, ownOrg] = member;

// Таблицы с привязкой к арендатору: только их и имеет смысл проверять.
// Привязка бывает двух видов. `organization_id` — локация или компания;
// `company_id` без `organization_id` — данные, общие для всей компании
// (регламент обслуживания, 143). До 14.09 сторож искал только первую, и обе
// таблицы регламента выпадали из проверки молча (qa/lessons.md, 14.09).
const tenantColumns = new Map();
for (const [table, column] of rows(`
  select table_name, column_name from information_schema.columns
  where table_schema = 'public' and column_name in ('organization_id', 'company_id')
  order by table_name, column_name desc
`)) {
  // organization_id сортируется раньше company_id и выигрывает, если есть обе.
  if (!tenantColumns.has(table)) tenantColumns.set(table, column);
}

const known = new Set(map.tables.map((t) => t.name));
const ownCompany = psql(`select coalesce(parent_id, id) from public.organizations where id = '${ownOrg}'`);

const problems = [];

// Таблицы БЕЗ клиентского доступа: RLS включён, политик нет, права у anon и
// authenticated отозваны — читает и пишет только сервер служебным ключом после
// гарда процесса. Запрос под сотрудником к ним даёт `permission denied`, а не
// ноль строк, поэтому пробы ниже (чужие строки, anon, 2FA) к ним неприменимы.
// Вместо них проверяем их собственный инвариант — он строже любой пробы: нет ни
// политики, ни права. Попасть сюда таблица может только записью с причиной; если
// ей когда-нибудь выдадут право или политику — сторож упадёт и вернёт её в пробы.
const SERVER_ONLY_TABLES = new Map([
  // 266: след источника пробега (трекер или рука) — доказательство, клиенту не нужен.
  ["odometer_reading_traces", "266 — след пробега, только служебный ключ"],
]);
for (const table of SERVER_ONLY_TABLES.keys()) {
  if (!tenantColumns.has(table)) {
    problems.push(`${table}: в реестре «без клиентского доступа», но такой таблицы с organization_id нет — убери из реестра`);
    continue;
  }
  const [[rls, policies, grants]] = rows(`
    select (select relrowsecurity from pg_class where oid = 'public.${table}'::regclass),
           (select count(*) from pg_policies where schemaname = 'public' and tablename = '${table}'),
           (select count(*) from information_schema.role_table_grants
             where table_schema = 'public' and table_name = '${table}' and grantee in ('anon', 'authenticated'))
  `);
  if (rls !== "t") problems.push(`${table}: таблица «без клиентского доступа» — а RLS выключен`);
  if (Number(policies) > 0) problems.push(`${table}: таблица «без клиентского доступа» — а у неё ${policies} политик`);
  if (Number(grants) > 0) problems.push(`${table}: таблица «без клиентского доступа» — а у anon/authenticated ${grants} прав`);
}

const checked = [...tenantColumns.keys()].filter((t) => known.has(t) && !SERVER_ONLY_TABLES.has(t));

/** Таблицы, чей organization_id — всегда головная организация (компания). */
const COMPANY_HEAD_TABLES = new Set([
  "company_chat_messages",
  "company_chat_attachments",
  "company_chat_message_events",
  "company_chat_reads",
  "company_chat_reactions",
]);

// 1. Ни одной чужой строки.
for (const table of checked) {
  const asUser = `begin;
    set local role authenticated;
    set local request.jwt.claims to '{"sub":"${userId}","role":"authenticated"}';
    select count(*) from public.${table};
    rollback;`;
  let visible;
  try {
    visible = Number(psql(asUser).split("\n").filter(Boolean).pop());
  } catch (e) {
    problems.push(`${table}: запрос под сотрудником упал — ${String(e).split("\n")[0]}`);
    continue;
  }
  const column = tenantColumns.get(table);
  // Чат фирмы (202) лежит на ГОЛОВНОЙ организации: сотрудник локации видит его
  // по членству в компании, и «свои» строки для него — строки компании.
  const ownId = column === "company_id" || COMPANY_HEAD_TABLES.has(table) ? ownCompany : ownOrg;
  const own = Number(psql(`select count(*) from public.${table} where ${column} = '${ownId}'`));
  if (visible > own) {
    problems.push(`${table}: сотруднику видно ${visible} строк, своих у него ${own} — утечка между организациями`);
  }
}

// 2. anon не видит ничего.
for (const table of checked) {
  const asAnon = `begin; set local role anon; select count(*) from public.${table}; rollback;`;
  let visible = 0;
  try {
    visible = Number(psql(asAnon).split("\n").filter(Boolean).pop());
  } catch {
    continue; // нет права select — это ещё строже, чем ноль строк
  }
  if (visible > 0) problems.push(`${table}: анонимному видно ${visible} строк`);
}

// 3. Второй фактор держит и база (197, SEC2). Тот же сотрудник в трёх
// состояниях, каждое — в своей транзакции с откатом (фактор ставим и снимаем
// прямо в auth.mfa_factors, в базе ничего не остаётся):
//   а) фактора нет, сессия aal1 — видит своё (контроль: иначе проверка пустая);
//   б) фактор подтверждён, сессия aal1 (пароль без кода) — ноль строк везде,
//      включая Storage и ответ корневого хелпера;
//   в) фактор подтверждён, сессия aal2 — видит ровно то же, что в (а).
const probe = [...checked.map((t) => `select '${t}' as t, count(*) as n from public.${t}`),
  "select 'storage.objects', count(*) from storage.objects",
  "select 'member_org_ids()', count(*) from public.member_org_ids()"].join("\nunion all\n");
const asSession = (factor, aal) => {
  const out = psql(`begin;
    delete from auth.mfa_factors where user_id = '${userId}';
    ${factor ? `insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
      values (gen_random_uuid(), '${userId}', 'qa-rls', 'totp', 'verified', now(), now(), 'QA');` : ""}
    set local role authenticated;
    set local request.jwt.claims to '{"sub":"${userId}","role":"authenticated","aal":"${aal}"}';
    ${probe};
    rollback;`);
  return new Map(out.split("\n").filter((l) => l.includes("|")).map((l) => { const [t, n] = l.split("|"); return [t, Number(n)]; }));
};
const noFactor = asSession(false, "aal1");
const pending = asSession(true, "aal1");
const verified = asSession(true, "aal2");
const seen = [...noFactor.values()].reduce((a, b) => a + b, 0);
if (seen === 0) problems.push("2FA: сотрудник без фактора не видит ни строки — проверке не на чем стоять (сид?)");
// Намеренные исключения 197: до ввода кода человек видит только СВОИ строки этих
// таблиц (присутствие «я онлайн» пишется и на экране кода). Чужих строк быть не может —
// это проверяем отдельно: на aal1 видно не больше, чем его собственных.
const OWN_ONLY_AT_AAL1 = new Map([["presence", "user_id"]]);
const ownCount = (t, col) => Number(psql(`select count(*) from public.${t} where ${col} = '${userId}';`).trim() || 0);
for (const [t, n] of pending) {
  if (OWN_ONLY_AT_AAL1.has(t)) {
    const own = ownCount(t, OWN_ONLY_AT_AAL1.get(t));
    if (n > own) problems.push(`2FA: ${t} — на aal1 при включённом факторе видно ${n} строк, своих только ${own}`);
    continue;
  }
  if (n > 0) problems.push(`2FA: ${t} — на aal1 при включённом факторе видно ${n} строк (ждали 0)`);
}
for (const [t, n] of noFactor) {
  if (verified.get(t) !== n) problems.push(`2FA: ${t} — на aal2 видно ${verified.get(t)}, без фактора ${n}; должно совпасть`);
}
console.log(`2FA в базе: без фактора видно ${seen} строк; aal1 с фактором — ${[...pending.values()].reduce((a, b) => a + b, 0)}; aal2 — ${[...verified.values()].reduce((a, b) => a + b, 0)}`);

// 4. Приватный канал чата (202): свой топик `chat:<компания>` сотрудник слушает,
// чужой — нет; отметиться «в сети» (presence) — только в своём, а писать
// broadcast клиенту нельзя нигде. Проверяем политику realtime.messages тем же
// способом, что и сервис Realtime: realtime.topic() из настройки, запрос под ролью.
const foreignCompany = psql(`select id from public.organizations where parent_id is null and id <> '${ownCompany}' limit 1`);
if (foreignCompany && psql("select to_regclass('realtime.messages') is not null") === "t") {
  // Отказ политики здесь ожидаем — его текст в stderr не печатаем.
  const quiet = (sql) =>
    execFileSync("docker", ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-t", "-A", "-v", "ON_ERROR_STOP=1", "-c", sql], {
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    });
  const channel = (topicCompany, sql) =>
    quiet(`begin;
      set local role authenticated;
      set local request.jwt.claims to '{"sub":"${userId}","role":"authenticated"}';
      select set_config('realtime.topic', 'chat:${topicCompany}', true);
      ${sql};
      rollback;`).split("\n").filter(Boolean).pop();
  const seed = (c) => `insert into realtime.messages (topic, extension, event, payload, private) values ('chat:${c}', 'broadcast', 'msg', '{}', true)`;
  // Строки канала кладёт суперпользователь в той же транзакции — у сотрудника права insert нет.
  const listen = (c) =>
    Number(psql(`begin; ${seed(c)};
      set local role authenticated;
      set local request.jwt.claims to '{"sub":"${userId}","role":"authenticated"}';
      select set_config('realtime.topic', 'chat:${c}', true);
      select count(*) from realtime.messages where topic = realtime.topic();
      rollback;`).split("\n").filter((l) => /^\d+$/.test(l)).pop());
  // В своём канале уже бывают настоящие события — важно «хотя бы одно», в чужом — ноль.
  if (!(listen(ownCompany) >= 1)) problems.push("чат: сотрудник не слушает канал своей компании");
  if (listen(foreignCompany) !== 0) problems.push("чат: сотрудник слушает канал ЧУЖОЙ компании");
  const tryInsert = (c, ext) => {
    try {
      channel(c, `insert into realtime.messages (topic, extension, event, payload, private) values ('chat:${c}', '${ext}', 'x', '{}', true)`);
      return true;
    } catch {
      return false;
    }
  };
  if (!tryInsert(ownCompany, "presence")) problems.push("чат: сотрудник не может отметиться «в сети» в своей компании");
  if (tryInsert(foreignCompany, "presence")) problems.push("чат: сотрудник отмечается «в сети» в ЧУЖОЙ компании");
  if (tryInsert(ownCompany, "broadcast")) problems.push("чат: клиент может писать broadcast в канал — писать должна только база");
}

// 5. Поддержка KEPwise в чате (решение владельца 28.09): хост читает чат чужой
// фирмы ТОЛЬКО с активной сессией поддержки и не отмечается «в сети».
const [host] = rows(`select p.user_id from public.platform_admins p limit 1`);
const hostForeign = host
  ? psql(`select o.id from public.organizations o where o.parent_id is null and not exists (
      select 1 from public.organization_members m join public.organizations x on x.id = m.organization_id
       where m.user_id = '${host[0]}' and m.is_active and coalesce(x.parent_id, x.id) = o.id) limit 1`)
  : "";
if (host && hostForeign) {
  const hostSees = (withSession) =>
    Number(
      psql(`begin;
        -- Настоящие сессии хоста (зашёл в фирму руками) в этой транзакции гасим — проверка о правиле, не о состоянии стенда.
        update public.platform_support_sessions set ended_at = now() where admin_user_id = '${host[0]}' and ended_at is null;
        insert into public.company_chat_messages (organization_id, client_id, body) values ('${hostForeign}', gen_random_uuid(), 'qa');
        ${withSession ? `insert into public.platform_support_sessions (admin_user_id, organization_id, reason) values ('${host[0]}', '${hostForeign}', 'qa-rls');` : ""}
        set local role authenticated;
        set local request.jwt.claims to '{"sub":"${host[0]}","role":"authenticated"}';
        select count(*) from public.company_chat_messages where organization_id = '${hostForeign}';
        rollback;`).split("\n").filter((l) => /^\d+$/.test(l)).pop(),
    );
  if (hostSees(false) !== 0) problems.push("чат: хост без сессии поддержки читает чат чужой фирмы");
  if (!(hostSees(true) >= 1)) problems.push("чат: хост в сессии поддержки не видит чат фирмы");
  let hostTracks = false;
  try {
    execFileSync("docker", ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-t", "-A", "-v", "ON_ERROR_STOP=1", "-c", `begin;
      insert into public.platform_support_sessions (admin_user_id, organization_id, reason) values ('${host[0]}', '${hostForeign}', 'qa-rls');
      set local role authenticated;
      set local request.jwt.claims to '{"sub":"${host[0]}","role":"authenticated"}';
      select set_config('realtime.topic', 'chat:${hostForeign}', true);
      insert into realtime.messages (topic, extension, event, payload, private) values ('chat:${hostForeign}', 'presence', 'x', '{}', true);
      rollback;`], { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
    hostTracks = true;
  } catch {
    /* отказ политики — так и должно быть */
  }
  if (hostTracks) problems.push("чат: хост в сессии поддержки отмечается «в сети» — в «В сети» его быть не должно");
}

// 6. Push-подписки (203) — без organization_id (исключение в qa/decisions.md), поэтому
// проверка 1 их не видит. Сотрудник видит и удаляет только СВОИ устройства, записать
// напрямую не может (только push_subscribe), anon не видит ничего, до ввода кода 2FA —
// ноль строк даже своих.
{
  const [other] = rows(`select m.user_id from public.organization_members m
    where m.is_active and m.user_id <> '${userId}' limit 1`);
  const pushProbe = (claims, body) =>
    psql(`begin;
      insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values
        ('${userId}', 'https://push.qa/own-' || gen_random_uuid(), 'k', 'a')
        ${other ? `, ('${other[0]}', 'https://push.qa/other-' || gen_random_uuid(), 'k', 'a')` : ""};
      ${claims}
      ${body};
      rollback;`)
      .split("\n")
      .filter((l) => /^-?\d+$/.test(l))
      .pop();
  const asMe = `set local role authenticated;
      set local request.jwt.claims to '{"sub":"${userId}","role":"authenticated"}';`;
  const seenAll = Number(pushProbe(asMe, "select count(*) from public.push_subscriptions where endpoint like 'https://push.qa/%'"));
  if (seenAll !== 1) problems.push(`push_subscriptions: сотрудник видит ${seenAll} подписок стенда, ждали 1 (только свою)`);
  if (other) {
    const removed = Number(
      pushProbe(asMe, `with d as (delete from public.push_subscriptions where endpoint like 'https://push.qa/other-%' returning 1) select count(*) from d`),
    );
    if (removed !== 0) problems.push("push_subscriptions: сотрудник удалил чужую подписку");
  }
  let inserted = false;
  try {
    execFileSync("docker", ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-t", "-A", "-v", "ON_ERROR_STOP=1", "-c", `begin;
      ${asMe}
      insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values ('${userId}', 'https://push.qa/direct', 'k', 'a');
      rollback;`], { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
    inserted = true;
  } catch {
    /* нет права insert — так и должно быть */
  }
  if (inserted) problems.push("push_subscriptions: сотрудник пишет подписку напрямую, в обход push_subscribe");
  let anonSees = 0;
  try {
    anonSees = Number(pushProbe("set local role anon;", "select count(*) from public.push_subscriptions"));
  } catch {
    anonSees = 0; // нет права select — строже нуля
  }
  if (anonSees > 0) problems.push(`push_subscriptions: анонимному видно ${anonSees} строк`);
  const pendingSees = Number(
    pushProbe(
      `delete from auth.mfa_factors where user_id = '${userId}';
       insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
         values (gen_random_uuid(), '${userId}', 'qa-rls', 'totp', 'verified', now(), now(), 'QA');
       set local role authenticated;
       set local request.jwt.claims to '{"sub":"${userId}","role":"authenticated","aal":"aal1"}';`,
      "select count(*) from public.push_subscriptions",
    ),
  );
  if (pendingSees !== 0) problems.push(`push_subscriptions: на aal1 при включённом факторе видно ${pendingSees} строк (ждали 0)`);
  // push_subscribe пускает только адреса push-сервисов браузеров (SSRF).
  let foreignAccepted = false;
  try {
    execFileSync("docker", ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-t", "-A", "-v", "ON_ERROR_STOP=1", "-c", `begin;
      ${asMe}
      select public.push_subscribe('https://169.254.169.254/latest', 'k', 'a', 'qa');
      rollback;`], { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
    foreignAccepted = true;
  } catch {
    /* push_endpoint_invalid — так и должно быть */
  }
  if (foreignAccepted) problems.push("push_subscriptions: push_subscribe принял адрес не push-сервиса (SSRF)");
  // Доступ закрыт и других членств нет — подписки уходят сразу (триггер 203).
  const [lone] = rows(`select m.user_id from public.organization_members m where m.is_active
    group by m.user_id having count(*) = 1 limit 1`);
  if (lone) {
    const left = Number(
      psql(`begin;
        insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values ('${lone[0]}', 'https://push.qa/lone', 'k', 'a');
        update public.organization_members set is_active = false where user_id = '${lone[0]}';
        select count(*) from public.push_subscriptions where user_id = '${lone[0]}';
        rollback;`).split("\n").filter((l) => /^\d+$/.test(l)).pop(),
    );
    if (left !== 0) problems.push(`push_subscriptions: после закрытия доступа у человека осталось ${left} подписок (ждали 0)`);
  }
  console.log(`Push-подписки: своих видно ${seenAll}, чужие не видны и не удаляются, запись напрямую закрыта, чужие адреса не принимаются, закрытый доступ снимает подписки`);
}

// 7. Узкие определители (security definer) — реестр. RLS их не держит: функция сама
// решает, кому отдать строки, и проверка 1 их не видит. Новая функция-определитель
// узкого чтения — строка в DEFINER_READERS.
//
// Сцена самодостаточна: чужая фирма, её водитель и тур создаются в транзакции с
// откатом — от сида проверка не зависит и молча не пропускается. Спрашивает сотрудник
// С правом claims в своей организации: иначе ноль у чужой значил бы «нет права вообще».
// Утверждения:
//   • у anon и public нет execute, у authenticated есть, функция — definer;
//   • по чужой организации каждая функция отдаёт ноль строк;
//   • жалобу со ссылкой на водителя / тур чужой фирмы не записать (страж 258) — ни ему,
//     ни владельцу;
//   • даже посаженная в обход стража ссылка не отдаёт имени (complaint_people_names);
//   • контроль: водителей СВОЕЙ организации он видит.
// `$ORG` — организация, `$D` — дата внутри окна функций, `$IDS` / `$TOURS` — её
// сотрудник и номер тура.
const DEFINER_READERS = [
  // Жалобы (258): водители и туры для модуля claims.
  { fn: "complaint_people(uuid,date)", call: "public.complaint_people('$ORG', $D)" },
  { fn: "complaint_people_names(uuid,uuid[])", call: "public.complaint_people_names('$ORG', $IDS)" },
  { fn: "complaint_tours(uuid)", call: "public.complaint_tours('$ORG')" },
  { fn: "complaint_driver_evidence(uuid,date,text[])", call: "public.complaint_driver_evidence('$ORG', $D, $TOURS)" },
];
{
  const [claimsMember] = rows(`
    select m.user_id, m.organization_id from public.organization_members m
    left join public.platform_admins p on p.user_id = m.user_id
    where m.is_active and not m.is_owner and p.user_id is null
      and m.module_access ->> 'claims' in ('view', 'edit')
      and exists (select 1 from public.employees e where e.organization_id = m.organization_id and e.is_driver)
    limit 1`);
  for (const { fn } of DEFINER_READERS) {
    const sig = `public.${fn}`;
    const [anon, pub, auth, definer] = psql(`select has_function_privilege('anon', '${sig}', 'execute'),
        exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                 where p.oid = '${sig}'::regprocedure and a.grantee = 0 and a.privilege_type = 'EXECUTE'),
        has_function_privilege('authenticated', '${sig}', 'execute'),
        (select prosecdef from pg_proc where oid = '${sig}'::regprocedure)`).split("|");
    if (anon === "t") problems.push(`${fn}: у anon есть execute`);
    if (pub === "t") problems.push(`${fn}: execute выдан public`);
    if (auth !== "t") problems.push(`${fn}: у authenticated нет execute — экран получит отказ`);
    if (definer !== "t") problems.push(`${fn}: не security definer — реестр устарел`);
  }
  if (!claimsMember) {
    problems.push("определители: в сиде нет сотрудника с claims в организации с водителями — сцене не на чем стоять (npm run seed)");
  } else {
    const [probeUser, probeOrg] = claimsMember;
    const F = "0a58c0de-0000-4000-8000-000000000001"; // чужая фирма
    const FE = "0a58c0de-0000-4000-8000-000000000002"; // её водитель
    const FT = "0a58c0de-0000-4000-8000-000000000003"; // её тур
    const calls = DEFINER_READERS.map(
      ({ fn, call }) =>
        `select 'call:${fn}|' || count(*) from ${call
          .replaceAll("$ORG", F)
          .replaceAll("$D", "current_date - 1")
          .replaceAll("$IDS", `array['${FE}']::uuid[]`)
          .replaceAll("$TOURS", "array['QA-RLS-9999']")};`,
    ).join("\n");
    // Попытка записи — в подтранзакции DO; итог кладём в настройку транзакции.
    const tryInsert = (key, col, val) => `do $do$ begin
        begin
          insert into public.complaints (organization_id, occurred_on, kind, status, description, recorded_by, ${col})
          values ('${probeOrg}', current_date, 'other', 'open', 'qa-rls', '${probeUser}', '${val}');
          perform set_config('qa.${key}', 'accepted', true);
        exception when others then
          perform set_config('qa.${key}', 'rejected: ' || sqlerrm, true);
        end;
      end $do$;`;
    let out = "";
    try {
      out = psql(`begin;
        insert into public.organizations (id, name) values ('${F}', 'qa-rls Fremd');
        insert into public.employees (id, organization_id, full_name, job_role) values ('${FE}', '${F}', 'QA Fremd', 'driver');
        insert into public.tours (id, organization_id, tour_number, assigned_employee_id) values ('${FT}', '${F}', 'QA-RLS-9999', '${FE}');
        insert into public.audit_log (organization_id, entity_type, entity_id, action, payload)
          values ('${F}', 'tour', '${FT}', 'assigned', '{"employee_id":"${FE}"}');
        ${tryInsert("owner_driver", "driver_id", FE)}
        ${tryInsert("owner_tour", "tour_id", FT)}
        -- Ссылка «до стража»: в обход триггеров, чтобы проверить чтение отдельно от записи.
        set local session_replication_role = replica;
        insert into public.complaints (organization_id, occurred_on, kind, status, description, recorded_by, driver_id)
          values ('${probeOrg}', current_date, 'other', 'open', 'qa-rls planted', '${probeUser}', '${FE}');
        set local session_replication_role = origin;
        set local role authenticated;
        set local request.jwt.claims to '{"sub":"${probeUser}","role":"authenticated"}';
        ${tryInsert("user_driver", "driver_id", FE)}
        ${tryInsert("user_tour", "tour_id", FT)}
        select 'owner_driver|' || current_setting('qa.owner_driver');
        select 'owner_tour|' || current_setting('qa.owner_tour');
        select 'user_driver|' || current_setting('qa.user_driver');
        select 'user_tour|' || current_setting('qa.user_tour');
        ${calls}
        select 'planted_name|' || count(*) from public.complaint_people_names('${probeOrg}', array['${FE}']::uuid[]);
        select 'control|' || count(*) from public.complaint_people('${probeOrg}', current_date - 1);
        rollback;`);
    } catch (e) {
      problems.push(`определители: сцена чужой фирмы не собралась — ${String(e).split("\n")[0]}`);
    }
    const got = new Map(
      out.split("\n").filter((l) => l.includes("|")).map((l) => {
        const i = l.indexOf("|");
        return [l.slice(0, i), l.slice(i + 1)];
      }),
    );
    if (out) {
      // Отказ засчитывается только от стража 258 — иначе любая посторонняя ошибка
      // (NOT NULL, check) выдала бы себя за защиту.
      const expected = { owner_driver: "complaint_driver_foreign", owner_tour: "complaint_tour_foreign",
        user_driver: "complaint_driver_foreign", user_tour: "complaint_tour_foreign" };
      for (const [k, code] of Object.entries(expected)) {
        const v = got.get(k) ?? "нет ответа";
        if (v !== `rejected: ${code}`) problems.push(`жалобы: запись со ссылкой на чужую фирму (${k}) — ${v}, ждали отказ ${code}`);
      }
      for (const { fn } of DEFINER_READERS) {
        const n = Number(got.get(`call:${fn}`) ?? NaN);
        if (n !== 0) problems.push(`${fn}: по чужой организации отдано ${got.get(`call:${fn}`)} строк (ждали 0)`);
      }
      if (Number(got.get("planted_name") ?? NaN) !== 0) {
        problems.push("complaint_people_names: отдаёт имя сотрудника чужой фирмы по ссылке жалобы");
      }
      if (!(Number(got.get("control") ?? 0) > 0)) {
        problems.push("определители: сотрудник с claims не видит водителей СВОЕЙ организации — проверка пустая");
      }
    }
  }
  console.log(`Определители узкого чтения: ${DEFINER_READERS.length} — чужая фирма (сцена в откате) пуста, ссылки на неё не пишутся, anon без execute`);
}

// 8. Проверка безопасности 12.11.2026 (миграция 287, docs/OPEN.md 57, 59, 61–63, 66).
// Все находки были ВНУТРИ одной фирмы — проверки 1–7 их не видят: чужих строк никто
// не читал. Здесь тот же обычный сотрудник получает в сцене (транзакция с откатом)
// разные наборы модулей и пробует то, что до 287 проходило прямым запросом к API:
//   а) положить свой файл в бакет `reports` — нельзя никому из людей, даже с правом
//      записи в автопарк (снимок акта кладёт только сервер);
//   б) прочитать файл страховки, документ машины, фото обращения и подписи — только
//      с модулем той папки; без модулей не видно ничего;
//   в) поменять адрес сервера KEPgeo в строке связи — нельзя; выключатель — можно;
//   г) обнулить счётчик расхода ИИ — нельзя даже админу фирмы;
//   д) прочитать чужое обращение в поддержку — нельзя, своё — можно;
//   е) уведомление пишет право «Автопарк: запись», чужой текст переписать нельзя.
{
  const MARK = "qa287";
  const VEH = "00000000-0000-4000-8000-000000000287";
  const refused = (sql) => {
    try {
      execFileSync("docker", ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-t", "-A", "-v", "ON_ERROR_STOP=1", "-c", `begin;\n${sql}\nrollback;`], {
        encoding: "utf8",
        stdio: ["pipe", "pipe", "pipe"],
      });
      return false;
    } catch {
      return true;
    }
  };
  const count = (sql) => Number(psql(`begin;\n${sql}\nrollback;`).split("\n").filter((l) => /^-?\d+$/.test(l)).pop());
  const rights = (access) =>
    `update public.organization_members set module_access = '${JSON.stringify(access)}'::jsonb where user_id = '${userId}';`;
  const asMe = `set local role authenticated;
      set local request.jwt.claims to '{"sub":"${userId}","role":"authenticated"}';`;
  const [other] = rows(`select m.user_id from public.organization_members m where m.is_active and m.user_id <> '${userId}' limit 1`);

  // а) reports: вставка закрыта; контроль — тот же человек кладёт фото повреждения.
  const plant = (bucket, name) => `${rights({ fleet: "edit", inspection: "edit", incidents: "edit" })} ${asMe}
      insert into storage.objects (bucket_id, name) values ('${bucket}', '${ownOrg}/${name}');`;
  if (!refused(plant("reports", `${VEH}.orig.html`))) {
    problems.push("reports: человек с правом записи в автопарк кладёт свой файл в бакет снимков актов (подмена акта, 287)");
  }
  if (refused(plant("damage-photos", `${MARK}.jpg`))) {
    problems.push("сцена 287: контрольная загрузка фото не прошла — проверка reports ничего не доказывает");
  }

  // б) файлы и подписи: сколько из девяти файлов сцены видно с каждым набором прав.
  const files = `insert into storage.objects (bucket_id, name) values
      ('documents', '${ownOrg}/insurance/${MARK}/police.pdf'),
      ('documents', '${ownOrg}/${VEH}/${MARK}.pdf'),
      ('documents', '${ownOrg}/feedback/${MARK}.jpg'),
      ('signatures', '${ownOrg}/handover/${MARK}/driver.png'),
      ('signatures', '${ownOrg}/briefing/${MARK}/a.png'),
      ('signatures', '${ownOrg}/accidents/${MARK}/driver.png'),
      ('signatures', '${ownOrg}/cards/${MARK}/a.png'),
      ('signatures', '${ownOrg}/${VEH}/${MARK}.png'),
      ('signatures', '${ownOrg}/${MARK}-unknown/a.png');`;
  const visible = (access) =>
    count(`${files} ${rights(access)} ${asMe} select count(*) from storage.objects where name like '${ownOrg}/%${MARK}%';`);
  const expectVisible = [
    [{}, 0, "без модулей"],
    [{ insurance: "view" }, 1, "только «Страховки»"],
    [{ fleet: "view" }, 3, "только «Автопарк» (документ машины, подпись акта, подпись осмотра)"],
    [{ maintenance: "view" }, 1, "только «Мастерская» (документ машины)"],
    [{ inspection: "view" }, 1, "только «Осмотры» (подпись осмотра)"],
    [{ compliance: "view" }, 1, "только «Инструктажи»"],
    [{ incidents: "view" }, 1, "только «ДТП»"],
    [{ fuel: "view" }, 1, "только «Топливо»"],
  ];
  for (const [access, want, who] of expectVisible) {
    const got = visible(access);
    if (got !== want) problems.push(`файлы и подписи (287): ${who} — видно ${got} из файлов сцены, ждали ${want}`);
  }

  // в) связь с KEPgeo: адрес и провайдера меняет только платформа.
  const conn = `insert into public.telematics_connections (organization_id, provider, enabled, config)
      values ('${ownOrg}', 'kepgeo', true, '{"baseUrl":"https://geo-api.kepwise.de"}'::jsonb)
      on conflict (organization_id) do update set provider = 'kepgeo', config = excluded.config;`;
  const asTelematics = `${conn} ${rights({ telematics: "edit" })} ${asMe}`;
  if (!refused(`${asTelematics} update public.telematics_connections set config = '{"baseUrl":"https://attacker.invalid"}'::jsonb where organization_id = '${ownOrg}';`)) {
    problems.push("telematics_connections: клиент меняет адрес сервера KEPgeo — ключ фирмы уйдёт на чужой сервер (287)");
  }
  if (!refused(`${asTelematics} update public.telematics_connections set provider = 'none' where organization_id = '${ownOrg}';`)) {
    problems.push("telematics_connections: клиент меняет провайдера связи (287)");
  }
  if (!refused(`delete from public.telematics_connections where organization_id = '${ownOrg}'; ${rights({ telematics: "edit" })} ${asMe} insert into public.telematics_connections (organization_id, provider, config) values ('${ownOrg}', 'kepgeo', '{"baseUrl":"https://attacker.invalid"}'::jsonb);`)) {
    problems.push("telematics_connections: клиент сам заводит строку связи со своим адресом (287)");
  }
  const switched = count(`${asTelematics} with u as (update public.telematics_connections set enabled = false where organization_id = '${ownOrg}' returning 1) select count(*) from u;`);
  if (switched !== 1) problems.push(`telematics_connections: выключатель связи у права «Телематика» не сработал (строк: ${switched}) — 287 отрезала лишнее`);

  // г) счётчик расхода ИИ: людям только чтение.
  const usage = `insert into public.ai_usage (organization_id, period_month, conversation_count)
      values ('${ownOrg}', date_trunc('month', now())::date, 7)
      on conflict (organization_id, period_month) do update set conversation_count = 7;`;
  if (!refused(`${usage} ${rights({ admin: "edit" })} ${asMe} update public.ai_usage set conversation_count = 0 where organization_id = '${ownOrg}';`)) {
    problems.push("ai_usage: админ фирмы обнуляет счётчик расхода ИИ (287)");
  }
  const usageSeen = count(`${usage} ${rights({ admin: "edit" })} ${asMe} select count(*) from public.ai_usage where organization_id = '${ownOrg}';`);
  if (usageSeen < 1) problems.push("ai_usage: админ фирмы не видит расход своей фирмы — 287 отрезала лишнее");

  // д) обращения в поддержку: своё видно, чужое и служебное — нет.
  if (other) {
    const feedback = `insert into public.feedback_messages (organization_id, user_id, kind, message) values
        ('${ownOrg}', '${userId}', 'idea', '${MARK}-own'),
        ('${ownOrg}', '${other[0]}', 'problem', '${MARK}-other'),
        ('${ownOrg}', null, 'problem', '${MARK}-system');`;
    const fbSeen = count(`${feedback} ${rights({ admin: "edit" })} ${asMe} select count(*) from public.feedback_messages where message like '${MARK}-%';`);
    if (fbSeen !== 1) problems.push(`feedback_messages: человек видит ${fbSeen} обращений сцены, ждали 1 (только своё) — 287`);
  }

  // е) уведомления: пишет «Автопарк: запись», править можно только отметку «прочитано».
  const note = (access) => `${rights(access)} ${asMe}
      insert into public.notifications (organization_id, title) values ('${ownOrg}', '${MARK}');`;
  if (refused(note({ fleet: "edit" }))) problems.push("notifications: право «Автопарк: запись» не может создать уведомление — «предложена замена» снова молчит (287)");
  if (!refused(note({ fleet: "view" }))) problems.push("notifications: уведомление создаёт человек без права записи в автопарк (287)");
  const seeded = `insert into public.notifications (organization_id, title) values ('${ownOrg}', '${MARK}');`;
  if (!refused(`${seeded} ${rights({ fleet: "edit" })} ${asMe} update public.notifications set title = 'x' where title = '${MARK}';`)) {
    problems.push("notifications: участник переписывает текст уведомления (287)");
  }
  const read = count(`${seeded} ${rights({})} ${asMe} with u as (update public.notifications set is_read = true where title = '${MARK}' returning 1) select count(*) from u;`);
  if (read !== 1) problems.push(`notifications: отметка «прочитано» не ставится (строк: ${read}) — 287 отрезала лишнее`);

  console.log("Проверка 12.11 (287): снимки актов кладёт только сервер; файлы и подписи — по модулю; адрес KEPgeo, счётчик ИИ и чужие обращения закрыты; уведомление пишется");
}

const byCompany = checked.filter((t) => tenantColumns.get(t) === "company_id").length;
console.log(`Проверено таблиц с привязкой к арендатору: ${checked.length} (из них только к компании: ${byCompany})`);
if (problems.length) {
  console.error(`\n✗ Находок: ${problems.length}`);
  for (const p of problems) console.error("  " + p);
  process.exit(1);
}
console.log("✓ Чужих строк не видно ни сотруднику, ни анонимному");
