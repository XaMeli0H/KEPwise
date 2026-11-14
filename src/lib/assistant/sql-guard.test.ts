import { describe, expect, it } from "vitest";
import { checkQuery, redactSqlLiterals } from "./sql-guard";

// Все существующие витрины схемы `ai` (в задаче их девятнадцать — здесь хватает
// пяти: проверяется логика шлюза, а не полнота каталога).
const KNOWN = new Map<string, string>([
  ["ai.fuel", "fuel"],
  ["ai.vehicles", "fleet"],
  ["ai.employees", "hr"],
  ["ai.policies", "insurance"],
  ["ai.premiums", "insurance"],
]);

// Пользователь без «Страховок» и без «Кадров»: типичный механик.
const ALLOWED = new Map<string, string>([
  ["ai.fuel", "fuel"],
  ["ai.vehicles", "fleet"],
]);

const check = (sql: string) => checkQuery(sql, ALLOWED, KNOWN);

/** Ошибку разворачиваем явно: `ok: true` в этом месте — уже провал теста. */
function errorOf(sql: string) {
  const r = check(sql);
  if (r.ok) throw new Error(`запрос прошёл шлюз, хотя не должен был: ${sql}`);
  return r.error;
}

function relationsOf(sql: string) {
  const r = check(sql);
  if (!r.ok) throw new Error(`шлюз отверг допустимый запрос: ${JSON.stringify(r.error)}`);
  return r.relations;
}

describe("checkQuery: что пропускаем", () => {
  it("пропускает одиночный select к открытой витрине и называет её", () => {
    expect(relationsOf("select plate_number from ai.vehicles")).toEqual(["ai.vehicles"]);
  });

  it("пропускает with … select, а имя CTE не считает таблицей", () => {
    expect(
      relationsOf(
        "with recent as (select liters, month from ai.fuel where month > '2026-01-01') select sum(liters) from recent",
      ),
    ).toEqual(["ai.fuel"]);
  });

  it("не зависит от регистра", () => {
    expect(relationsOf("SELECT Plate_Number FROM AI.VEHICLES")).toEqual(["ai.vehicles"]);
  });

  it("допускает точку с запятой в самом конце", () => {
    expect(relationsOf("select 1 from ai.fuel;  \n")).toEqual(["ai.fuel"]);
  });

  it("пропускает запрос без таблиц вообще (проверка связи)", () => {
    expect(relationsOf("select 1 as x")).toEqual([]);
  });

  it("возвращает обе витрины при соединении", () => {
    expect(
      relationsOf(
        "select v.plate_number, f.l_per_100km from ai.fuel f join ai.vehicles v on v.plate_number = f.plate_number",
      ),
    ).toEqual(["ai.fuel", "ai.vehicles"]);
  });

  it("не считает подзапрос отношением", () => {
    expect(
      relationsOf("select * from (select plate_number, liters from ai.fuel) t where t.liters > 100"),
    ).toEqual(["ai.fuel"]);
  });

  it("длина ровно 4000 символов ещё проходит", () => {
    const sql = "select 1 as x".padEnd(4000, " ");
    expect(sql.length).toBe(4000);
    expect(check(sql).ok).toBe(true);
  });
});

describe("checkQuery: литералы и комментарии не дают ложных срабатываний", () => {
  it("запрещённое слово внутри строкового литерала — не запрещённое слово", () => {
    expect(relationsOf("select 'drop table x' as t from ai.fuel")).toEqual(["ai.fuel"]);
  });

  it("запрещённое слово в комментарии -- не считается", () => {
    expect(relationsOf("select liters from ai.fuel -- drop table x")).toEqual(["ai.fuel"]);
  });

  it("запрещённое слово в блочном комментарии не считается", () => {
    expect(relationsOf("select /* delete всё лишнее */ liters from ai.fuel")).toEqual(["ai.fuel"]);
  });

  it("долларовые кавычки больше не проходят вовсе: знак $ база отвергает в любом месте текста (249)", () => {
    expect(errorOf("select $$drop table x$$ as t from ai.fuel")).toEqual({ kind: "forbidden_character", char: "$" });
  });

  it("удвоенная кавычка внутри литерала не обрывает разбор", () => {
    expect(relationsOf("select 'it''s fine' as t from ai.fuel")).toEqual(["ai.fuel"]);
  });
});

