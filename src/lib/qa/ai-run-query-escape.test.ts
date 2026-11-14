// Сторож 239: запрос ассистента не должен снова пропускать юникод-экранирование.
//
// 08.10 финальное ревью «Связанных фирм» нашло: `U&"!0073et_config" UESCAPE '!'`
// проходил текстовый фильтр `ai.run_query`, и через подмену `request.jwt.claims`
// витрины `ai.*` отдавали данные чужой фирмы. Ошибка тихая: ни сборка, ни экран её
// не покажут — следующая правка функции «по телу из 112» вернёт дыру молча.
// Поэтому последняя редакция `ai.run_query` обязана держать оба слоя 239.

import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const DIR = "supabase/migrations";
const files = readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();

function lastRunQuery(): string {
  let found = "";
  const head = /create\s+or\s+replace\s+function\s+ai\.run_query\s*\(/gi;
  for (const f of files) {
    const sql = readFileSync(join(DIR, f), "utf8").replace(/--[^\n]*/g, "");
    for (const m of sql.matchAll(head)) {
      const rest = sql.slice(m.index);
      const end = rest.indexOf("$$;", rest.indexOf("$$") + 2);
      found = rest.slice(0, end + 3);
    }
  }
  return found;
}

describe("ai.run_query держит фикс 239", () => {
  const body = lastRunQuery();
  it("последняя редакция найдена", () => {
    expect(body.length).toBeGreaterThan(100);
  });
  it("отклоняет юникод-экранирование и исполнение SQL из строки", () => {
    expect(body).toMatch(/uescape/i);
    expect(body).toMatch(/\\mu&/i);
    expect(body).toMatch(/_to_xml/);
    expect(body).toMatch(/ts_stat/);
  });
  it("не даёт читать настройки и прятать имена за комментарием", () => {
    expect(body).toMatch(/current_setting\|/);
    expect(body).toMatch(/\/\\\*/);
  });
  it("сверяет ЯВНЫЙ список настроек до и после запроса", () => {
    // pg_settings пользовательских переменных не показывает — сверка по нему пуста.
    expect(body).not.toMatch(/from\s+pg_settings/i);
    expect(body).toMatch(/query_changed_settings/);
    for (const name of ["request.jwt.claims", "request.jwt.claim.sub", "kepwise.company_transfer", "kepwise.org_delete", "kepwise.inventory_rpc"]) {
      expect(body).toContain(`'${name}'`);
    }
  });
  // 249 (раунд 4). `ai.require_org` вписывает в отказ свой аргумент, а отказ гейта уходит
  // из функции дословно: вызов помощника из запроса человека выносил закодированное
  // значение строки целиком. Два замка, оба обязаны пережить пересоздание функции.
  it("запрос человека не вызывает функций слоя: по префиксу ai, по именам помощников и по каталогу", () => {
    expect(body).toContain("\\mai\\s*\\.\\s*[a-z_0-9]+\\s*\\(");
    for (const name of [
      "require_org",
      "member_of",
      "member_has_module",
      "can",
      "can_see_employee",
      "can_see_vehicle",
      "org_today",
      "qualified_names_ok",
      "run_query",
    ]) {
      expect(body, `помощник ${name} не в списке v_helpers`).toContain(`'${name}'`);
    }
    expect(body).toMatch(/array_to_string\(v_helpers, '\|'\)/);
    // Любая функция схем ai и public — по каталогу, без правки списка.
    expect(body).toMatch(/pg_catalog\.pg_proc/);
    expect(body).toMatch(/n\.nspname in \('ai', 'public'\)/);
  });
  it("дословно уходит отказ только с ключом модуля из закрытого списка, а не по шаблону", () => {
    expect(body).toMatch(/substr\(v_msg, 18\) = any \(v_modules\)/);
    expect(body, "шаблон вместо списка — канал для значения строки").not.toMatch(/v_msg\s*~/);
    // Ошибка исполнения любого класса — постоянным текстом; разбор — отдельной фазой.
    expect(body).toMatch(/when others then/);
    expect(body).toContain("'ai_query_failed'");
    expect(body).toMatch(/'prepare kepwise_ai_probe as '/);
  });
  it("любая двойная кавычка или доллар в запросе — отказ, и правила идут по обоим текстам (раунд 5)", () => {
    // Склейка имени в кавычках с соседним токеном теряла границу слова после снятия кавычек.
    expect(body).toMatch(/position\('"' in v_sql\)/);
    expect(body).toMatch(/position\('\$' in v_sql\)/);
    expect(body).toMatch(/v_words\s*:=\s*replace\(v_sql, '"', ' '\)/);
    // Второй проход v_words хотя бы у правил границы слова и у каталога функций.
    expect((body.match(/v_words ~\*/g) ?? []).length).toBeGreaterThanOrEqual(4);
  });
  it("список модулей в функции равен множеству require_org('<ключ>') во вью ai.*", () => {
    const keys = new Set<string>();
    for (const f of files) {
      const sql = readFileSync(join(DIR, f), "utf8").replace(/--[^\n]*/g, "");
      for (const m of sql.matchAll(/\brequire_org\s*\(\s*'([a-z_]+)'/g)) keys.add(m[1]);
    }
    const mArr = body.match(/v_modules\s+constant\s+text\[\]\s*:=\s*array\[([^\]]*)\]/s);
    expect(mArr, "в функции нет v_modules").toBeTruthy();
    const listed = new Set([...mArr![1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]));
    const missing = [...keys].filter((k) => !listed.has(k)).sort();
    const extra = [...listed].filter((k) => !keys.has(k)).sort();
    expect(missing, `ключ require_org есть во вью, но не в v_modules: ${missing.join(", ")}`).toEqual([]);
    expect(extra, `v_modules шире, чем реально зовут вью: ${extra.join(", ")}`).toEqual([]);
  });
  it("в списке — каждый флаг kepwise.*, который ставит база", () => {
    const flags = new Set<string>();
    for (const f of files) {
      const sql = readFileSync(join(DIR, f), "utf8");
      for (const m of sql.matchAll(/set_config\('(kepwise\.[a-z_]+)'/g)) flags.add(m[1]);
    }
    const missing = [...flags].filter((name) => !body.includes(`'${name}'`));
    expect(missing).toEqual([]);
  });
});

// Сторож 288 (проверка безопасности 12.11.2026, решение владельца 13.11).
//
// Три замка стоят в базе, а не только в приложении: функция выдана каждому вошедшему и
// зовётся напрямую через API, мимо экрана. Каждый из них теряется молча при следующем
// пересоздании функции «по телу из 279» или вью «по телу из 285» — ни сборка, ни экран
// этого не покажут.
describe("ai.run_query держит замки 288", () => {
  const body = lastRunQuery();
  const all = files.map((f) => readFileSync(join(DIR, f), "utf8").replace(/--[^\n]*/g, "")).join("\n");

  it("выключатель ИИ фирмы и запрет ИИ человеку проверяются в самой функции", () => {
    expect(body).toMatch(/if not ai\.ai_allowed\(p_org\) then\s+raise exception 'ai_disabled'/);
    expect(body, "помощник ai_allowed не в списке v_helpers").toContain("'ai_allowed'");
  });

  it("генераторы строк и рекурсия отклоняются по обоим текстам", () => {
    for (const text of ["v_probe", "v_words"]) {
      expect(body).toContain(`${text} ~* '(generate_series|generate_subscripts|\\mrecursive\\M)'`);
    }
  });

  it("рабочий предел времени стоит настройкой обёртки, которую зовёт API", () => {
    // set_config внутри функции на идущий оператор не действует: таймер взводится до входа.
    // PostgREST переносит настройку функции в транзакцию до вызова (db-hoisted-tx-settings).
    expect(all).toMatch(/alter function public\.ai_run_query\(text, uuid, int\) set statement_timeout = '4s'/);
    // Пересоздание обёртки сбросило бы настройку: после 288 её не пересоздают без неё.
    const creates = [...all.matchAll(/create\s+(?:or\s+replace\s+)?function\s+public\.ai_run_query\s*\(/gi)];
    const last = creates.length ? creates[creates.length - 1].index : -1;
    expect(last, "обёртка public.ai_run_query не найдена").toBeGreaterThan(-1);
    const lastAlter = all.lastIndexOf("alter function public.ai_run_query(text, uuid, int) set statement_timeout");
    expect(lastAlter, "обёртку пересоздали после 288 и потеряли предел времени").toBeGreaterThan(last);
  });
});

describe("ai.absences держит границу больничных (288)", () => {
  function lastAbsences(): string {
    let found = "";
    for (const f of files) {
      const sql = readFileSync(join(DIR, f), "utf8").replace(/--[^\n]*/g, "");
      for (const m of sql.matchAll(/create\s+or\s+replace\s+view\s+ai\.absences\b/gi)) {
        const rest = sql.slice(m.index);
        found = rest.slice(0, rest.indexOf(";") + 1);
      }
    }
    return found;
  }
  const view = lastAbsences();
  const sick = view.slice(view.indexOf("'sick'::text"));

  it("последняя редакция найдена и закрыта барьером", () => {
    expect(sick.length).toBeGreaterThan(100);
    expect(view).toMatch(/security_barrier\s*=\s*true/);
    expect(view).toMatch(/ai\.require_org\('scheduling'\)/);
  });

  it("прошлые больничные — только праву «Персонал» и не глубже прошлого календарного года", () => {
    expect(sick).toMatch(/coalesce\(s\.ends_on, ai\.org_today\(\)\) >= ai\.org_today\(\)\s+or \(\s+\(select ai\.can\('hr'\)\)\s+and s\.ends_on >= make_date\(extract\(year from ai\.org_today\(\)\)::int - 1, 1, 1\)/);
  });

  it("аккаунт платформы больничных не видит вовсе, причина и скан в витрину не попадают", () => {
    expect(sick).toMatch(/and not public\.is_platform_admin\(\)/);
    for (const column of ["note", "certificate_path", "no_certificate_reason", "no_certificate_note"]) {
      expect(view, `колонка ${column} больничного попала в витрину`).not.toMatch(new RegExp(`\\bs\\.${column}\\b`));
    }
  });
});
