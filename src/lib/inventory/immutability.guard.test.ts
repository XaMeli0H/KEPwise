// Сторож «Инвентаря» (спек 2026-10-06-inventory-design.md, § 5 и § 7):
// неизменность закрытого держит база, а не экран.
//
// Протокол пересчёта (Zählliste) уходит Steuerberater и хранится 10 лет
// (§ 257 HGB): отметки, подписи и итог нельзя тихо переписать. Поэтому таблицы
// пересчёта и журнал вещей пишут только функции базы (у клиента — один SELECT),
// а стражи-триггеры держат переходы статусов и обнуление авторов при удалении
// аккаунта. Этот файл читает текст миграций 223/224/240/241/242 без поднятой базы: новая
// таблица без стража, лишний grant или новый переход статуса роняют тест.
// 240 — инвентарь один на фирму: строки на голове, места-локации, видимость по месту.
// 241 — права функций вещи по её месту, «Изменить, где место», файлы под головой.
// 242 — пересчёт фирмы: один открытый на фирму, считающий и руководитель.
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";

const MIGRATIONS = "supabase/migrations";
const files = readdirSync(MIGRATIONS)
  .filter((f) => f.endsWith(".sql") && /_(223|224|240|241|242)_/.test(f))
  .sort();

/** Текст миграций 223/224/240/241/242 без комментариев (функции — последняя редакция). */
const sql = files
  .map((f) => readFileSync(`${MIGRATIONS}/${f}`, "utf8").replace(/--[^\n]*/g, ""))
  .join("\n");

const ALL_TABLES = [
  "inventory_places",
  "inventory_items",
  "inventory_events",
  "inventory_counts",
  "inventory_count_lines",
  "inventory_count_entries",
  "inventory_count_signatures",
  "inventory_count_report_hashes",
];

/** Пишут только функции базы: у клиента нет ничего, кроме SELECT. */
const SELECT_ONLY = [
  "inventory_events",
  "inventory_count_entries",
  "inventory_count_lines",
  "inventory_count_signatures",
  "inventory_count_report_hashes",
  "inventory_counts",
];

/** Таблицы пересчёта: ссылки на пользователей — по образцу 200 § 7. */
const COUNT_TABLES = [
  "inventory_counts",
  "inventory_count_lines",
  "inventory_count_entries",
  "inventory_count_signatures",
  "inventory_count_report_hashes",
];

/** Колонки вещи, которые меняют только функции базы (или не меняет никто). */
const ITEM_STATE_COLUMNS = [
  "place_id",
  "status",
  "quantity",
  "disposed_on",
  "disposal_reason",
  "kind",
  "organization_id",
  "company_id",
  "number_source",
];

/** Тело `create table public.<t> ( … )` — до закрывающей скобки верхнего уровня. */
function tableBody(table: string): string {
  const re = new RegExp(`create table (?:if not exists )?public\\.${table}\\s*\\(`, "i");
  const m = re.exec(sql);
  if (!m) throw new Error(`нет create table ${table}`);
  let depth = 1;
  let i = m.index + m[0].length;
  const start = i;
  for (; i < sql.length && depth > 0; i++) {
    if (sql[i] === "(") depth++;
    else if (sql[i] === ")") depth--;
  }
  return sql.slice(start, i - 1);
}

/** Тело последней редакции функции: от `create or replace function` до `$$;`. */
function functionBody(name: string): string {
  const re = new RegExp(`create or replace function public\\.${name}\\s*\\(`, "gi");
  let last: RegExpExecArray | null = null;
  for (let m = re.exec(sql); m; m = re.exec(sql)) last = m;
  if (!last) throw new Error(`нет функции ${name}`);
  const rest = sql.slice(last.index);
  const end = /\n\$\$;/.exec(rest);
  return end ? rest.slice(0, end.index) : rest;
}

/** Все grant-выражения, где таблица названа объектом. */
function grantsOn(table: string): string[] {
  return [...sql.matchAll(/grant\s[^;]*?;/gi)]
    .map((m) => m[0].replace(/\s+/g, " "))
    .filter((g) => new RegExp(`\\bon (?:table )?public\\.${table}\\b`, "i").test(g));
}

/** Функции триггеров before update/delete на таблице (кроме общих стражей). */
function guardFunctions(table: string): string[] {
  const re = new RegExp(
    `create trigger \\w+\\s+before [^;]*?\\bon public\\.${table}\\b[^;]*?execute function public\\.(\\w+)\\(\\)`,
    "gi",
  );
  return [...sql.matchAll(re)]
    .map((m) => m[1])
    .filter((f) => f !== "guard_org_change" && f !== "set_updated_at");
}

describe("Инвентарь: миграции на месте", () => {
  it("есть миграция 223", () => {
    expect(files.some((f) => /_223_inventory\.sql$/.test(f)), "нет supabase/migrations/*_223_inventory.sql").toBe(true);
  });
});

describe("Инвентарь: каждая таблица под RLS и стражем 194", () => {
  it.each(ALL_TABLES)("%s: RLS включён", (t) => {
    expect(sql).toMatch(new RegExp(`alter table public\\.${t} enable row level security`, "i"));
  });

  it.each(ALL_TABLES)("%s: zzz_org_change_guard", (t) => {
    expect(sql).toMatch(
      new RegExp(
        `create trigger zzz_org_change_guard before update on public\\.${t}\\s+for each row when \\(old\\.organization_id is distinct from new\\.organization_id\\)\\s+execute function public\\.guard_org_change\\(\\)`,
        "i",
      ),
    );
  });
});

describe("Инвентарь: журнал и пересчёт пишет только база", () => {
  it.each(SELECT_ONLY)("%s: у клиента только SELECT", (t) => {
    const grants = grantsOn(t);
    const toClient = grants.filter((g) => /\bto [^;]*\b(authenticated|anon)\b/i.test(g));
    const writes = toClient.filter((g) => /\b(insert|update|delete|truncate|all)\b/i.test(g.replace(/\bon .*$/i, "")));
    expect(writes, `${t}: право записи у клиента`).toEqual([]);
    expect(toClient.some((g) => /^grant select on public\./i.test(g)), `${t}: нет grant select`).toBe(true);
    expect(sql).toMatch(new RegExp(`revoke all on public\\.${t} from anon, authenticated`, "i"));
  });
});

