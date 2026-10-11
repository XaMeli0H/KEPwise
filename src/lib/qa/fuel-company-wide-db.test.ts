// Сторож: топливо одно на фирму (230/231) — по тексту миграций, без поднятой базы.
//
// Восемь таблиц данных топлива живут в головной организации, права — уровня компании
// (`fuel_read_company_ids` / `fuel_edit_company_ids`), а триггер `fuel_data_head_only`
// громко отказывает строке с id депо. Ошибка здесь тихая: новая политика по образцу
// старых (`module_org_ids('fuel')`) снова спрячет общее топливо от человека депо, а
// пропавший триггер вернёт «невидимые» заправки в депо — ни сборка, ни экран этого
// сразу не покажут. Исполнением это проверено локально при выпуске 230.

import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_AUDIT_SETTINGS } from "@/lib/fuel-audit/audit-settings";

const DIR = "supabase/migrations";
const files = readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();
const sqlOf = (f: string) => readFileSync(join(DIR, f), "utf8").replace(/--[^\n]*/g, "");

const FUEL_DATA = [
  "fuel_statements",
  "fuel_transactions",
  "fuel_invoices",
  "fuel_invoice_parts",
  "fuel_prices",
  "fuel_stations",
  "fuel_audit_findings",
  "fuel_audit_settings",
  // Журнал месяцев аудита: девятая таблица данных топлива, те же правила (голова, права компании).
  "fuel_audit_month_events",
];

/** Последняя редакция каждой политики таблицы: имя → текст create policy. */
function lastPolicies(table: string): Map<string, string> {
  const out = new Map<string, string>();
  const re = new RegExp(String.raw`create policy "([^"]+)"\s+on public\.${table}\b[\s\S]*?;`, "gi");
  const dropRe = new RegExp(String.raw`drop policy (?:if exists )?"([^"]+)" on public\.${table}\b`, "gi");
  for (const f of files) {
    const sql = sqlOf(f);
    const events: Array<{ at: number; run: () => void }> = [];
    for (const m of sql.matchAll(dropRe)) events.push({ at: m.index!, run: () => out.delete(m[1]) });
    for (const m of sql.matchAll(re)) events.push({ at: m.index!, run: () => out.set(m[1], m[0]) });
    events.sort((a, b) => a.at - b.at).forEach((e) => e.run());
  }
  return out;
}

function lastDefinition(name: string): string | null {
  const head = new RegExp(`create\\s+or\\s+replace\\s+function\\s+public\\.${name}\\s*\\(`, "gi");
  let found: string | null = null;
  for (const f of files) {
    const sql = sqlOf(f);
    for (const m of sql.matchAll(head)) {
      const rest = sql.slice(m.index);
      const end = /^\s*\$[a-z_]*\$\s*;/im.exec(rest.slice(1));
      found = end ? rest.slice(0, end.index + 1) : rest;
    }
  }
  return found;
}

describe("топливо одно на фирму (230)", () => {
  it("каждая политика таблиц данных топлива пускает по правам компании, а не локации", () => {
    const bad: string[] = [];
    for (const t of FUEL_DATA) {
      const pols = lastPolicies(t);
      if (pols.size === 0) bad.push(`${t}: политик нет`);
      for (const [name, text] of pols) {
        if (!/fuel_(read|edit)_company_ids\(\)/.test(text) || /module_org_ids|edit_org_ids|member_org_ids/.test(text)) {
          bad.push(`${t}: «${name}»`);
        }
      }
    }
    expect(
      bad,
      `Политика данных топлива снова смотрит на локацию: человек депо перестанет видеть общее\n` +
        `топливо фирмы. Чтение — fuel_read_company_ids(), запись — fuel_edit_company_ids() (230).\n${bad.join("\n")}`,
    ).toEqual([]);
  });

  it("у находок нет insert-политики, у слагаемых счёта — только чтение", () => {
    expect([...lastPolicies("fuel_audit_findings").values()].some((p) => /for insert/i.test(p))).toBe(false);
    expect([...lastPolicies("fuel_invoice_parts").values()].every((p) => /for select/i.test(p))).toBe(true);
  });

  it("триггер «только голова» стоит на всех таблицах данных топлива", () => {
    const all = files.map(sqlOf).join("\n");
    const missing = FUEL_DATA.filter(
      (t) =>
        !new RegExp(
          String.raw`create trigger fuel_data_head_only before insert or update of organization_id on public\.${t}\b`,
          "i",
        ).test(all),
    );
    expect(missing, "Без триггера забытый fuelOrgId пишет топливо в депо, где его никто не увидит").toEqual([]);
    expect(lastDefinition("fuel_data_head_only")).toMatch(/parent_id is not null/);
  });

  it("функции записи спрашивают право на компанию", () => {
    for (const fn of ["recalc_fuel_invoice", "apply_fuel_invoice_totals", "delete_fuel_invoice", "delete_fuel_statement"]) {
      const body = lastDefinition(fn) ?? "";
      expect(body, fn).toContain("fuel_edit_company_ids()");
      expect(body, fn).not.toMatch(/current_user_can_edit_module\(v_org,\s*'fuel'\)/);
    }
  });
});