describe("checkQuery: спрятанное за литералом и комментарием не проскакивает", () => {
  it("'--' внутри литерала не съедает хвост запроса", () => {
    // Наивный порядок «сначала комментарии, потом литералы» увидит здесь `--`
    // и выбросит остаток строки вместе с обращением к чужой таблице.
    expect(
      errorOf("select 1 from ai.fuel where note = '--' union all select 1 from public.employees"),
    ).toEqual({ kind: "unknown_relation", relation: "public.employees" });
  });

  it("кавычка внутри блочного комментария не съедает хвост запроса", () => {
    expect(errorOf("select 1 /* ' */ from public.employees")).toEqual({
      kind: "unknown_relation",
      relation: "public.employees",
    });
  });

  it("незакрытый литерал отвергается, а не проглатывает остаток", () => {
    expect(errorOf("select 1 from ai.fuel where note = 'хвост from public.employees").kind).toBe(
      "forbidden_keyword",
    );
  });

  it("незакрытый блочный комментарий отвергается", () => {
    expect(errorOf("select 1 from ai.fuel /* хвост").kind).toBe("forbidden_keyword");
  });
});

describe("checkQuery: одна инструкция", () => {
  it("точка с запятой в середине — две инструкции", () => {
    expect(errorOf("select 1 from ai.fuel; select 2 from ai.vehicles")).toEqual({
      kind: "multiple_statements",
    });
  });

  it("точка с запятой в середине ловится раньше запрещённых слов", () => {
    expect(errorOf("select 1 from ai.fuel; drop table public.employees")).toEqual({
      kind: "multiple_statements",
    });
  });

  it("точка с запятой внутри литерала инструкцию не делит", () => {
    expect(relationsOf("select ';' as t from ai.fuel")).toEqual(["ai.fuel"]);
  });
});

describe("checkQuery: только чтение", () => {
  it("запрос, не начинающийся с select или with, отвергается", () => {
    expect(errorOf("update ai.fuel set liters = 0")).toEqual({ kind: "not_select" });
  });

  it("пустой запрос отвергается", () => {
    expect(errorOf("   ")).toEqual({ kind: "not_select" });
  });

  it("ведущий комментарий не мешает распознать select", () => {
    expect(relationsOf("/* сколько литров */ select liters from ai.fuel")).toEqual(["ai.fuel"]);
  });

  const writes: Array<[string, string]> = [
    ["insert", "with w as (insert into public.employees values (1) returning 1) select * from w"],
    ["update", "with w as (update public.employees set full_name = 'x' returning 1) select * from w"],
    ["delete", "with w as (delete from public.employees returning 1) select * from w"],
  ];
  for (const [word, sql] of writes) {
    it(`пишущий CTE с ${word} отвергается`, () => {
      expect(errorOf(sql)).toEqual({ kind: "forbidden_keyword", word });
    });
  }

  const keywords = [
    "drop",
    "alter",
    "create",
    "grant",
    "revoke",
    "copy",
    "call",
    "do",
    "set",
    "truncate",
    "merge",
    "into",
    "table",
  ];
  for (const word of keywords) {
    it(`слово ${word} отвергается в любом регистре`, () => {
      const shouted = word.toUpperCase();
      expect(errorOf(`select ${shouted} from ai.fuel`)).toEqual({
        kind: "forbidden_keyword",
        word,
      });
    });
  }

  it("служебные вызовы pg_ отвергаются", () => {
    expect(errorOf("select 1 from ai.fuel where pg_sleep(10) is null")).toEqual({
      kind: "forbidden_keyword",
      word: "pg_",
    });
  });

  it("information_schema отвергается", () => {
    expect(errorOf("select table_name from information_schema.tables")).toEqual({
      kind: "forbidden_keyword",
      word: "information_schema",
    });
  });

  it("dblink отвергается", () => {
    expect(errorOf("select * from dblink('host=evil', 'select 1') as t(x int)")).toEqual({
      kind: "forbidden_keyword",
      word: "dblink",
    });
  });

  it("set_config отвергается — подменой kepwise.ai_org читалась бы чужая организация", () => {
    expect(
      errorOf("select set_config('kepwise.ai_org', '00000000-0000-0000-0000-000000000000', false)"),
    ).toEqual({ kind: "forbidden_keyword", word: "set_config" });
  });

  it("обратный слэш отвергается", () => {
    expect(errorOf("select 1 from ai.fuel where x = e'\\x41'")).toEqual({
      kind: "forbidden_keyword",
      word: "\\",
    });
  });

  it("слова, в которые запрещённое входит как часть, не ложные срабатывания", () => {
    // created_at, updated_at, deleted_at, offset — обычные имена и ключевые слова
    expect(
      relationsOf("select created_at, updated_at from ai.fuel order by created_at offset 10"),
    ).toEqual(["ai.fuel"]);
  });
});