describe("Инвентарь: вещь", () => {
  const grants = grantsOn("inventory_items").filter((g) => /\bto [^;]*\bauthenticated\b/i.test(g));

  it("права DELETE на вещь нет", () => {
    expect(grants.filter((g) => /\b(delete|all)\b/i.test(g.replace(/\bon .*$/i, "")))).toEqual([]);
  });

  it("UPDATE выдан списком колонок, без места, статуса, количества, списания и вида", () => {
    const updates = grants.filter((g) => /\bupdate\b/i.test(g.replace(/\bon .*$/i, "")));
    expect(updates.length, "нет поштучного grant update").toBeGreaterThan(0);
    for (const g of updates) {
      const cols = /update\s*\(([^)]*)\)/i.exec(g)?.[1];
      expect(cols, `UPDATE на всю таблицу: ${g}`).toBeTruthy();
      const list = cols!.split(",").map((c) => c.trim().toLowerCase());
      const bad = list.filter((c) => ITEM_STATE_COLUMNS.includes(c));
      expect(bad, `колонки состояния в grant update: ${bad.join(", ")}`).toEqual([]);
    }
  });

  it("страж правки: вид неизменен, единица заморожена в открытом пересчёте, списанная заморожена без функции", () => {
    const fns = guardFunctions("inventory_items");
    const body = fns.map(functionBody).join("\n");
    expect(body).toMatch(/new\.kind is distinct from old\.kind/);
    expect(body).toMatch(/new\.company_id is distinct from old\.company_id/);
    expect(body).toMatch(/new\.unit is distinct from old\.unit/);
    expect(body).toContain("'item_in_open_count'");
    expect(body).toContain("'place_other_location'");
    expect(body).toMatch(/current_setting\('kepwise\.inventory_rpc', true\)/);
  });

  it("удаление вещи с историей держит база: журнал и строки закрытого протокола не стираются каскадом", () => {
    const re =
      /create trigger \w+\s+before delete on public\.inventory_items\s+for each row execute function public\.(\w+)\(\)/i;
    const m = re.exec(sql);
    expect(m, "нет before delete стража на inventory_items").toBeTruthy();
    const body = functionBody(m![1]);
    expect(body).toMatch(/current_setting\('kepwise\.org_delete', true\)/);
    expect(body).toMatch(/kind not in \('created', 'edited'\)/);
    expect(body).toMatch(/status <> 'annulled'/);
    expect(body).toMatch(/withdrawn_at is null/);
    expect(body).toMatch(/same_as_line_id is null/);
    expect(body).toContain("'item_has_history'");
  });

  it("номер уникален на фирму вместе со списанными", () => {
    expect(sql).toMatch(
      /create unique index (?:if not exists )?\w+\s+on public\.inventory_items \(company_id, lower\(inventory_number\)\)\s*;/i,
    );
  });
});

describe("Инвентарь: пересчёт", () => {
  const body = guardFunctions("inventory_counts").map(functionBody).join("\n");

  it("страж пересчёта: только counting↔review, review→closed, открытый→annulled", () => {
    const m = /\(old\.status, new\.status\) in \(([^;]*?)\)\s*\)?\s*then/i.exec(body);
    expect(m, "в страже нет списка переходов (old.status, new.status) in (…)").toBeTruthy();
    const pairs = [...m![1].matchAll(/\('(\w+)',\s*'(\w+)'\)/g)].map((p) => `${p[1]}→${p[2]}`).sort();
    expect(pairs).toEqual(
      ["counting→review", "review→counting", "review→closed", "counting→annulled", "review→annulled"].sort(),
    );
  });

  it("закрытый и аннулированный заморожены, удалять нельзя", () => {
    expect(body).toMatch(/old\.status in \('closed', 'annulled'\)/);
    expect(body).toMatch(/tg_op = 'DELETE'/);
  });

  it.each(COUNT_TABLES)("%s: ссылки на auth.users — on delete set null, страж пропускает каскад", (t) => {
    const refs = [...tableBody(t).matchAll(/references auth\.users\s*\(id\)([^,\n]*)/gi)];
    for (const r of refs) {
      expect(r[1], `${t}: ссылка на auth.users без on delete set null`).toMatch(/on delete set null/i);
    }
    if (refs.length > 0) {
      const guards = guardFunctions(t).map(functionBody).join("\n");
      expect(guards, `${t}: у стража нет ветки каскада pg_trigger_depth() > 1`).toMatch(/pg_trigger_depth\(\) > 1/);
    }
  });

  it("хотя бы у пересчёта, отметок и подписей есть ссылки на пользователей (разбор видит их)", () => {
    for (const t of ["inventory_counts", "inventory_count_entries", "inventory_count_signatures"]) {
      expect(tableBody(t)).toMatch(/references auth\.users/i);
    }
  });
});

describe("Инвентарь: файлы", () => {
  it("папка inventory исключена из общего чтения documents", () => {
    const pol = /create policy "org members read their files"[\s\S]*?;/i.exec(sql)?.[0] ?? "";
    expect(pol, "политика «org members read their files» не пересоздана в 223").not.toBe("");
    expect(pol).toMatch(/'inventory'/);
  });

  it("запись в documents/<org>/inventory — только с правкой «Инвентаря»", () => {
    expect(sql).toMatch(/as restrictive\s+for insert to authenticated[\s\S]*?'inventory'[\s\S]*?edit_org_ids\('inventory'\)/i);
  });

  it("подписи пересчёта — только пока пересчёт открыт", () => {
    expect(sql).toMatch(/'inventur'[\s\S]*?status in \('counting', 'review'\)/i);
  });
});

// ── 224: функции базы ───────────────────────────────────────────────────────
// Состояние вещи и весь пересчёт пишут только эти функции. Каждая — security
// definer с фиксированным search_path, право через хелперы 197 (verified_uid),
// а не auth.uid(): сессия aal1 при включённом факторе прав не имеет.

/** Функции, которые зовёт клиент (план, Task 2): имя → параметры по порядку. */
const RPCS: Record<string, string[]> = {
  inventory_move_item: ["p_item", "p_place", "p_place_detail", "p_note", "p_occurred_on"],
  inventory_relocate_place: ["p_place", "p_kind", "p_location_org"],
  inventory_book_quantity: ["p_item", "p_kind", "p_qty", "p_occurred_on", "p_note"],
  inventory_set_missing: ["p_item", "p_missing", "p_note", "p_occurred_on"],
  inventory_dispose_item: ["p_item", "p_reason", "p_on", "p_note", "p_proceeds"],
  inventory_restore_item: ["p_item", "p_reason", "p_place"],
  inventory_delete_item: ["p_item"],
  inventory_resolve_item: ["p_item"],
  inventory_start_count: ["p_org", "p_title", "p_method", "p_reference_date", "p_place_ids", "p_blind", "p_instruction"],
  inventory_record_entry: [
    "p_count", "p_entry_id", "p_line", "p_qty", "p_found_place", "p_condition", "p_note", "p_is_recount", "p_device_at",
  ],
  inventory_add_item_during_count: ["p_count", "p_item_id", "p_kind", "p_name", "p_number", "p_qty", "p_unit", "p_place"],
  inventory_move_item_here: ["p_count", "p_item", "p_place", "p_qty", "p_note"],
  inventory_withdraw_added_line: ["p_line", "p_reason"],
  inventory_link_same_item: ["p_added_line", "p_snapshot_line"],
  inventory_mark_rest_missing: ["p_count", "p_place", "p_reason"],
  inventory_set_count_status: ["p_count", "p_status"],
  inventory_set_line_resolution: ["p_line", "p_reason", "p_note", "p_apply_move"],
  inventory_add_signature: ["p_count", "p_role", "p_signer_user", "p_signer_name", "p_path"],
  inventory_mark_signature_unable: ["p_count", "p_signer_user", "p_signer_name", "p_reason"],
  inventory_void_signature: ["p_sig", "p_reason"],
  inventory_close_count: ["p_count"],
  inventory_annul_count: ["p_count", "p_reason"],
};

