// Сторожа чата фирмы (202). Держат решения, которые не видны ни типам, ни
// сборке: права только на чтение, журнал без содержимого, роль — из членства
// при чтении, поддержка KEPwise — только в сессии и без «в сети», оболочка —
// без новых ожиданий, биллинг-гейт — только на запись и правку.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const DIR = "supabase/migrations";
const m202 = readFileSync(join(DIR, readdirSync(DIR).find((f) => f.includes("_202_"))!), "utf8");
const layout = readFileSync("src/app/(app)/layout.tsx", "utf8");
const launcher = readFileSync("src/components/chat/chat-launcher.tsx", "utf8");
const page = readFileSync("src/app/(app)/chat/page.tsx", "utf8");
const actions = readFileSync("src/lib/actions/chat.ts", "utf8");
const TABLES = [
  "company_chat_messages",
  "company_chat_attachments",
  "company_chat_message_events",
  "company_chat_reads",
  "company_chat_reactions",
];

/** Тело SQL-функции по имени. */
function fn(name: string): string {
  const start = m202.indexOf(`create or replace function public.${name}(`);
  expect(start, `функции ${name} нет в 202`).toBeGreaterThan(-1);
  return m202.slice(start, m202.indexOf("$$;", m202.indexOf("$$", start) + 2));
}

describe("чат: запись только функциями", () => {
  it.each(TABLES)("%s: у клиентов только select, политик записи нет", (table) => {
    expect(m202).toContain(`revoke all on public.${table} from anon, authenticated;`);
    expect(m202).toContain(`grant select on public.${table} to authenticated;`);
    expect(m202).not.toMatch(new RegExp(`grant (insert|update|delete)[^;]*on public\\.${table}`));
    expect(m202).not.toMatch(new RegExp(`on public\\.${table}\\s+for (insert|update|delete|all)`));
  });

  it("журнал действий не хранит содержимого (решение владельца 28.09)", () => {
    const table = m202.slice(m202.indexOf("create table public.company_chat_message_events"));
    const cols = table.slice(0, table.indexOf(");"));
    expect(cols).not.toMatch(/body|attachments|file_name|storage_path/);
    expect(m202).not.toMatch(/company_chat_message_versions/);
  });

  it("окна: правка 1 час, удаление 3 часа (и админу тоже)", () => {
    expect(fn("chat_edit_message")).toContain("interval '1 hour'");
    expect(fn("chat_delete_message")).toContain("interval '3 hours'");
    expect(fn("chat_erase_user")).not.toMatch(/interval/);
  });
});