describe("станции без дублей (231)", () => {
  it("страж заправок открывает только station_id и только под флагом слияния", () => {
    const body = lastDefinition("fuel_transactions_guard_update") ?? "";
    expect(body).toMatch(/new\.station_id is distinct from old\.station_id\s+and current_setting\('kepwise\.fuel_station_merge', true\) is distinct from 'on'/);
    for (const col of ["organization_id", "statement_id", "card_number_raw", "occurred_local", "liters", "pump_amount_gross", "created_at"]) {
      expect(body, col).toContain(`new.${col} is distinct from old.${col}`);
    }
  });

  it("флаг слияния ставит только fuel_merge_stations и снимает за собой", () => {
    const setters = files.filter((f) => /set_config\('kepwise\.fuel_station_merge', 'on'/.test(sqlOf(f)));
    expect(setters.every((f) => /_231_/.test(f))).toBe(true);
    const body = lastDefinition("fuel_merge_stations") ?? "";
    expect(body).toContain("set_config('kepwise.fuel_station_merge', 'off', true)");
    expect(body).toContain("fuel_edit_company_ids()");
  });
});

// Аудит по месяцам (спек docs/superpowers/specs/2026-10-11-fuel-month-audit-design.md,
// § 3.2, 3.3, 3.6). Файл ищем по имени, а не по номеру: номер миграции назначается при выпуске.
describe("аудит топлива по месяцам: журнал, снимок решения, откат файла", () => {
  const file = files.find((f) => f.endsWith("_fuel_audit_months.sql"));
  const sql = file ? sqlOf(file) : "";
  const policies = lastPolicies("fuel_audit_month_events");

  it("миграция есть", () => {
    expect(file, "нет файла *_fuel_audit_months.sql").toBeDefined();
  });

  it("журнал — только добавление: чтение и вставка, правки и удаления нет ни правом, ни политикой", () => {
    const kinds = [...policies.values()].map((p) => /for (\w+)/i.exec(p)?.[1].toLowerCase()).sort();
    expect(kinds).toEqual(["insert", "select"]);
    expect(sql).toMatch(/revoke update, delete on public\.fuel_audit_month_events from authenticated, anon/i);
    // Удаление фирмы уносит журнал внешним ключом; на машину ключа нет намеренно (§ 3.3).
    expect(sql).toMatch(/organization_id uuid not null references public\.organizations \(id\) on delete cascade/i);
    expect(sql).not.toMatch(/vehicle_id uuid[^,\n]*references/i);
  });

  it("время события ставит база, а не клиент: на его порядке держится статус месяца", () => {
    const body = lastDefinition("fuel_audit_month_events_stamp") ?? "";
    expect(body).toContain("new.created_at := clock_timestamp()");
    expect(body).toMatch(/security definer set search_path = public, pg_temp/);
    // Имя автора — из профиля того, чей actor_id, поверх присланного; у системного события ключ снят.
    expect(body).toContain("if new.actor_id is not null then");
    expect(body.replace(/\s+/g, " ")).toContain(
      "new.details := coalesce(new.details, '{}'::jsonb) || jsonb_build_object('actor_name', coalesce((select p.full_name from public.profiles p where p.id = new.actor_id), ''));");
    expect(body).toContain("new.details := coalesce(new.details, '{}'::jsonb) - 'actor_name';");
    // Мимо RLS читается одна колонка одной таблицы.
    expect(body.match(/\bfrom public\.\w+/g)).toEqual(["from public.profiles"]);
    // Приложение ключ не пишет: единственный автор имени — база.
    expect(readFileSync("src/lib/fuel-audit/month-journal-server.ts", "utf8")).not.toMatch(/actor_name\s*:/);
    expect(sql).toMatch(/create trigger fuel_audit_month_events_stamp before insert on public\.fuel_audit_month_events/i);
    expect(sql).toMatch(/revoke all on function public\.fuel_audit_month_events_stamp\(\) from public, anon, authenticated/i);
  });

  it("человек пишет в журнал только от своего имени и только ручные причины", () => {
    const insert = [...policies.values()].find((p) => /for insert/i.test(p)) ?? "";
    expect(insert).toContain("fuel_edit_company_ids()");
    expect(insert).toContain("public.verified_uid()");
    expect(insert).not.toContain("auth.uid()");
    expect(insert).toMatch(/reason_code in \('manual',\s*'verdict_returned'\)/);
  });

  it("шесть видов событий, месяц — первое число", () => {
    for (const kind of ["closed", "reopened", "vehicle_excluded", "vehicle_included", "half_accepted", "half_unaccepted"]) {
      expect(sql, kind).toContain(`'${kind}'`);
    }
    expect(sql).toMatch(/extract\(day from month\) = 1/);
    expect(sql).toMatch(/audit_start_month is null or extract\(day from audit_start_month\) = 1/);
    // Отметка смены порогов — без умолчания: у существующих строк пороги «не меняли».
    expect(sql).toMatch(/add column if not exists thresholds_changed_at timestamptz;/);
  });

  it("отметку смены порогов ставит база: присланное значение не читается, служебный ключ не исключение", () => {
    const body = lastDefinition("fuel_audit_settings_stamp_thresholds") ?? "";
    expect(body).toMatch(/set search_path = public/);
    // Все тринадцать колонок-порогов — по обе стороны сравнения (те же, что в thresholdsChanged).
    for (const column of [
      "a1_hours", "a2_tank_percent", "a3_min_liters", "a6_from", "a6_to", "work_days", "plausible_min", "plausible_max",
      "norm_tolerance_percent", "p_min_days", "p_min_km", "km_tolerance_percent", "group_min_size",
    ]) {
      expect(body, column).toContain(`new.${column}`);
      expect(body, column).toContain(`old.${column}`);
    }
    // Месяц начала и «счета сверяем» отметку не двигают. Вес в рейтинге — тоже: рейтинга на
    // экране нет, и правка веса не должна замораживать закрытые месяцы.
    expect(body).not.toMatch(/(new|old)\.(audit_start_month|reconcile_invoices)/);
    expect(body).not.toContain("rule_weights");
    expect(body).toContain("new.thresholds_changed_at := clock_timestamp();");
    expect(body).toContain("new.thresholds_changed_at := old.thresholds_changed_at;");
    // Присланное значение не читается ни в одной ветке: справа от присваивания его нет.
    expect(body).not.toMatch(/new\.thresholds_changed_at\s+is\b/);
    expect(body.match(/new\.thresholds_changed_at/g)?.length).toBe(3);
    // Вставка сравнивает пороги с умолчаниями схемы (158) — они же умолчания кода.
    const d = DEFAULT_AUDIT_SETTINGS;
    const defaults = `row(${d.a1Hours}, ${d.a2TankPercent}, ${d.a3MinLiters}::numeric, time '${d.a6From}', time '${d.a6To}', '{${d.workDays.join(",")}}'::integer[],`
      + ` ${d.plausibleMin}::numeric, ${d.plausibleMax}::numeric, ${d.normTolerancePercent}, ${d.pMinDays}, ${d.pMinKm},`
      + ` ${d.kmTolerancePercent}, ${d.groupMinSize})`;
    expect(body.replace(/\s+/g, " ")).toContain(defaults);
    expect(body).toMatch(/then clock_timestamp\(\) else null end;/);
    // Рабочие дни — множеством: отсортированный массив по обе стороны в обеих ветках.
    expect(body).toContain("v_new_days integer[] := (select array_agg(d order by d) from unnest(new.work_days) as d);");
    expect(body).toContain("v_old_days := (select array_agg(d order by d) from unnest(old.work_days) as d);");
    expect(body.match(/v_new_days,/g)?.length).toBe(2);
    expect(body.match(/v_old_days,/g)?.length).toBe(1);
    // Ни роли, ни JWT триггер не спрашивает: прямой PATCH и служебный ключ идут тем же путём.
    expect(body).not.toMatch(/service_role|request\.jwt|auth\.uid|now\(\)/);
    expect(sql).toMatch(/create trigger fuel_audit_settings_stamp_thresholds before insert or update on public\.fuel_audit_settings/i);
    expect(sql).toMatch(/revoke all on function public\.fuel_audit_settings_stamp_thresholds\(\) from public, anon, authenticated/i);
    // Приложение колонку не шлёт никогда — ни при правке, ни при первом сохранении.
    const action = readFileSync("src/lib/actions/fuel-audit.ts", "utf8");
    expect(action).not.toMatch(/thresholds_changed_at\s*:/);
  });

  it("details журнала — всегда объект: массив или скаляр база не примет", () => {
    expect(sql).toMatch(/constraint fuel_audit_month_events_details_object check \(jsonb_typeof\(details\) = 'object'\)/i);
    expect(sql).toMatch(/drop constraint if exists fuel_audit_month_events_details_object/i);
  });

  it("код verdict_returned — только у «открыт снова»", () => {
    expect(sql).toMatch(/constraint fuel_audit_month_events_verdict_returned check \(\s*reason_code <> 'verdict_returned' or kind = 'reopened'\)/i);
    expect(sql).toMatch(/drop constraint if exists fuel_audit_month_events_verdict_returned/i);
  });

  it("системное «открыт снова» пишет только служебный ключ, под блокировкой месяца", () => {
    const body = lastDefinition("fuel_month_reopen") ?? "";
    // Коды человека системному событию запрещены тем же отказом, что и пустой код.
    expect(body).toMatch(/or btrim\(p_code\) in \('manual', 'verdict_returned'\) then\s+raise exception 'bad_request'/);
    expect(body).toMatch(/security definer/i);
    expect(body).toContain("pg_advisory_xact_lock(hashtextextended('fuel_month:' || p_org::text || ':' || p_month::text, 0))");
    expect(body).toMatch(/kind in \('closed',\s*'reopened'\)/);
    expect(sql).toMatch(/revoke all on function public\.fuel_month_reopen\(uuid, date, text, jsonb\) from public, anon, authenticated/i);
    expect(sql).toMatch(/grant execute on function public\.fuel_month_reopen\(uuid, date, text, jsonb\) to service_role/i);
  });

  it("хвост журнала пробега для загрузчика месяцев — только служебному ключу, без аннулированных", () => {
    const body = lastDefinition("fuel_month_odometer_tail") ?? "";
    expect(body).toMatch(/security invoker/i);
    expect(body.match(/e\.voided_at is null/g)?.length).toBe(3);
    expect(sql).toMatch(/revoke all on function public\.fuel_month_odometer_tail\(uuid\[\], uuid\[\]\) from public, anon, authenticated/i);
    expect(sql).toMatch(/grant execute on function public\.fuel_month_odometer_tail\(uuid\[\], uuid\[\]\) to service_role/i);
  });

  it("статус находки: шесть значений — старые читаются, пока код не переехал (§ 3.6, шаг 1)", () => {
    const check = /constraint fuel_audit_findings_status_check\s+check \(status in \(([^)]*)\)\)/i.exec(sql)?.[1] ?? "";
    const values = [...check.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).sort();
    expect(values).toEqual(["checked", "explained", "ok", "open", "violation", "wrong_vehicle"]);
    // Статусы шаг 1 не трогает: перевод checked/explained → ok — следующим релизом.
    expect(sql).not.toMatch(/set\s+status\s*=/i);
    // Старым решениям снимок — нынешние details, заполненное не переписывается.
    expect(sql).toMatch(/update public\.fuel_audit_findings\s+set decided_details = details\s+where status <> 'open' and decided_details is null/i);
  });

  it("страж находок: снимок решения ведёт база, прежние запреты на месте", () => {
    const body = lastDefinition("fuel_audit_findings_guard_update") ?? "";
    expect(file && body ? sql.includes(body.slice(0, 200)) : false, "страж переопределён не в этой миграции").toBe(true);
    // Прежнее поведение (158/170) — слово в слово.
    for (const code of ["fuel_audit_finding_immutable", "fuel_audit_finding_recompute_only", "fuel_audit_finding_status_author"]) {
      expect(body, code).toContain(code);
    }
    expect(body).toContain("v_fk_unlink");
    expect(body).toContain("row(new.details, new.severity, new.last_seen_at, new.resolved_gone)");
    expect(body).toContain("new.status_by is distinct from (select auth.uid())");
    // Человек снимок не пишет; решение копирует details, возврат в open — очищает.
    expect(body).toContain("new.decided_details is distinct from old.decided_details");
    expect(body).toMatch(/new\.decided_details := case when new\.status = 'open' then null else old\.details end/);
  });

  it("файл с вынесенными решениями не откатывается — по любому решению, не только старым", () => {
    for (const fn of ["delete_fuel_statement", "delete_fuel_invoice"]) {
      const body = lastDefinition(fn) ?? "";
      expect(body, fn).toContain("f.status <> 'open'");
      expect(body, fn).not.toMatch(/f\.status in \('checked',\s*'explained'\)/);
      expect(body, fn).toContain("statement_has_reviewed_findings");
    }
  });
});