/** Внутренние помощники 224: клиенту не выданы. */
const INTERNAL = [
  "inventory_require",
  "inventory_require_place",
  "inventory_today",
  "inventory_org_label",
  "inventory_user_name",
  "inventory_item_lock_title",
  "inventory_place_count_title",
  "inventory_assert_unlocked",
  "inventory_item_for_write",
  "inventory_occurred_on",
  "inventory_item_deletable",
  "inventory_drop_added_item",
  "inventory_places_count_guard",
  "inventory_count_effective",
  "inventory_count_results",
  "inventory_count_summary",
  "inventory_count_require",
  "inventory_places_append_to_count",
  "inventory_items_count_lock",
];

/** Меняют состояние вещи — под флагом kepwise.inventory_rpc и с Inventursperre. */
const ITEM_STATE_RPCS = [
  "inventory_move_item",
  "inventory_book_quantity",
  "inventory_set_missing",
  "inventory_dispose_item",
  "inventory_restore_item",
];

/** Формируют протокол пересчёта — юридический протокол клиента: не сеанс поддержки (R4, R6). */
const DIRECT_MEMBER_RPCS = [
  "inventory_start_count",
  "inventory_record_entry",
  "inventory_add_item_during_count",
  "inventory_move_item_here",
  "inventory_withdraw_added_line",
  "inventory_link_same_item",
  "inventory_mark_rest_missing",
  "inventory_set_count_status",
  "inventory_set_line_resolution",
  "inventory_add_signature",
  "inventory_mark_signature_unable",
  "inventory_void_signature",
  "inventory_close_count",
  "inventory_annul_count",
];

/** Коды отказа, о которых договорились план (Task 2) и действия (Task 5/8). */
const CODES = [
  "not_found", "no_right", "count_open", "item_in_open_count", "snapshot_changed", "lines_open",
  "reason_missing", "counter_signature_missing", "counter_signature_stale", "leader_signature_missing",
  "count_not_open", "count_closed_final", "occurred_on_future", "occurred_on_before_count",
  "quantity_negative", "piece_quantity", "number_taken_here", "number_taken_other_location",
  "place_other_location", "place_archived", "item_has_history", "item_disposed",
  "support_session_forbidden", "not_company_member", "target_other_company", "dispose_before_count",
  "places_required", "place_not_in_count",
];

/** Заголовок функции: от `create or replace function` до `as $$`. */
function functionHeader(name: string): string {
  const body = functionBody(name);
  return body.slice(0, body.indexOf("$$"));
}

describe("Инвентарь 224: функции на месте", () => {
  it("есть миграция 224", () => {
    expect(files.some((f) => /_224_inventory_functions\.sql$/.test(f)), "нет *_224_inventory_functions.sql").toBe(true);
  });

  it.each(Object.entries(RPCS))("%s: параметры как в плане", (name, params) => {
    const header = functionHeader(name);
    const args = /\(([\s\S]*?)\)\s*returns/i.exec(header)?.[1] ?? "";
    const names = args.split(",").map((a) => a.trim().split(/\s+/)[0]).filter(Boolean);
    expect(names).toEqual(params);
  });
});

