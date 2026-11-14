// Шлюз исполнения запросов ассистента: единственная дверь, через которую модель
// обращается к данным организации. Чистая логика, без I/O — чтобы проверялась
// тестами, а не «на живой базе».
//
// Он не единственный замок, а первый из трёх (см. спецификацию
// `docs/superpowers/specs/2026-09-10-assistant-data-query-design.md`): за ним
// стоят фильтр по организации внутри самой витрины и `ai.require_module`,
// который бросает исключение при закрытом модуле. Но именно здесь отказ можно
// объяснить человеку по-русски — «нет доступа к разделу „Страховки“», — поэтому
// имя модуля из закрытой витрины возвращается наружу.
//
// Общий принцип разбора: любая непонятная конструкция — отказ. Ассистенту
// достаточно простых `select` по витринам; всё остальное он перепишет по
// сообщению об ошибке, а мы не платим за это риском утечки между модулями.

export type GuardError =
  | { kind: "not_select" }
  | { kind: "multiple_statements" }
  | { kind: "forbidden_keyword"; word: string }
  | { kind: "forbidden_character"; char: '"' | "$" }
  | { kind: "unknown_relation"; relation: string }
  | { kind: "module_forbidden"; module: string }
  | { kind: "too_long" };

export type GuardResult =
  | { ok: true; relations: string[] }
  | { ok: false; error: GuardError };

/**
 * Что сказать модели на `forbidden_character`. Постоянный текст: в нём нет ничего из запроса,
 * поэтому он одинаково годится и модели, и журналу.
 *
 * Шлюз базы (`ai.run_query`, миграция 249) отвергает любую двойную кавычку и любой знак $ в
 * тексте запроса — где бы они ни стояли, хоть в строке, хоть в комментарии. Отвечает он одним
 * словом `forbidden_keyword`, а модель привыкла писать псевдонимы в кавычках
 * (`as "Kosten gesamt"`): без причины она повторила бы ту же ошибку трижды и сдалась.
 */
export const FORBIDDEN_CHARACTER_HINT =
  "В запросе нельзя использовать двойные кавычки и знак $ — нигде, даже внутри строки в одинарных " +
  "кавычках и в комментарии. Не используй двойные кавычки и знак $; псевдонимы — латиницей в snake_case " +
  "без кавычек (as kosten_gesamt), имена колонок и витрин — как в списке, без кавычек; строки — в одинарных кавычках.";

/** Предел длины запроса. Всё осмысленное по нашим витринам укладывается втрое короче. */
const MAX_LENGTH = 4000;

/**
 * Слова, после которых запрос перестаёт быть чтением. Ищутся по границам слова,
 * иначе `created_at`, `updated_at` и `offset` ловились бы как `create`,
 * `update` и `set`.
 *
 * Порядок важен только для текста ошибки: возвращается первое совпавшее слово,
 * и для `insert into …` понятнее назвать `insert`, а не `into`.
 *
 * Сверх списка из спецификации добавлены:
 * - `truncate`, `merge` — те же изменения данных, просто реже вспоминаются;
 * - `into` — `select … into` в обычном SQL СОЗДАЁТ таблицу, это запись;
 * - `table` — `table x` это полноценная форма запроса, равная `select * from x`,
 *   и она прошла бы мимо разбора отношений, который смотрит на `from`/`join`.
 */
const FORBIDDEN_WORDS = [
  "insert",
  "update",
  "delete",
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
  // 288: рекурсивный CTE делает строки из ничего и крутится до тайм-аута; витринам он не нужен.
  "recursive",
] as const;

/**
 * То, что ищется подстрокой, — границы слова тут только мешают.
 *
 * `set_config` вынесен сюда именно поэтому: `\bset\b` его не видит (после `set`
 * идёт подчёркивание), а вызвать его можно прямо из `select`. Подмена
 * `kepwise.ai_org` означала бы чтение чужой организации — то есть ровно то, что
 * вся конструкция и должна исключать.
 *
 * `current_setting` при этом разрешён: он только читает и ничего не открывает.
 */