describe("checkQuery: отношения вне схемы ai", () => {
  it("таблица из public отвергается", () => {
    expect(errorOf("select * from public.employees")).toEqual({
      kind: "unknown_relation",
      relation: "public.employees",
    });
  });

  it("таблица без схемы отвергается", () => {
    expect(errorOf("select * from employees")).toEqual({
      kind: "unknown_relation",
      relation: "employees",
    });
  });

  it("несуществующая витрина схемы ai отвергается", () => {
    expect(errorOf("select * from ai.salaries")).toEqual({
      kind: "unknown_relation",
      relation: "ai.salaries",
    });
  });

  it("вторая таблица в списке через запятую не теряется", () => {
    expect(errorOf("select * from ai.fuel f, public.employees e where f.x = e.y")).toEqual({
      kind: "unknown_relation",
      relation: "public.employees",
    });
  });

  it("таблица в подзапросе не теряется", () => {
    expect(
      errorOf("select * from ai.fuel where plate_number in (select plate_number from public.vehicles)"),
    ).toEqual({ kind: "unknown_relation", relation: "public.vehicles" });
  });

  it("таблица за union не теряется", () => {
    expect(errorOf("select 1 from ai.fuel union all select 1 from public.employees")).toEqual({
      kind: "unknown_relation",
      relation: "public.employees",
    });
  });

  it("таблица после подзапроса в списке from не теряется", () => {
    expect(errorOf("select * from (select 1 as x) t, public.employees e")).toEqual({
      kind: "unknown_relation",
      relation: "public.employees",
    });
  });

  it("функция вместо таблицы отвергается", () => {
    expect(errorOf("select * from unnest(array[1, 2]) g").kind).toBe("unknown_relation");
  });

  // 288: генераторы строк и рекурсия — отказ словом, чтобы модель знала, что переписать.
  it("генератор строк отклоняется словом — и в from, и в списке выборки", () => {
    expect(errorOf("select * from generate_series(1, 10) g")).toEqual({
      kind: "forbidden_keyword",
      word: "generate_series",
    });
    expect(errorOf("select generate_series(1, 4000000000) as n from ai.fuel")).toEqual({
      kind: "forbidden_keyword",
      word: "generate_series",
    });
    expect(errorOf("select generate_subscripts(array[1, 2], 1) as n from ai.fuel")).toEqual({
      kind: "forbidden_keyword",
      word: "generate_subscripts",
    });
  });

  it("рекурсивный CTE отклоняется, обычный — нет", () => {
    expect(
      errorOf("with recursive t as (select 1 as n union all select n + 1 from t) select count(*) from t"),
    ).toEqual({ kind: "forbidden_keyword", word: "recursive" });
    expect(checkQuery("with recent as (select * from ai.fuel) select * from recent", ALLOWED, KNOWN).ok).toBe(true);
  });

  it("слово recursive внутри имени колонки и в строке запрос не ломает", () => {
    expect(checkQuery("select 1 as is_recursive_x from ai.fuel where 'recursive' = 'recursive'", ALLOWED, KNOWN).ok).toBe(true);
  });
});

describe("checkQuery: закрытые модули", () => {
  it("закрытая витрина даёт имя модуля, а не пустоту", () => {
    expect(errorOf("select * from ai.policies")).toEqual({
      kind: "module_forbidden",
      module: "insurance",
    });
  });

  it("закрытая витрина в соединении с открытой тоже даёт имя модуля", () => {
    expect(
      errorOf("select * from ai.vehicles v join ai.policies p on p.vehicle_id = v.id"),
    ).toEqual({ kind: "module_forbidden", module: "insurance" });
  });

  it("закрытая витрина в подзапросе не проскакивает", () => {
    expect(
      errorOf("select count(*) from ai.vehicles where id in (select vehicle_id from ai.policies)"),
    ).toEqual({ kind: "module_forbidden", module: "insurance" });
  });

  it("админу, у которого открыто всё, та же витрина доступна", () => {
    const r = checkQuery("select * from ai.policies", KNOWN, KNOWN);
    expect(r).toEqual({ ok: true, relations: ["ai.policies"] });
  });
});

describe("checkQuery: длина", () => {
  it("запрос длиннее 4000 символов отвергается", () => {
    const sql = `select ${"a".repeat(4000)} from ai.fuel`;
    expect(errorOf(sql)).toEqual({ kind: "too_long" });
  });
});