describe("Инвентарь 224: definer, search_path, права на вызов", () => {
  it.each([...Object.keys(RPCS), ...INTERNAL])("%s: security definer и search_path = public", (name) => {
    const header = functionHeader(name);
    expect(header).toMatch(/security definer/i);
    expect(header).toMatch(/set search_path = public/i);
  });

  it.each(Object.keys(RPCS))("%s: отозвано у public и anon, выдано authenticated", (name) => {
    expect(sql).toMatch(new RegExp(`revoke all on function public\\.${name}\\([^)]*\\) from public, anon;`, "i"));
    expect(sql).toMatch(new RegExp(`grant execute on function public\\.${name}\\([^)]*\\) to authenticated;`, "i"));
  });

  it.each(INTERNAL)("%s: клиенту не выдана", (name) => {
    expect(sql).toMatch(new RegExp(`revoke all on function public\\.${name}\\([^)]*\\) from public, anon, authenticated;`, "i"));
    expect(sql).not.toMatch(new RegExp(`grant execute on function public\\.${name}\\(`, "i"));
  });

  it.each([...Object.keys(RPCS), ...INTERNAL])("%s: «кто я» не через auth.uid()", (name) => {
    expect(functionBody(name)).not.toMatch(/auth\.uid\(\)/);
  });

  it.each(Object.keys(RPCS))("%s: право проверяется хелперами 197", (name) => {
    expect(functionBody(name)).toMatch(
      /inventory_require\(|inventory_require_place\(|inventory_count_require\(|inventory_item_for_write\(|inventory_(visible|editable)_place_ids\(\)|inventory_(read|edit)_company_ids\(\)|module_org_ids\('inventory'\)|edit_org_ids\('inventory'\)/,
    );
  });

  it("inventory_require: видимость, правка, действующий участник (не сеанс поддержки)", () => {
    const body = functionBody("inventory_require");
    expect(body).toMatch(/member_org_ids\(\)/);
    expect(body).toMatch(/module_org_ids\('inventory'\)/);
    expect(body).toMatch(/edit_org_ids\('inventory'\)/);
    expect(body).toMatch(/member_org_ids_direct\(\)/);
    expect(body).toContain("'support_session_forbidden'");
  });

  // 242: права пересчёта — inventory_count_require (фирма → место строки / все места,
  // старый пересчёт — 'direct' 224); старт — прямое членство в локации фирмы.
  it.each(DIRECT_MEMBER_RPCS)("%s: только действующий участник фирмы", (name) => {
    const body = functionBody(name);
    if (name === "inventory_start_count") {
      expect(body).toMatch(/member_org_ids_direct\(\)/);
      expect(body).toContain("'support_session_forbidden'");
    } else {
      expect(body).toMatch(/inventory_count_require\(/);
    }
  });

  it("inventory_count_require: старый пересчёт — 'direct' 224, пересчёт фирмы — прямое членство и роль", () => {
    const body = functionBody("inventory_count_require");
    expect(body).toMatch(/if not v_wide then\s+perform public\.inventory_require\(v_org, 'direct'\)/);
    expect(body).toMatch(/member_org_ids_direct\(\)/);
    expect(body).toContain("'support_session_forbidden'");
    expect(body).toMatch(/p_role = 'leader' and not public\.inventory_count_leader\(p_count\)/);
    expect(body).toMatch(/p_role = 'counter' and not public\.inventory_count_counter\(p_count, p_place\)/);
  });

  it("подписант — действующий член любой локации фирмы (старый пересчёт — его организации)", () => {
    const body = functionBody("inventory_add_signature");
    expect(body).toMatch(/organization_members[\s\S]*?user_id = p_signer_user[\s\S]*?is_active/);
    expect(body).toMatch(/m\.organization_id = v_count\.organization_id\s+or \(v_count\.company_wide and o\.parent_id = v_count\.organization_id\)/);
    expect(body).toContain("'not_company_member'");
  });
});

describe("Инвентарь 224: правила функций", () => {
  it.each(CODES)("код отказа %s поднимается в 223/224", (code) => {
    expect(sql).toMatch(new RegExp(`raise exception '${code}' using errcode = 'P0001'`));
  });

  it.each([...ITEM_STATE_RPCS, "inventory_close_count", "inventory_relocate_place"])(
    "%s: флаг kepwise.inventory_rpc ставит и возвращает прежний",
    (name) => {
      const body = functionBody(name);
      expect(body).toMatch(/set_config\('kepwise\.inventory_rpc', 'on', true\)/);
      expect(body).toMatch(/set_config\('kepwise\.inventory_rpc', v_prev, true\)/);
    },
  );

  it.each([...ITEM_STATE_RPCS, "inventory_delete_item"])("%s: Inventursperre", (name) => {
    expect(functionBody(name)).toMatch(/inventory_assert_unlocked\(p_item\)/);
  });

  it("Inventursperre считает только живые строки открытого пересчёта", () => {
    const body = functionBody("inventory_item_lock_title");
    expect(body).toMatch(/status in \('counting', 'review'\)/);
    expect(body).toMatch(/withdrawn_at is null/);
  });

  it.each(["inventory_move_item", "inventory_book_quantity", "inventory_set_missing"])(
    "%s: деловая дата через inventory_occurred_on",
    (name) => {
      expect(functionBody(name)).toMatch(/inventory_occurred_on\(/);
    },
  );

  it("деловая дата: не в будущем и не раньше закрытого пересчёта вещи, «сегодня» — в поясе фирмы", () => {
    const body = functionBody("inventory_occurred_on");
    expect(body).toContain("'occurred_on_future'");
    expect(body).toContain("'occurred_on_before_count'");
    expect(body).toMatch(/c\.status = 'closed'/);
    expect(functionBody("inventory_today")).toMatch(/at time zone coalesce\(o\.timezone/);
  });

  it("списание — не раньше пересчёта, который вещь нашёл", () => {
    const body = functionBody("inventory_dispose_item");
    expect(body).toMatch(/counted_qty > 0/);
    expect(body).toContain("'dispose_before_count'");
  });

  it("удаление вещи — то же правило, что страж удаления 223", () => {
    const body = functionBody("inventory_item_deletable");
    expect(body).toMatch(/kind not in \('created', 'edited'\)/);
    expect(body).toMatch(/status <> 'annulled'/);
    expect(body).toMatch(/withdrawn_at is null/);
    expect(body).toMatch(/same_as_line_id is null/);
  });

  it("отметка держит заголовок FOR SHARE, закрытие — FOR UPDATE", () => {
    expect(functionBody("inventory_record_entry")).toMatch(/from public\.inventory_counts where id = p_count for share/);
    expect(functionBody("inventory_close_count")).toMatch(/from public\.inventory_counts where id = p_count for update/);
  });

  it("добавление при обходе берёт замок пересчёта раньше проверки повтора", () => {
    const body = functionBody("inventory_add_item_during_count");
    const lock = body.indexOf("pg_advisory_xact_lock(");
    const retry = body.indexOf("where i.id = p_item_id");
    expect(lock).toBeGreaterThan(0);
    expect(retry).toBeGreaterThan(lock);
  });

  it("повтор отметки и добавления не создаёт дубля", () => {
    expect(functionBody("inventory_record_entry")).toMatch(/on conflict \(id\) do nothing/);
    expect(functionBody("inventory_add_item_during_count")).toMatch(/'duplicate', true/);
  });

  it("закрытие: проверки в порядке canClose, итог в строки до статуса closed, события — днём снимка", () => {
    const body = functionBody("inventory_close_count");
    const order = [
      "'snapshot_changed'",
      "'lines_open'",
      "'added_line_zero'",
      "'reason_missing'",
      "'counter_signature_missing'",
      "'counter_signature_stale'",
      "'leader_signature_missing'",
    ].map((c) => body.indexOf(c));
    expect(order.every((i) => i > 0), "не все коды закрытия на месте").toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    const lines = body.indexOf("update public.inventory_count_lines");
    const closed = body.indexOf("set status = 'closed'");
    expect(lines).toBeGreaterThan(0);
    expect(closed).toBeGreaterThan(lines);
    expect(body).toMatch(/v_count\.snapshot_on/);
    expect(body).not.toMatch(/inventory_today\(/);
  });

  it("время отметки и подписи — момент записи (clock_timestamp), не начало транзакции", () => {
    expect(functionBody("inventory_count_entries_guard")).toMatch(/new\.created_at := clock_timestamp\(\)/);
    expect(functionBody("inventory_count_signatures_guard")).toMatch(/new\.signed_at := clock_timestamp\(\)/);
  });

  it("место из рамки открытого пересчёта не удаляется и не уходит в архив", () => {
    expect(sql).toMatch(
      /create trigger inventory_places_count_guard\s+before update or delete on public\.inventory_places\s+for each row execute function public\.inventory_places_count_guard\(\)/i,
    );
    const body = functionBody("inventory_places_count_guard");
    expect(body).toMatch(/= any \(c\.place_ids\)/);
    expect(body).toContain("'count_open'");
    expect(body).toContain("'place_not_empty'");
  });
});

// ── 240: инвентарь один на фирму ────────────────────────────────────────────
// Все строки — на голове (громкий отказ вместо невидимой строки в депо), каждая
// локация — место-локация, удалить депо со следами инвентаря нельзя (10 лет HGB).

describe("Инвентарь 240: строки на голове, места-локации", () => {
  it("есть миграция 240", () => {
    expect(files.some((f) => /_240_inventory_company_wide\.sql$/.test(f)), "нет *_240_inventory_company_wide.sql").toBe(true);
  });

  it.each(ALL_TABLES)("%s: триггер «только голова» на вставку и перенос", (t) => {
    expect(sql).toMatch(
      new RegExp(
        `create trigger inventory_data_head_only before insert or update of organization_id on public\\.${t}\\s+for each row execute function public\\.inventory_data_head_only\\(\\)`,
        "i",
      ),
    );
  });

  it("«только голова»: отказ inventory_head_only, исключение — хэш-журнал старого пересчёта", () => {
    const body = functionBody("inventory_data_head_only");
    expect(body).toContain("'inventory_head_only'");
    expect(body).toMatch(/parent_id is not null/);
    expect(body).toMatch(/'inventory_count_report_hashes'[\s\S]*?not c\.company_wide/);
  });

  it("место-локацию новой организации заводит триггер на organizations", () => {
    expect(sql).toMatch(
      /create trigger organizations_inventory_location_place\s+after insert on public\.organizations\s+for each row execute function public\.organizations_inventory_location_place\(\)/i,
    );
    expect(functionBody("organizations_inventory_location_place")).toMatch(/'location'/);
  });

  it("удаление депо со следами инвентаря — depot_has_inventory (records | items), прежние проверки на месте", () => {
    const body = functionBody("delete_organization_cascade");
    expect(body).toContain("'depot_has_inventory'");
    expect(body).toMatch(/'depot_has_inventory' using errcode = '2BP01', detail = 'records'/);
    expect(body).toMatch(/'depot_has_inventory' using errcode = '2BP01', detail = 'items'/);
    expect(body).toContain("'depot_has_fuel'");
    expect(body).toContain("'depot_has_worktime'");
    expect(body).toMatch(/set_config\('kepwise\.org_delete', 'on', true\)/);
  });

  it("UPDATE мест клиенту — по-прежнему ровно (name, note, archived_at)", () => {
    const updates = grantsOn("inventory_places")
      .filter((g) => /\bto [^;]*\bauthenticated\b/i.test(g))
      .filter((g) => /\bupdate\b/i.test(g.replace(/\bon .*$/i, "")));
    expect(updates.length).toBe(1);
    const cols = /update\s*\(([^)]*)\)/i.exec(updates[0])?.[1] ?? "";
    expect(cols.split(",").map((c) => c.trim().toLowerCase()).sort()).toEqual(["archived_at", "name", "note"]);
  });

  it("вставка мест — поштучно: вид и родитель есть, локации нет (её ставит страж)", () => {
    expect(sql).toMatch(/revoke insert on public\.inventory_places from authenticated;/i);
    const inserts = grantsOn("inventory_places").filter((g) => /^grant insert\s*\(/i.test(g));
    expect(inserts.length).toBe(1);
    const cols = /insert\s*\(([^)]*)\)/i.exec(inserts[0])?.[1] ?? "";
    const list = cols.split(",").map((c) => c.trim().toLowerCase());
    expect(list).toEqual(expect.arrayContaining(["kind", "parent_place_id", "organization_id", "name"]));
    expect(list).not.toContain("location_org_id");
  });

  it("страж мест: вид, родитель и локация — только функциями; место-локация заперта", () => {
    expect(sql).toMatch(
      /create trigger inventory_places_guard\s+before insert or update or delete on public\.inventory_places\s+for each row execute function public\.inventory_places_guard\(\)/i,
    );
    const body = functionBody("inventory_places_guard");
    expect(body).toMatch(/current_setting\('kepwise\.inventory_rpc', true\)/);
    expect(body).toContain("'place_is_location'");
    expect(body).toContain("'place_parent_invalid'");
    expect(body).toMatch(/new\.location_org_id := v_parent\.location_org_id/);
  });

  it("форма места держится CHECK-ом, место-локация — одна на локацию", () => {
    expect(sql).toMatch(/add constraint inventory_places_shape check/i);
    expect(sql).toMatch(/create unique index (?:if not exists )?inventory_places_location_key\s+on public\.inventory_places \(location_org_id\) where kind = 'location'/i);
  });

  it.each(["inventory_visible_place_ids", "inventory_editable_place_ids"])(
    "%s: definer, search_path, выдана authenticated, через хелперы 235/197",
    (name) => {
      const header = functionHeader(name);
      expect(header).toMatch(/security definer/i);
      expect(header).toMatch(/set search_path = public/i);
      expect(sql).toMatch(new RegExp(`grant execute on function public\\.${name}\\(\\) to authenticated;`, "i"));
      const body = functionBody(name);
      expect(body).toMatch(/inventory_(read|edit)_company_ids\(\)/);
      expect(body).toMatch(/member_org_ids\(\)/);
      expect(body).not.toMatch(/auth\.uid\(\)/);
    },
  );

  it.each(["inventory_240_move_org_data", "inventory_place_label", "inventory_company_of", "inventory_location_count"])(
    "%s: служебная, клиенту не выдана",
    (name) => {
      expect(sql).toMatch(new RegExp(`revoke all on function public\\.${name}\\([^)]*\\) from public, anon, authenticated;`, "i"));
      expect(sql).not.toMatch(new RegExp(`grant execute on function public\\.${name}\\(`, "i"));
    },
  );

  it("пересчёт фирмы: company_wide неизменен; открытые пересчёты аннулированы с причиной", () => {
    expect(functionBody("inventory_counts_guard")).toMatch(/new\.company_wide/);
    expect(sql).toContain("'Umstellung auf firmenweites Inventar (240)'");
  });
});

// ── 241: права по месту, «Изменить, где место», файлы под головой ────────────
// Право функций вещи берётся у её МЕСТА; видимость места — по праву в его локации
// (R8: член локации И право «Инвентаря» именно там), а не где-нибудь в фирме.

const file241 = files.find((f) => /_241_inventory_company_functions\.sql$/.test(f));
const sql241 = file241 ? readFileSync(`${MIGRATIONS}/${file241}`, "utf8").replace(/--[^\n]*/g, "") : "";

/** Политика мест из 241 целиком (до `;`), с `p.` убранным для сверки с хелпером. */
function placesPolicy(cmd: "read" | "insert" | "update" | "delete"): string {
  const m = new RegExp(`create policy "inventory can ${cmd} places"[\\s\\S]*?;`, "i").exec(sql241);
  return (m?.[0] ?? "").replace(/\s+/g, " ");
}

/** Тело хелпера в 241, без `p.` и с одним пробелом. */
function helper241(name: string): string {
  const m = new RegExp(`create or replace function public\\.${name}\\(\\)[\\s\\S]*?\\n\\$\\$;`, "i").exec(sql241);
  return (m?.[0] ?? "").replace(/\bp\./g, "").replace(/\s+/g, " ");
}

const READ_LOCATION =
  /location_org_id in \(select public\.member_org_ids\(\)\) and location_org_id in \(select public\.module_org_ids\('inventory'\)\)/;
const EDIT_LOCATION =
  /location_org_id in \(select public\.member_org_ids\(\)\) and location_org_id in \(select public\.edit_org_ids\('inventory'\)\)/;

describe("Инвентарь 241: права по месту", () => {
  it("есть миграция 241", () => {
    expect(file241, "нет *_241_inventory_company_functions.sql").toBeTruthy();
  });

  it("видимость: хелпер и политика чтения мест — одно условие (член И право «Инвентаря» в локации места)", () => {
    for (const [what, text] of [
      ["inventory_visible_place_ids()", helper241("inventory_visible_place_ids")],
      ["политика чтения мест", placesPolicy("read")],
    ] as const) {
      expect(text, `${what}: нет в 241`).not.toBe("");
      expect(text, what).toMatch(READ_LOCATION);
      expect(text, what).toMatch(/inventory_read_company_ids\(\)/);
      expect(text, `${what}: общее место — без локации`).toMatch(/location_org_id is null/);
      expect(text, `${what}: правка в условии чтения`).not.toMatch(/edit_org_ids\(/);
    }
  });

  it("правка: хелпер и политики вставки, правки и удаления мест — одно условие (член И правка в локации места)", () => {
    for (const [what, text] of [
      ["inventory_editable_place_ids()", helper241("inventory_editable_place_ids")],
      ["политика вставки мест", placesPolicy("insert")],
      ["политика правки мест", placesPolicy("update")],
      ["политика удаления мест", placesPolicy("delete")],
    ] as const) {
      expect(text, `${what}: нет в 241`).not.toBe("");
      expect(text, what).toMatch(EDIT_LOCATION);
      expect(text, what).toMatch(/inventory_edit_company_ids\(\)/);
      expect(text, `${what}: просмотр в условии правки`).not.toMatch(/module_org_ids\(/);
    }
  });

  it("политики мест — по колонкам строки, не через хелпер (INSERT … RETURNING, 240)", () => {
    for (const cmd of ["read", "insert", "update", "delete"] as const) {
      expect(placesPolicy(cmd)).not.toMatch(/inventory_(visible|editable)_place_ids\(/);
    }
  });

  it("вещь под запись проверяет право её места", () => {
    expect(functionBody("inventory_item_for_write")).toMatch(/inventory_require_place\(v\.place_id, 'edit'\)/);
    const req = functionBody("inventory_require_place");
    expect(req).toMatch(/inventory_visible_place_ids\(\)/);
    expect(req).toMatch(/inventory_editable_place_ids\(\)/);
    expect(req).toMatch(/member_org_ids_direct\(\)/);
    expect(req).toContain("'support_session_forbidden'");
  });

  it.each(["inventory_move_item", "inventory_restore_item"])("%s: место назначения — из мест с правкой", (name) => {
    expect(functionBody(name)).toMatch(/in \(select public\.inventory_editable_place_ids\(\)\)/);
    expect(functionBody(name)).toMatch(/inventory_place_label\(/);
  });

  it("перемещение пишет локации «откуда/куда», когда локация меняется", () => {
    const body = functionBody("inventory_move_item");
    expect(body).toMatch(/v_from_loc is distinct from v_place\.location_org_id/);
    expect(body).toMatch(/inventory_org_label\(v_from_loc\)/);
  });

  it("«Перенести в другую локацию» удалена в 241 и не возвращается", () => {
    expect(sql241).toMatch(/drop function if exists public\.inventory_move_item_to_location\(uuid, uuid, uuid, text\);/i);
    expect(sql241).not.toMatch(/create or replace function public\.inventory_move_item_to_location\b/i);
  });

  it("«Изменить, где место»: не место-локацию, Inventursperre, имя, событие каждой вещи", () => {
    const body = functionBody("inventory_relocate_place");
    for (const code of ["'place_is_location'", "'place_in_count'", "'place_name_taken'", "'place_kind_invalid'", "'no_right'"]) {
      expect(body).toContain(code);
    }
    expect(body).toMatch(/inventory_require_place\(p_place, 'edit'\)/);
    expect(body).toMatch(/inventory_place_count_title\(/);
    expect(body).toMatch(/'moved', p_place, v_label_before, p_place, v_label_after/);
  });

  it("стражи 240 берут автора через verified_uid(), не auth.uid()", () => {
    for (const name of ["inventory_places_guard", "inventory_items_journal"]) {
      const body = functionBody(name);
      expect(body, name).not.toMatch(/auth\.uid\(\)/);
      expect(body, name).toMatch(/public\.verified_uid\(\)/);
    }
  });

  it("служебный перенос 240 отозван и у service_role", () => {
    expect(sql241).toMatch(/revoke execute on function public\.inventory_240_move_org_data\(uuid\) from service_role;/i);
  });

  it("номера импорта: только невидимые места и без подписи", () => {
    const body = functionBody("inventory_import_numbers");
    expect(body).toMatch(/inventory_visible_place_ids\(\)/);
    expect(body).toMatch(/null::text/);
  });

  it("наклейка: открыть — только если место вещи видно", () => {
    expect(functionBody("inventory_resolve_item")).toMatch(/v_place in \(select public\.inventory_visible_place_ids\(\)\)/);
  });
});

describe("Инвентарь 241: файлы вещи под головой", () => {
  it("разрешающие вставка и удаление — по праву места вещи", () => {
    for (const pol of ["inventory uploads item files", "inventory deletes item files"]) {
      const m = new RegExp(`create policy "${pol}"[\\s\\S]*?;`, "i").exec(sql241);
      expect(m, pol).toBeTruthy();
      expect(m![0]).toMatch(/inventory_item_file_editable\(name\)/);
    }
    const fn = functionBody("inventory_item_file_editable");
    expect(fn).toMatch(/inventory_editable_place_ids\(\)/);
    expect(fn).toMatch(/cardinality\(storage\.foldername\(p_name\)\) = 3/);
  });

  it("ограничительная 223 пересоздана: новое правило или прежнее — только под депо", () => {
    const m = /create policy "documents inventory uploads need inventory edit"[\s\S]*?\);\n/i.exec(sql241);
    expect(m, "ограничительная политика не пересоздана в 241").toBeTruthy();
    expect(m![0]).toMatch(/as restrictive/);
    expect(m![0]).toMatch(/inventory_item_file_editable\(name\)/);
    expect(m![0]).toMatch(/edit_org_ids\('inventory'\)[\s\S]*?parent_id is not null/);
  });
});

// ── 242: пересчёт фирмы — считающий и руководитель ──────────────────────────
// Один открытый на фирму (на голове); считающий отмечает только строки своих мест,
// всё, что решает протокол, — руководитель (все места рамки с правкой). Старые
// пересчёты локаций (company_wide = false) читаются и проверяются по-старому.

const file242 = files.find((f) => /_242_inventory_company_counts\.sql$/.test(f));
const sql242 = file242 ? readFileSync(`${MIGRATIONS}/${file242}`, "utf8").replace(/--[^\n]*/g, "") : "";

/** Политика из 242 целиком (до `;`), с одним пробелом. */
function policy242(name: string): string {
  const m = new RegExp(`create policy "${name}"[\\s\\S]*?;`, "i").exec(sql242);
  return (m?.[0] ?? "").replace(/\s+/g, " ");
}

const COUNTER_RPCS = [
  "inventory_record_entry",
  "inventory_add_item_during_count",
  "inventory_move_item_here",
  "inventory_withdraw_added_line",
  "inventory_link_same_item",
];

const LEADER_RPCS = [
  "inventory_mark_rest_missing",
  "inventory_set_count_status",
  "inventory_set_line_resolution",
  "inventory_add_signature",
  "inventory_mark_signature_unable",
  "inventory_void_signature",
  "inventory_close_count",
  "inventory_annul_count",
];

describe("Инвентарь 242: роли в пересчёте", () => {
  it("есть миграция 242", () => {
    expect(file242, "нет *_242_inventory_company_counts.sql").toBeTruthy();
  });

  it.each(["inventory_count_full_view", "inventory_count_leader", "inventory_count_counter"])(
    "%s: definer, search_path, выдана authenticated, ветка старого пересчёта",
    (name) => {
      const header = functionHeader(name);
      expect(header).toMatch(/security definer/i);
      expect(header).toMatch(/set search_path = public/i);
      expect(sql).toMatch(new RegExp(`grant execute on function public\\.${name}\\([^)]*\\) to authenticated;`, "i"));
      expect(sql).not.toMatch(new RegExp(`grant execute on function public\\.${name}\\([^)]*\\) to [^;]*\\banon\\b`, "i"));
      const body = functionBody(name);
      expect(body).not.toMatch(/auth\.uid\(\)/);
      // Старый пересчёт — правило 223/224 на своей организации.
      expect(body).toMatch(/c\.organization_id in \(select public\.member_org_ids\(\)\)/);
      expect(body).toMatch(/c\.organization_id in \(select public\.module_org_ids\('inventory'\)\)/);
    },
  );

  it("протокол целиком — все места рамки видны (просмотра достаточно)", () => {
    const body = functionBody("inventory_count_full_view");
    expect(body).toMatch(/when c\.company_wide then/);
    expect(body).toMatch(/inventory_visible_place_ids\(\)/);
    expect(body).not.toMatch(/inventory_editable_place_ids\(\)/);
  });

  it("руководитель — правка во всех местах рамки и прямое членство в локации фирмы", () => {
    const body = functionBody("inventory_count_leader");
    expect(body).toMatch(/inventory_edit_company_ids\(\)/);
    expect(body).toMatch(/member_org_ids_direct\(\)/);
    expect(body).toMatch(/p\.id = any \(c\.place_ids\)[\s\S]*?inventory_editable_place_ids\(\)/);
  });

  it("считающий — одно место рамки с правкой; место null — только руководитель", () => {
    const body = functionBody("inventory_count_counter");
    expect(body).toMatch(/when p_place is null then public\.inventory_count_leader\(p_count\)/);
    expect(body).toMatch(/p_place = any \(c\.place_ids\)/);
    expect(body).toMatch(/p_place in \(select public\.inventory_editable_place_ids\(\)\)/);
    expect(body).toMatch(/member_org_ids_direct\(\)/);
  });

  it.each(COUNTER_RPCS)("%s: право считающего по месту строки", (name) => {
    expect(functionBody(name)).toMatch(/inventory_count_require\([^;]*'counter'\)/);
  });

  it.each(LEADER_RPCS)("%s: право руководителя", (name) => {
    expect(functionBody(name)).toMatch(/inventory_count_require\([^;]*'leader'\)/);
  });

  it.each(["inventory_record_entry", "inventory_add_item_during_count", "inventory_move_item_here"])(
    "%s: место — из рамки пересчёта (place_not_in_count)",
    (name) => {
      const body = functionBody(name);
      expect(body).toMatch(/= any \(v_count\.place_ids\)/);
      expect(body).toContain("'place_not_in_count'");
    },
  );

  it("функции пересчёта не зовут удалённую в 241 «Перенести в другую локацию»", () => {
    for (const name of [...COUNTER_RPCS, ...LEADER_RPCS, "inventory_start_count"]) {
      expect(functionBody(name), name).not.toMatch(/inventory_move_item_to_location/);
    }
  });

  it("снимки мест в строках и отметках — полная подпись места", () => {
    expect(functionBody("inventory_start_count")).toMatch(/inventory_place_label\(i\.place_id\)/);
    expect(functionBody("inventory_add_item_during_count")).toMatch(/inventory_place_label\(v_place\.id\)/);
    expect(functionBody("inventory_record_entry")).toMatch(/inventory_place_label\(v_place\.id\)/);
  });
});

describe("Инвентарь 242: старт и рамка", () => {
  const start = functionBody("inventory_start_count");

  it("старт: рамка обязательна, пересчёт фирмы на голове под замком фирмы", () => {
    expect(start).toContain("'places_required'");
    expect(start).toMatch(/inventory_company_of\(p_org\)/);
    expect(start).toMatch(/pg_advisory_xact_lock\(hashtextextended\('inventory_counts:' \|\| v_head::text, 0\)\)/);
    expect(start).toMatch(/c\.organization_id = v_head and c\.status in \('counting', 'review'\)/);
    expect(start).toMatch(/v_today, v_uid, public\.inventory_user_name\(v_uid\), true\)/);
  });

  it("старт: место-локация разворачивается в комнаты не из архива, каждое место правится", () => {
    expect(start).toMatch(/r\.kind = 'room' and r\.archived_at is null and r\.parent_place_id = any \(p_place_ids\)/);
    expect(start).toMatch(/unnest\(v_places\)[\s\S]*?inventory_editable_place_ids\(\)/);
  });

  it("номер продолжает счёт всей фирмы (и старых пересчётов локаций)", () => {
    expect(start).toMatch(/max\(c\.count_no\)[\s\S]*?o\.id = v_head or o\.parent_id = v_head/);
  });

  it("страж рамки: открытый пересчёт фирмы только дописывает комнаты, чей родитель в рамке", () => {
    const body = functionBody("inventory_counts_guard");
    expect(body).toMatch(/new\.place_ids @> old\.place_ids/);
    expect(body).toMatch(/p\.kind = 'room'\s+and p\.parent_place_id = any \(old\.place_ids\)/);
    expect(body).toMatch(/old\.company_wide/);
    // Остальная рамка неизменна, как была (240).
    expect(body).toMatch(/new\.count_no, new\.blind_stock[\s\S]*?new\.company_wide\)/);
  });

  it("новая комната дописывается в рамку триггером after insert", () => {
    expect(sql242).toMatch(
      /create trigger inventory_places_append_to_count\s+after insert on public\.inventory_places\s+for each row when \(new\.kind = 'room' and new\.archived_at is null\)\s+execute function public\.inventory_places_append_to_count\(\)/i,
    );
    const body = functionBody("inventory_places_append_to_count");
    expect(body).toMatch(/c\.company_wide/);
    expect(body).toMatch(/new\.parent_place_id = any \(c\.place_ids\)/);
  });

  it("закрытие: сверка «вещь в другой организации» — только у старого пересчёта", () => {
    const body = functionBody("inventory_close_count");
    expect(body).toMatch(/not v_count\.company_wide and i\.organization_id <> v_count\.organization_id/);
  });

  it("замок фирмы: «Изменить, где место» — до проверок пересчёта; перемещение — разделяемый до замка вещи", () => {
    const relocate = functionBody("inventory_relocate_place");
    const lock = relocate.indexOf("pg_advisory_xact_lock(hashtextextended('inventory_counts:' || v_head::text, 0))");
    expect(lock).toBeGreaterThan(0);
    expect(relocate.indexOf("inventory_place_count_title(")).toBeGreaterThan(lock);
    const move = functionBody("inventory_move_item");
    const shared = move.indexOf("pg_advisory_xact_lock_shared(hashtextextended('inventory_counts:' || v_head::text, 0))");
    expect(shared).toBeGreaterThan(0);
    expect(move.indexOf("inventory_item_for_write(")).toBeGreaterThan(shared);
  });
});

describe("Инвентарь 242: политики и подписи", () => {
  it("строки пересчёта фирмы — по месту строки, строка без места — только full_view; старого — как в 223", () => {
    const pol = policy242("inventory can read count lines");
    expect(pol).toMatch(/place_id in \(select public\.inventory_visible_place_ids\(\)\)/);
    expect(pol).toMatch(/place_id is null and count_id in \(select c\.id from public\.inventory_counts c where c\.company_wide and public\.inventory_count_full_view\(c\.id\)\)/);
    expect(pol).toMatch(/not c\.company_wide/);
  });

  it.each(["inventory can read count signatures", "inventory can read count report hashes"])(
    "%s: пересчёт фирмы — full_view, старый — как в 223",
    (name) => {
      const pol = policy242(name);
      expect(pol, `${name}: нет в 242`).not.toBe("");
      expect(pol).toMatch(/c\.company_wide and public\.inventory_count_full_view\(c\.id\)/);
      expect(pol).toMatch(/not c\.company_wide\) and organization_id in \(select public\.member_org_ids\(\)\)/);
    },
  );

  it("отметки пересчёта фирмы — если видна их строка", () => {
    const pol = policy242("inventory can read count entries");
    expect(pol).toMatch(/line_id in \(select l\.id from public\.inventory_count_lines l where l\.place_id in \(select public\.inventory_visible_place_ids\(\)\)/);
  });

  it("хранилище: запись подписи — руководитель, ровно <голова>/inventur/<count>/<файл>, пока открыт", () => {
    const fn = functionBody("inventory_count_signature_writable");
    expect(fn).toMatch(/c\.status in \('counting', 'review'\)/);
    expect(fn).toMatch(/cardinality\(storage\.foldername\(p_name\)\) = 3\s+and public\.inventory_count_leader\(c\.id\)/);
    expect(fn).toMatch(/edit_org_ids\('inventory'\)[\s\S]*?member_org_ids_direct\(\)/);
    const restrictive = policy242("signatures inventur uploads need open count");
    expect(restrictive).toMatch(/as restrictive for insert/);
    expect(restrictive).toMatch(/inventory_count_signature_writable\(name\)/);
    expect(policy242("inventory leaders upload count signatures")).toMatch(/inventory_count_signature_writable\(name\)/);
  });

  it("хранилище: чтение папки пересчёта фирмы — только full_view (разрешающая и ограничительная)", () => {
    expect(functionBody("inventory_count_signature_view")).toMatch(/inventory_count_full_view\(c\.id\)/);
    expect(policy242("inventory reads company count signatures")).toMatch(
      /coalesce\(public\.inventory_count_signature_view\(name\), false\)/,
    );
    const restrictive = policy242("signatures inventur reads need full view");
    expect(restrictive).toMatch(/as restrictive for select/);
    expect(restrictive).toMatch(/coalesce\(public\.inventory_count_signature_view\(name\), true\)/);
  });
});

describe("Инвентарь 242: Inventursperre «внести» (решение 13, ревью 242)", () => {
  it("восстановление списанной — не в место рамки открытого пересчёта, замок фирмы до замка вещи", () => {
    const body = functionBody("inventory_restore_item");
    const shared = body.indexOf("pg_advisory_xact_lock_shared(hashtextextended('inventory_counts:' || v_head::text, 0))");
    expect(shared).toBeGreaterThan(0);
    expect(body.indexOf("inventory_item_for_write(")).toBeGreaterThan(shared);
    expect(body).toMatch(/inventory_place_count_title\(v_place\.id\)[\s\S]*?'target_in_open_count' using errcode = 'P0001', detail = v_title/);
  });

  it("вставка вещи в место рамки — только «нет в списке — добавить» этого пересчёта", () => {
    expect(sql242).toMatch(
      /create trigger inventory_items_count_lock\s+before insert on public\.inventory_items\s+for each row execute function public\.inventory_items_count_lock\(\)/i,
    );
    const body = functionBody("inventory_items_count_lock");
    expect(body).toContain("'target_in_open_count'");
    expect(body).toMatch(/current_setting\('kepwise\.inventory_count_id', true\)/);
    expect(functionBody("inventory_add_item_during_count")).toMatch(
      /set_config\('kepwise\.inventory_count_id', p_count::text, true\)/,
    );
  });

  it("комната, возвращённая из архива, дописывается в рамку, как заведённая", () => {
    expect(sql242).toMatch(
      /create trigger inventory_places_append_to_count_unarchive\s+after update of archived_at on public\.inventory_places\s+for each row when \(new\.kind = 'room' and old\.archived_at is not null and new\.archived_at is null\)\s+execute function public\.inventory_places_append_to_count\(\)/i,
    );
  });

  it("«нет в списке — добавить»: вещь рамки в невидимом месте — number_taken_here, без строки", () => {
    const body = functionBody("inventory_add_item_during_count");
    const hidden = body.search(/if not \(v_item\.place_id in \(select public\.inventory_visible_place_ids\(\)\)\) then\s+raise exception 'number_taken_here'/);
    expect(hidden).toBeGreaterThan(0);
    expect(body.indexOf("insert into public.inventory_count_lines")).toBeGreaterThan(hidden);
  });
});

describe("финальная волна 08.10: удаление, повтор 240, замок вставки", () => {
  /** Последняя редакция delete_organization_cascade (тело в $fn$). */
  const cascade = (() => {
    const re = /create or replace function public\.delete_organization_cascade\s*\(/gi;
    let last: RegExpExecArray | null = null;
    for (let m = re.exec(sql); m; m = re.exec(sql)) last = m;
    const rest = sql.slice(last!.index);
    return rest.slice(0, rest.indexOf("$fn$;"));
  })();

  it("депо не держит одна лишь рамка пересчёта (R19): нет проверки place_ids", () => {
    expect(cascade).toContain("depot_has_inventory");
    expect(cascade).not.toMatch(/place_ids\s*&&/);
    // Остальные следы держат: строки, отметки, старые пересчёты, вещи, файлы.
    expect(cascade).toMatch(/l\.place_id = any \(v_places\)/);
    expect(cascade).toMatch(/e\.found_place_id = any \(v_places\)/);
    expect(cascade).toMatch(/inventory_counts c where c\.organization_id = p_org/);
    expect(cascade).toMatch(/i\.photo_path like p_org::text/);
  });

  it("удаление компании целиком уносит её депо в той же операции (спек § 4 «как было»)", () => {
    const head = cascade.search(/if v_parent is null and exists \(select 1 from public\.organizations o where o\.parent_id = p_org\)/);
    expect(head, "нет ветки «голова с депо»").toBeGreaterThan(0);
    const branch = cascade.slice(head);
    expect(branch.indexOf("delete from public.inventory_items")).toBeGreaterThan(0);
    expect(branch.indexOf("delete from public.organizations o where o.parent_id = p_org")).toBeGreaterThan(
      branch.indexOf("delete from public.inventory_places"),
    );
    // Флаг каскада стоит до ветки: стражи журналов пропускают удаление.
    expect(cascade.indexOf("set_config('kepwise.org_delete', 'on', true)")).toBeLessThan(head);
  });

  it("240: аннулирование при повторе файла не трогает пересчёт фирмы", () => {
    const f240 = readFileSync(`${MIGRATIONS}/${files.find((f) => /_240_/.test(f))}`, "utf8").replace(/--[^\n]*/g, "");
    const step = f240.slice(0, f240.indexOf("insert into public.audit_log"));
    expect(step).toMatch(/where c\.status in \('counting', 'review'\)\s+and not c\.company_wide/);
    expect(step.indexOf("add column if not exists company_wide")).toBeLessThan(step.indexOf("with open_counts"));
  });

  it("вставка вещи берёт разделяемый замок фирмы, как перемещение и восстановление (гонка со стартом)", () => {
    const body = functionBody("inventory_items_count_lock");
    const lock = body.search(/pg_advisory_xact_lock_shared\(hashtextextended\('inventory_counts:' \|\| new\.organization_id::text, 0\)\)/);
    expect(lock, "нет разделяемого замка фирмы").toBeGreaterThan(0);
    expect(lock).toBeLessThan(body.indexOf("from public.inventory_places p"));
  });
});