const FORBIDDEN_SUBSTRINGS = [
  "pg_",
  "information_schema",
  "dblink",
  "set_config",
  // pg_net: `net.http_delete(...)` вызывается ВНУТРИ select, поэтому проходит
  // любую проверку «это чтение», а на деле ставит в очередь исходящий запрос —
  // то есть выгружает данные на чужой адрес. Границы слова тут не помогают:
  // `\bdelete\b` внутри `http_delete` не совпадает. Найдено проверкой
  // безопасности 10.09.2026 и воспроизведено.
  "net.",
  "http_",
  // 288: генераторы строк. Витрина отдаёт столько строк, сколько у фирмы данных, а
  // `generate_series(1, 4000000000)` — сколько попросили: база занята до тайм-аута и пишет
  // временные файлы на диск. Шлюз базы (`ai.run_query`) отклоняет их тем же словом; здесь —
  // чтобы модель получила причину сразу. Ряд месяцев собирается из самих данных.
  "generate_series",
  "generate_subscripts",
] as const;

/**
 * Слова, которые заканчивают список таблиц в `from`. Нужны, чтобы отличить
 * запятую между таблицами (`from a, b`) от запятой в `group by a, b`.
 * `on` и `using` сюда НЕ входят: они часть соединения, список ещё не кончился.
 */
const END_OF_FROM_LIST = new Set([
  "where",
  "group",
  "having",
  "order",
  "limit",
  "offset",
  "window",
  "union",
  "intersect",
  "except",
  "fetch",
  "for",
  "returning",
  "select",
  "with",
  "values",
  ";",
]);

/** Слова перед именем таблицы, которые именем не являются. */
const BEFORE_RELATION = new Set(["lateral", "only"]);

const WORD_RE = /^[a-z_][a-z0-9_$]*(?:\.[a-z_][a-z0-9_$]*)*$/;

/**
 * Убирает из запроса всё, что базой не исполняется: комментарии и содержимое
 * литералов. Разбор один, слева направо, — и это не педантизм.
 *
 * Если резать в два прохода («сначала комментарии, потом литералы»), то
 * `where note = '--'` уничтожит остаток строки вместе со спрятанным за ним
 * `union select … from public.employees`, и запрос пройдёт шлюз. Обратный
 * порядок ломается на блочном комментарии с кавычкой внутри. Правильно только одно: кто встретился раньше,
 * тот и главный.
 *
 * Незакрытый литерал или комментарий — отказ, а не «дочитаем до конца строки».
 * Гадать, где по мнению базы кончается такая конструкция, дороже, чем попросить
 * модель переписать запрос.
 */
function stripQuotedAndComments(sql: string): { text: string } | { bad: string } {
  let out = "";
  let i = 0;
  const n = sql.length;

  while (i < n) {
    const two = sql.slice(i, i + 2);

    if (two === "--") {
      const nl = sql.indexOf("\n", i);
      out += " ";
      i = nl === -1 ? n : nl;
      continue;
    }

    if (two === "/*") {
      // Блочные комментарии в PostgreSQL вкладываются друг в друга.
      let depth = 0;
      let j = i;
      while (j < n) {
        if (sql.slice(j, j + 2) === "/*") {
          depth += 1;
          j += 2;
        } else if (sql.slice(j, j + 2) === "*/") {
          depth -= 1;
          j += 2;
          if (depth === 0) break;
        } else {
          j += 1;
        }
      }
      if (depth !== 0) return { bad: "/*" };
      out += " ";
      i = j;
      continue;
    }

    const c = sql[i];

    if (c === "'") {
      let j = i + 1;
      let closed = false;
      while (j < n) {
        if (sql[j] === "'") {
          if (sql[j + 1] === "'") {
            j += 2; // удвоенная кавычка — это символ, а не конец литерала
            continue;
          }
          closed = true;
          j += 1;
          break;
        }
        j += 1;
      }
      if (!closed) return { bad: "'" };
      out += " ";
      i = j;
      continue;
    }

    if (c === "$") {
      // Долларовые кавычки: $$…$$ или $tag$…$tag$. Плейсхолдеры вида $1 сюда не
      // попадают — у них нет закрывающего доллара.
      const open = /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i));
      if (open) {
        const tag = open[0];
        const end = sql.indexOf(tag, i + tag.length);
        if (end === -1) return { bad: tag };
        out += " ";
        i = end + tag.length;
        continue;
      }
    }

    if (c === '"') {
      // Кавычки вокруг имени снимаем, а само имя оставляем: иначе
      // `from "public"."employees"` исчезло бы из разбора отношений вместе с
      // кавычками и запрос прошёл бы как «без таблиц».
      let j = i + 1;
      let closed = false;
      while (j < n) {
        if (sql[j] === '"') {
          if (sql[j + 1] === '"') {
            out += '"';
            j += 2;
            continue;
          }
          closed = true;
          j += 1;
          break;
        }
        out += sql[j];
        j += 1;
      }
      if (!closed) return { bad: '"' };
      i = j;
      continue;
    }

    out += c;
    i += 1;
  }

  return { text: out };
}