describe("checkQuery: обходные пути", () => {
  it("кавычки вокруг имени не прячут чужую таблицу: двойная кавычка — отказ ещё до разбора", () => {
    expect(errorOf('select * from "public"."employees"')).toEqual({ kind: "forbidden_character", char: '"' });
  });

  it("пробелы вокруг точки не превращают запрос в «без таблиц»", () => {
    // База такое имя поймёт, наш разбор — нет, поэтому отказ, а не пропуск.
    expect(errorOf("select * from ai . fuel").kind).toBe("unknown_relation");
  });

  it("форма table x в подзапросе отвергается", () => {
    expect(errorOf("select * from (table public.employees) t")).toEqual({
      kind: "forbidden_keyword",
      word: "table",
    });
  });

  it("вложенный блочный комментарий закрывается целиком", () => {
    expect(relationsOf("select 1 from ai.fuel /* a /* b */ всё ещё комментарий */ where 1 = 1")).toEqual([
      "ai.fuel",
    ]);
  });

  it("чужая таблица во втором CTE не теряется", () => {
    expect(
      errorOf("with a as (select 1 from ai.fuel), b as (select 1 from public.employees) select * from a, b"),
    ).toEqual({ kind: "unknown_relation", relation: "public.employees" });
  });

  it("чужая таблица в lateral-подзапросе не теряется", () => {
    expect(
      errorOf("select * from ai.fuel f join lateral (select 1 from public.employees) s on true"),
    ).toEqual({ kind: "unknown_relation", relation: "public.employees" });
  });

  it("закрытая витрина в order by не теряется", () => {
    expect(errorOf("select * from ai.fuel order by (select max(x) from ai.policies)")).toEqual({
      kind: "module_forbidden",
      module: "insurance",
    });
  });
});

describe("redactSqlLiterals — журнал не помнит, про кого спрашивали (02.10)", () => {
  it("строки заменяются, витрины и числа остаются", () => {
    expect(
      redactSqlLiterals("select * from ai.employees where full_name ilike '%Müller%' and licence_country = 'PL' limit 5"),
    ).toBe("select * from ai.employees where full_name ilike '…' and licence_country = '…' limit 5");
  });

  it("экранированная кавычка не рвёт литерал", () => {
    expect(redactSqlLiterals("select 1 where x = 'O''Brien' and y = 2")).toBe("select 1 where x = '…' and y = 2");
  });
});

// Шлюз базы (миграция 249) отвергает ЛЮБУЮ двойную кавычку и ЛЮБОЙ знак $ в тексте запроса
// голым `forbidden_keyword`. Модель привыкла к псевдонимам в кавычках (`as "Kosten gesamt"`) —
// без своего отказа с понятной причиной она три раза подряд получила бы одно слово и сдалась.
describe("checkQuery: двойные кавычки и знак $ — отказ до базы, с отдельным видом ошибки", () => {
  it("псевдоним в двойных кавычках", () => {
    expect(errorOf('select sum(liters) as "Liter gesamt" from ai.fuel')).toEqual({
      kind: "forbidden_character",
      char: '"',
    });
  });

  it("имя колонки в двойных кавычках", () => {
    expect(errorOf('select "liters" from ai.fuel')).toEqual({ kind: "forbidden_character", char: '"' });
  });

  it("плейсхолдер $1 и долларовые кавычки с меткой", () => {
    expect(errorOf("select liters from ai.fuel where liters > $1")).toEqual({ kind: "forbidden_character", char: "$" });
    expect(errorOf("select $q$x$q$ from ai.fuel")).toEqual({ kind: "forbidden_character", char: "$" });
  });

  it("внутри строки в одинарных кавычках и внутри комментария — тоже отказ: база смотрит на весь текст", () => {
    expect(errorOf("select liters from ai.fuel where station = 'Shell \"Nord\"'")).toEqual({
      kind: "forbidden_character",
      char: '"',
    });
    expect(errorOf("select liters from ai.fuel where station like '%$%'")).toEqual({
      kind: "forbidden_character",
      char: "$",
    });
    expect(errorOf('select liters from ai.fuel -- "хвост"')).toEqual({ kind: "forbidden_character", char: '"' });
  });

  it("причина по символу важнее закрытого раздела: модель сначала должна переписать запрос", () => {
    expect(errorOf('select * from "ai"."policies"')).toEqual({ kind: "forbidden_character", char: '"' });
  });

  it("псевдоним латиницей без кавычек проходит, одинарные кавычки — обычный литерал", () => {
    expect(relationsOf("select sum(liters) as liter_gesamt from ai.fuel where station = 'Shell'")).toEqual(["ai.fuel"]);
  });

  it("слишком длинный запрос остаётся too_long, обратный слэш — прежним отказом", () => {
    expect(errorOf(`select "${"a".repeat(4000)}" from ai.fuel`)).toEqual({ kind: "too_long" });
    expect(errorOf('select \'a\\\\b\' as "x" from ai.fuel')).toEqual({ kind: "forbidden_keyword", word: "\\" });
  });
});