describe("чат: роли и поддержка KEPwise", () => {
  it("роль — из членства при чтении, в сообщении не хранится", () => {
    const messages = m202.slice(m202.indexOf("create table public.company_chat_messages"));
    expect(messages.slice(0, messages.indexOf(");"))).not.toMatch(/role|is_admin|is_owner|is_support/);
    expect(fn("chat_directory")).toMatch(/bool_or\(m\.is_owner\)[\s\S]*bool_or\(\(m\.module_access ->> 'admin'\) = 'edit'\)/);
    // Поддержка — вычисляется при чтении: хост, который в этой компании не член.
    expect(fn("chat_author_names")).toMatch(/platform_admins[\s\S]*and not exists/);
  });

  it("хост проходит только через активную сессию поддержки", () => {
    const support = fn("chat_support_company_ids");
    expect(support).toContain("public.is_platform_admin()");
    expect(support).toContain("s.ended_at is null and s.expires_at > now()");
    // Членство — прямое: `member_org_ids()` отдаёт платформе все организации.
    expect(fn("chat_company_ids")).not.toContain("member_org_ids()");
  });

  it("«в сети» — только участники; ✓✓ ставят только участники", () => {
    const presence = m202.slice(m202.indexOf('"chat participants track presence"'));
    expect(presence.slice(0, 600)).toMatch(/extension = 'presence'[\s\S]*chat_company_ids\(\)/);
    expect(presence.slice(0, 600)).not.toContain("chat_reader_company_ids");
    expect(fn("chat_read_horizon")).toMatch(/organization_members mm[\s\S]*mm\.is_active/);
    // Приложение не отмечает поддержку «в сети».
    expect(layout).toMatch(/presence=\{Boolean\(session\.membership\)\}/);
    expect(launcher).toMatch(/presence \? \{ presenceKey: userId \} : \{\}/);
  });

  it("каждый заход поддержки в чат пишется в журнал доступа", () => {
    expect(page).toMatch(/if \(isSupport\) \{[\s\S]{0,200}from\("platform_access_log"\)\.insert\([\s\S]{0,160}action: "chat_read"/);
  });
});

describe("чат: оболочка и биллинг", () => {
  it("в оболочке нет запросов чата — только пропсы из сессии", () => {
    expect(layout).toContain("<ChatLauncher");
    expect(layout).not.toMatch(/chat_unread_counts|company_chat_|chat_directory/);
  });

  it("писать и править — с canWrite; удалять и стирать — без биллинг-гейта", () => {
    const body = (name: string) => actions.slice(actions.indexOf(`export async function ${name}(`), actions.indexOf("\n}\n", actions.indexOf(`export async function ${name}(`)));
    expect(body("sendChatMessage")).toContain("canWrite(session)");
    expect(body("editChatMessage")).toContain("canWrite(session)");
    expect(body("deleteChatMessage")).not.toContain("canWrite");
    expect(body("eraseChatUser")).not.toContain("canWrite");
  });

  it("точка рассылки push (этап 2) — через after(), ответ её не ждёт", () => {
    expect(actions).toMatch(/after\(\(\) =>\s+notifyChatMessage\(/);
  });
});

describe("чат: эмодзи и реакции", () => {
  it("текст сообщения не нормализуется и не чистится от эмодзи", () => {
    expect(actions).not.toMatch(/\.normalize\(/);
    expect(fn("chat_post_message")).not.toMatch(/normalize|regexp_replace\(v_body/);
    // Видимая длина — графемами в действии; база держит запас в кодовых точках.
    expect(actions).toMatch(/graphemeCount\(input\.body\) > CHAT_MAX_BODY/);
    expect(m202).toContain("char_length(body) between 1 and 8000");
  });
  it("реакции — только функцией, одна эмодзи от человека, снимаются повтором", () => {
    const toggle = fn("chat_toggle_reaction");
    expect(toggle).toContain("chat_reader_company_ids()");
    expect(toggle).toMatch(/delete from public\.company_chat_reactions[\s\S]*return false/);
    expect(actions).toMatch(/isReactionEmoji\(emoji\)/);
  });
  it("текст сообщений и реакций — шрифтом с эмодзи устройства", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    expect(css).toMatch(/\.chat-text \{\s+font-family:[^;]*"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", emoji;/);
  });
});

describe("чат: замечания migration-guard 28.09", () => {
  it("журнал переживает удаление сообщения и защищён стражем", () => {
    expect(m202).toMatch(/foreign key \(message_id, organization_id\)\s+references public\.company_chat_messages \(id, organization_id\) on delete set null \(message_id\)/);
    expect(m202).toMatch(/before update or delete on public\.company_chat_message_events\s+for each row execute function public\.chat_events_append_only\(\)/);
    expect(fn("chat_events_append_only")).toContain("pg_trigger_depth() > 1");
    expect(fn("chat_purge_events")).toContain("interval '24 months'");
  });
  it("дети ссылаются на сообщение своей же компании (составной ключ)", () => {
    expect(m202).toContain("unique (id, organization_id)");
    expect(m202.match(/references public\.company_chat_messages \(id, organization_id\)/g)?.length).toBe(3);
  });
  it("отправка: замок от гонки, повтор client_id без 23505, строгие поля вложения", () => {
    const post = fn("chat_post_message");
    expect(post).toContain("pg_advisory_xact_lock(hashtext(");
    expect(post).toMatch(/exception when unique_violation then/);
    expect(post).toContain("v_kind is null or");
    expect(post).toContain("!~ '^[0-9]{1,5}$'");
  });
  it("лимиты: правки 30 за 10 минут; «прочитано» рассылается только при сдвиге горизонта", () => {
    expect(fn("chat_edit_message")).toContain("interval '10 minutes') >= 30");
    expect(fn("chat_mark_read")).toMatch(/v_member and \(v_prev is null or v_at > v_prev\)/);
  });
  it("бакет: читать можно только вложение неудалённого сообщения (без ветки «своя папка»)", () => {
    const pol = m202.slice(m202.indexOf('create policy "chat participants read files"'));
    expect(pol.slice(0, pol.indexOf(");"))).not.toContain("verified_uid");
  });
  it("сбой рассылки в канал — предупреждение в логе, а не тишина", () => {
    expect(m202).not.toMatch(/exception when others then\s+null;/);
  });
});

// Проверка стыков 28.09: три расхождения, которые не видны ни типам, ни тестам потока.
describe("чат: стыки с командой, ст. 17 и журналом доступа", () => {
  it("удаление аккаунта: страж журнала пропускает каскад actor_id → null (иначе deleteMember падает на полпути)", () => {
    expect(fn("chat_events_append_only")).toMatch(
      /pg_trigger_depth\(\) > 1 and old\.actor_id is not null and new\.actor_id is null\s+and new\.message_id is not distinct from old\.message_id/,
    );
  });
  it("бывшие участники с сообщениями — в справочнике у админа, чтобы стереть их переписку", () => {
    const dir = fn("chat_directory");
    expect(dir).toContain("'former', case when exists (select 1 from public.chat_admin_company_ids()");
    expect(readFileSync("src/components/chat/chat-screen.tsx", "utf8")).toContain("directory.former!.map");
  });
  it("заход поддержки в чат пишется на локацию сеанса — её журнал читают «Настройки»", () => {
    expect(page).toContain("organization_id: session.organization.id,\n      action: \"chat_read\"");
    expect(page).not.toContain('reason: "chat"');
  });
});

// QA 28.09: три тихих отказа ленты и «прочитано».
describe("чат: переподключение, простой, программная прокрутка", () => {
  const screen = readFileSync("src/components/chat/chat-screen.tsx", "utf8");
  const push = readFileSync("src/components/chat/chat-push.tsx", "utf8");
  const live = readFileSync("src/lib/chat/live-client.ts", "utf8");
  const tracker = readFileSync("src/components/layout/activity-tracker.tsx", "utf8");
  const idle = readFileSync("src/lib/activity/idle.ts", "utf8");
  const input = readFileSync("src/lib/activity/user-input.ts", "utf8");

  it("resync дочитывает строго после последнего известного, а не сливает «последние 50»", () => {
    const resync = screen.slice(screen.indexOf("const resync = useCallback"), screen.indexOf("const horizonTimer"));
    expect(resync).toContain("fetchSince(supabase, companyId, last)");
    expect(resync).toContain("catchUpPlan(since)");
    // Пропущено больше лимита — лента заменяется, и «ещё раньше» включено.
    expect(resync).toMatch(/setMessages\(latest\);\s+setHasMore\(true\);/);
    // Прежняя дыра: конец ленты вливался в старую ленту без проверки разрыва.
    expect(resync).not.toMatch(/fetchLatest\(supabase, companyId\);\s+if \(!latest\) return;\s+setMessages\(\(cur\) => mergeMessages/);
  });

  it("«читает сейчас» — только пока человек не простаивает; в простое — одно «не читаю»", () => {
    const pulse = push.slice(push.indexOf("export function useChatViewingPulse"), push.indexOf("/** Push другой фирмы"));
    expect(pulse).toContain("if (userIsActive())");
    expect(pulse).toMatch(/else if \(on\) \{\s+on = false;\s+send\(false\);/);
    expect(pulse).toContain("onUserResume(");
    expect(pulse).not.toMatch(/setInterval\(\(\) => send\(true\)/);
  });

  it("«прочитано» не ставится в простое и перезапускается, когда человек вернулся", () => {
    const mark = screen.slice(screen.indexOf("const [resumed, setResumed]"), screen.indexOf("const refreshHorizon"));
    expect(mark).toContain("if (!userIsActive()) return;");
    expect(mark).toContain("onUserResume(() => setResumed");
    expect(mark).toMatch(/\[messages, atBottom, companyId, userId, resumed\]/);
  });

  it("«scroll» — не ввод: чат сам прокручивает ленту, и простой становился «в сети»", () => {
    const events = idle.slice(idle.indexOf("export const USER_INPUT_EVENTS"));
    expect(events.slice(0, events.indexOf(";"))).not.toContain('"scroll"');
    for (const src of [live, tracker, input]) {
      expect(src).not.toMatch(/\[[^\]]*"(pointerdown|keydown|wheel|touchstart)"[^\]]*\]/);
      expect(src).not.toMatch(/addEventListener\(\s*"scroll"/);
    }
    expect(tracker).toContain("for (const ev of USER_INPUT_EVENTS)");
    expect(input).toContain("for (const ev of USER_INPUT_EVENTS)");
    // «В сети» чата — через общий учёт ввода, без своей копии слушателей.
    expect(live).toContain('from "@/lib/activity/user-input"');
    expect(live).not.toContain("lastInputAt");
  });
});

// 274: жалоба на сообщение и личный мьют (App Review 1.2). Журнал жалоб —
// append-only с теми же исключениями, что и журнал действий 202.
describe("чат: жалобы и мьют (274)", () => {
  const m274 = readFileSync(join(DIR, "20261020150000_274_chat_reports_mutes.sql"), "utf8");

  it("жалобы: триггер пропускает каскады FK и стирание ст. 17", () => {
    expect(m274).toMatch(/pg_trigger_depth\(\) > 1/);
    expect(m274).toMatch(/kepwise\.chat_erase/);
    expect(m274).toMatch(/kepwise\.chat_events_purge/);
  });
  it("непрочитанное считает тело chat_unread_counts_for, не обёртка", () => {
    expect(m274).toContain("create or replace function public.chat_unread_counts_for");
    expect(m274).not.toContain("create or replace function public.chat_unread_counts()");
    expect(m274).toMatch(/company_chat_mutes[\s\S]*company_chat_reports/);
  });
  it("удаление платформой — только служебным ключом и без окна", () => {
    const f = m274.slice(m274.indexOf("function public.chat_platform_delete_message"));
    expect(f).toMatch(/grant execute on function public\.chat_platform_delete_message\(uuid\) to service_role/);
    expect(f).not.toMatch(/interval/);
    expect(m274).toContain("'platform'");
    expect(m274).toContain("'delete_platform'");
  });
  it("политики без auth.uid()", () => {
    expect(m274).not.toMatch(/auth\.uid\(\)/);
    expect(m274).toMatch(
      /grant select \(id, organization_id, message_id, reporter_id, reason, comment,\s+attachment_count, author_name, hidden, handled_at, created_at\)\s+on public\.company_chat_reports to authenticated/,
    );
    expect(m274).toMatch(/grant update \(hidden\) on public\.company_chat_reports to authenticated/);
  });
  it("снимок жалобы — из базы, клиент вставляет только пять колонок", () => {
    expect(m274).toMatch(/create trigger company_chat_reports_fill_snapshot[\s\S]*before insert/);
    expect(m274).toMatch(
      /grant insert \(organization_id, message_id, reporter_id, reason, comment\) on public\.company_chat_reports to authenticated/,
    );
    expect(m274).not.toMatch(/grant select, insert[^;]*company_chat_reports/);
  });
  it("«разобрано» — только функцией служебного ключа; стирание не уничтожает улику до разбора", () => {
    // Имена параметров обязательны: PostgREST (supabase.rpc) передаёт аргументы по имени.
    expect(m274).toMatch(
      /create or replace function public\.chat_report_set_handled\(p_id uuid, p_admin uuid, p_handled boolean\)/,
    );
    expect(m274).toMatch(/grant execute on function public\.chat_report_set_handled\(uuid, uuid, boolean\) to service_role/);
    const erase = m274.slice(m274.indexOf("function public.chat_erase_user"), m274.indexOf("function public.chat_purge_reports"));
    expect(erase).toContain("handled_at is not null");
    expect(m274).not.toMatch(/grant select[^;(]*on public\.company_chat_reports/);
  });
  it("снимок жалобы клиенту не выдаётся — только выдержка функцией, и без неё у стёртого автора", () => {
    expect(m274).toMatch(/create or replace function public\.chat_my_hidden_reports\(p_company uuid\)/);
    const grant = m274.slice(m274.indexOf("grant select ("), m274.indexOf(";", m274.indexOf("grant select (")));
    expect(grant).toContain("on public.company_chat_reports to authenticated");
    expect(grant).not.toContain("body_snapshot");
    const fn = m274.slice(m274.indexOf("function public.chat_my_hidden_reports"), m274.indexOf("function public.chat_report_set_handled"));
    expect(fn).toContain("when r.author_id is null then null");
    expect(fn).toContain("public.verified_uid()");
  });
  it("жалобы и «скрытые мной» — только участнику компании; ветки платформы в политике нет", () => {
    expect(m274).toMatch(/chat_my_hidden_reports[\s\S]*p_company in \(select public\.chat_company_ids\(\)\)/);
    expect(m274).not.toMatch(/is_platform_admin\(\)[\s\S]*on public\.company_chat_reports/);
    const read = m274.slice(m274.indexOf('create policy "chat reporters read own reports"'));
    expect(read.slice(0, read.indexOf(";"))).toContain("organization_id in (select public.chat_company_ids())");
    expect(m274).toMatch(/char_length\(muted_name\) <= 200/);
  });
  it("служебный ключ (сид, платформа) вставляет жалобу: обход проверок только для service_role", () => {
    const trg = m274.slice(m274.indexOf("function public.chat_reports_fill_snapshot"), m274.indexOf("create trigger company_chat_reports_fill_snapshot"));
    expect(trg.match(/coalesce\(auth\.role\(\), ''\) <> 'service_role'/g)?.length).toBe(2);
    expect(trg).toContain("m.deleted_at is null");
  });
});

describe("жалоба в чате (274): журнал доступа провайдера", () => {
  const log = readFileSync("src/components/settings/provider-access-log.tsx", "utf8");
  it("админ фирмы видит удаление сообщения платформой, но не факт разбора жалобы", () => {
    expect(log).toContain('"chat_report_delete"');
    expect(log).toContain('chat_report_delete: "accessChatReportDelete"');
    expect(log).not.toContain('"chat_report_handled"');
  });
});