/** Разбивает очищенный запрос на слова и одиночные знаки. Числа и прочее — по символу. */
function tokenize(text: string): string[] {
  const re = /[a-z_][a-z0-9_$]*(?:\.[a-z_][a-z0-9_$]*)*|\S/g;
  return text.match(re) ?? [];
}

/**
 * Имена CTE. Ищется связка «слово + as + (» — в правильном SQL так выглядит
 * только определение общего табличного выражения.
 *
 * Без этого `with recent as (…) select * from recent` отвергался бы как
 * обращение к неизвестной таблице `recent`. Опасности тут нет: тело самого CTE
 * проверяется наравне с остальным запросом.
 */
function collectCteNames(tokens: string[]): Set<string> {
  const names = new Set<string>();
  for (let i = 0; i + 2 < tokens.length; i += 1) {
    if (tokens[i + 1] === "as" && tokens[i + 2] === "(" && WORD_RE.test(tokens[i]) && !tokens[i].includes(".")) {
      names.add(tokens[i]);
    }
  }
  return names;
}

/**
 * Все таблицы, к которым обращается запрос.
 *
 * Разбор идёт по позиции: имя таблицы стоит сразу после `from`, после `join`
 * или после запятой внутри списка `from`. Скобки переключают контекст —
 * подзапрос это отдельный запрос со своим `from`, и после закрывающей скобки
 * список продолжается (`from (select …) t, public.employees` не должен терять
 * вторую таблицу).
 *
 * Всё, что стоит на месте таблицы и не является витриной `ai.*` или именем CTE,
 * отвергается — включая функции. Табличные функции ассистенту не нужны, а
 * разрешить их значит открыть дверь неизвестно чему.
 */
function checkRelations(
  tokens: string[],
  cteNames: Set<string>,
  allowed: ReadonlyMap<string, string>,
  known: ReadonlyMap<string, string>,
): { ok: true; relations: string[] } | { ok: false; error: GuardError } {
  const relations: string[] = [];
  const seen = new Set<string>();
  const stack: Array<{ inFrom: boolean; expect: boolean }> = [];
  let inFrom = false;
  let expect = false;

  for (const token of tokens) {
    if (token === "(") {
      expect = false; // подзапрос на месте таблицы — имя читать не нужно
      stack.push({ inFrom, expect });
      inFrom = false;
      continue;
    }
    if (token === ")") {
      const prev = stack.pop();
      inFrom = prev?.inFrom ?? false;
      expect = prev?.expect ?? false;
      continue;
    }

    if (expect) {
      if (BEFORE_RELATION.has(token)) continue;
      expect = false;
      if (!WORD_RE.test(token)) continue;

      if (token.startsWith("ai.")) {
        const moduleKey = known.get(token);
        if (moduleKey === undefined) {
          return { ok: false, error: { kind: "unknown_relation", relation: token } };
        }
        if (!allowed.has(token)) {
          return { ok: false, error: { kind: "module_forbidden", module: moduleKey } };
        }
        if (!seen.has(token)) {
          seen.add(token);
          relations.push(token);
        }
        continue;
      }

      if (cteNames.has(token)) continue;
      return { ok: false, error: { kind: "unknown_relation", relation: token } };
    }

    if (token === "from" || token === "join") {
      inFrom = true;
      expect = true;
      continue;
    }
    if (token === ",") {
      if (inFrom) expect = true;
      continue;
    }
    if (END_OF_FROM_LIST.has(token)) {
      inFrom = false;
    }
  }

  return { ok: true, relations };
}

/**
 * Проверка запроса перед исполнением.
 *
 * @param sql     то, что написала модель;
 * @param allowed витрина → модуль, ТОЛЬКО открытые пользователю;
 * @param known   витрина → модуль, все существующие. Нужна отдельно от первой,
 *                чтобы отличить «такой витрины нет» (модель выдумала) от «есть,
 *                но раздел закрыт» — во втором случае человеку называют раздел,
 *                а не оставляют с ответом «данных нет».
 */
export function checkQuery(
  sql: string,
  allowed: ReadonlyMap<string, string>,
  known: ReadonlyMap<string, string>,
): GuardResult {
  if (sql.length > MAX_LENGTH) {
    return { ok: false, error: { kind: "too_long" } };
  }

  // Обратный слэш ищется до вырезания литералов — именно внутри литерала он и
  // опасен: при выключенном standard_conforming_strings через него меняют
  // границы строки. Снаружи литералов он в SQL не нужен вовсе.
  if (sql.includes("\\")) {
    return { ok: false, error: { kind: "forbidden_keyword", word: "\\" } };
  }

  // Двойная кавычка и знак $ — отказ по сырому тексту, как это делает шлюз базы (249): ему всё
  // равно, литерал это, комментарий или имя. Отдельный вид ошибки — чтобы модель получила причину
  // и способ переписать запрос (`FORBIDDEN_CHARACTER_HINT`), а не голое `forbidden_keyword`.
  // Ветки `$…$` и `"…"` в разборе ниже после этого недостижимы; оставлены как второй замок —
  // на случай, если эту проверку когда-нибудь ослабят.
  for (const char of ['"', "$"] as const) {
    if (sql.includes(char)) {
      return { ok: false, error: { kind: "forbidden_character", char } };
    }
  }

  const stripped = stripQuotedAndComments(sql);
  if ("bad" in stripped) {
    // Отдельного вида ошибки для «незакрытая кавычка» в интерфейсе нет, а
    // придумывать свой разбор поломанного SQL — худший из вариантов. Отвечаем
    // тем же отказом, что и на запретное слово: символ, с которого начинается
    // беда, попадает в журнал.
    return { ok: false, error: { kind: "forbidden_keyword", word: stripped.bad } };
  }

  const text = stripped.text.toLowerCase();
  const trimmed = text.trim();

  // Точка с запятой допустима только последним символом: всё остальное — вторая
  // инструкция, и проверять её начало уже поздно.
  const semicolon = trimmed.indexOf(";");
  if (semicolon !== -1 && semicolon !== trimmed.length - 1) {
    return { ok: false, error: { kind: "multiple_statements" } };
  }

  if (!/^(?:select|with)\b/.test(trimmed)) {
    return { ok: false, error: { kind: "not_select" } };
  }

  for (const word of FORBIDDEN_SUBSTRINGS) {
    if (text.includes(word)) {
      return { ok: false, error: { kind: "forbidden_keyword", word } };
    }
  }
  for (const word of FORBIDDEN_WORDS) {
    if (new RegExp(`\\b${word}\\b`).test(text)) {
      return { ok: false, error: { kind: "forbidden_keyword", word } };
    }
  }

  const tokens = tokenize(trimmed);

  // Первый проход — сеть: любое упоминание закрытой витрины где угодно в тексте
  // даёт отказ с именем модуля. Разбор `from`/`join` ниже поймал бы то же самое,
  // но сеть срабатывает раньше, и человек слышит «нет доступа к разделу», а не
  // «неизвестная таблица». Ложных срабатываний она не даёт: сверяется только с
  // известными именами витрин.
  for (const token of tokens) {
    if (!token.startsWith("ai.")) continue;
    const moduleKey = known.get(token);
    if (moduleKey !== undefined && !allowed.has(token)) {
      return { ok: false, error: { kind: "module_forbidden", module: moduleKey } };
    }
  }

  return checkRelations(tokens, collectCteNames(tokens), allowed, known);
}

/**
 * Обезличивание запроса для журнала `ai_query_log` (02.10): строковые литералы
 * — имена, госномера, тексты — заменяются на `'…'`. Журнал помнит, ЧТО
 * спрашивали (витрины, фильтры, группировки), но не ПРО КОГО. `''` внутри
 * строки — экранированная кавычка, литерал на ней не кончается.
 */
export function redactSqlLiterals(sql: string): string {
  return sql.replace(/'(?:[^']|'')*'/g, "'…'");
}
