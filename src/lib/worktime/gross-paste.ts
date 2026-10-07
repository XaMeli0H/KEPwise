// src/lib/worktime/gross-paste.ts — брутто столбцом из Excel (§ 6.4 спека). Чистая функция.
//
// Строка = «кто» + «сколько». Столбцы — табуляция, «;» или пробелы; первые поля называют
// сотрудника, последние — сумму. Сотрудник: сначала Pers.-Nr. (`code`, без учёта регистра),
// затем имя — без учёта регистра и порядка слов («Ziegel Frank» == «Frank Ziegel»,
// запятая не мешает). Два сотрудника с одним именем — не угадываем: `no_employee`.
//
// Сумма → целые центы:
//   • есть запятая — она десятичный разделитель (1–2 знака), точки и пробелы — тысячи
//     («2.502,00», «1 234,56»);
//   • запятой нет, одна точка и после неё 1–2 цифры в конце — десятичная точка («2502.5»);
//   • запятой нет, точка с ровно тремя цифрами — тысячи («2.502» = 2502 €);
//   • голое число — евро («2502»). Знак «€» и «EUR» отбрасываются; минус — ошибка.
// Тысячи принимаются только в правильной группировке (1–3 цифры, затем группы по три):
// «6434 250» — не сумма.

export interface PasteEmployee {
  id: string;
  name: string;
  code: string | null;
}

export type PasteReason = "no_employee" | "bad_amount" | "duplicate";

export interface PasteResult {
  matched: { employeeId: string; cents: number; line: number }[];
  unmatched: { line: number; text: string; reason: PasteReason }[];
}

/** Потолок суммы: 10 000 000 € — выше это опечатка или склеенные столбцы. */
const MAX_CENTS = 1_000_000_000;

const GROUPED = /^\d{1,3}(?:[.   ]\d{3})+$/;

/** «2.502,00» / «1 234,56» / «2502» / «2502.5» → центы; не сумма → null. */
export function parseAmountCents(raw: string): number | null {
  let s = raw.replace(/€|EUR/gi, "").trim();
  if (!s) return null;
  let intPart: string;
  let frac = "";
  const comma = s.split(",");
  if (comma.length > 2) return null;
  if (comma.length === 2) {
    intPart = comma[0];
    frac = comma[1];
    if (!/^\d{1,2}$/.test(frac)) return null;
  } else {
    s = comma[0];
    const dot = /^(.*)\.(\d{1,2})$/.exec(s);
    // Одна точка и 1–2 цифры в конце — десятичная; иначе точки — тысячи.
    if (dot && !dot[1].includes(".") && /^\d+$/.test(dot[1])) {
      intPart = dot[1];
      frac = dot[2];
    } else {
      intPart = s;
    }
  }
  if (/^\d+$/.test(intPart)) {
    // простое число
  } else if (GROUPED.test(intPart)) {
    intPart = intPart.replace(/[.   ]/g, "");
  } else {
    return null;
  }
  const cents = Number(intPart) * 100 + Number(frac.padEnd(2, "0"));
  return cents > MAX_CENTS ? null : cents;
}

const norm = (s: string) => s.normalize("NFC").toLowerCase().trim();
const nameKey = (s: string) =>
  norm(s)
    .split(/[\s,]+/)
    .filter(Boolean)
    .sort()
    .join(" ");

/** Разбор строки на поля: табы/«;» — по ним, иначе по пробелам. */
function fields(line: string): { sep: "strict" | "space"; parts: string[] } {
  if (/[\t;]/.test(line)) {
    return { sep: "strict", parts: line.split(/[\t;]/).map((p) => p.trim()).filter(Boolean) };
  }
  return { sep: "space", parts: line.split(/\s+/).filter(Boolean) };
}

export function parseGrossPaste(text: string, employees: PasteEmployee[]): PasteResult {
  // Совпадение кодов без учёта регистра («AB1» и «ab1») — null: не угадываем, чьи деньги.
  const byCode = new Map<string, PasteEmployee | null>();
  for (const e of employees) {
    if (!e.code || !e.code.trim()) continue;
    const k = norm(e.code);
    byCode.set(k, byCode.has(k) ? null : e);
  }
  const byName = new Map<string, PasteEmployee | null>();
  for (const e of employees) {
    const k = nameKey(e.name);
    byName.set(k, byName.has(k) ? null : e); // двое с одним именем — null: не угадываем
  }
  const find = (who: string): PasteEmployee | null => {
    const k = norm(who);
    if (byCode.has(k)) return byCode.get(k) ?? null; // неоднозначный код — не падаем на имя
    return byName.get(nameKey(who)) ?? null;
  };

  const result: PasteResult = { matched: [], unmatched: [] };
  const seen = new Set<string>();
  text.split(/\r?\n/).forEach((rawLine, i) => {
    const line = i + 1;
    if (!rawLine.trim()) return;
    const shown = rawLine.replace(/\s+$/, "");
    const bad = (reason: PasteReason) => result.unmatched.push({ line, text: shown, reason });

    const { sep, parts } = fields(rawLine);
    let who = "";
    let cents: number | null = null;
    let emp: PasteEmployee | null = null;

    if (parts.length < 2) {
      // Одно поле: либо сумма без имени, либо имя без суммы.
      return bad(find(parts[0] ?? "") ? "bad_amount" : "no_employee");
    }
    if (sep === "strict") {
      const lead = parts.slice(0, -1);
      who = lead.join(" ");
      cents = parseAmountCents(parts[parts.length - 1]);
      emp = find(who);
      if (!emp && lead.length > 1) {
        // Лишний столбец («6434 ; Frank Ziegel ; 2.502,00»): каждое ведущее поле само как
        // код, затем как имя. Все опознанные — один человек → он; разные — не угадываем.
        const hits = new Map<string, PasteEmployee>();
        for (const f of lead) {
          const e = find(f);
          if (e) hits.set(e.id, e);
        }
        if (hits.size === 1) emp = [...hits.values()][0];
      }
    } else {
      // Пробелы: сумма может состоять из нескольких токенов («1 234,56»). Берём самый
      // длинный хвост-сумму, перед которым стоит известный сотрудник; иначе самый длинный
      // валидный — для сообщения об ошибке.
      let fallback: { who: string; cents: number } | null = null;
      for (let k = Math.min(parts.length - 1, 4); k >= 1; k--) {
        const c = parseAmountCents(parts.slice(-k).join(" "));
        if (c === null) continue;
        // Сумма из нескольких токенов — только с десятичной запятой («1 234,56»):
        // «6434 160 250» — лишний столбец, а не 160 250 €.
        if (k > 1 && !parts.slice(-k).join(" ").includes(",")) continue;
        const w = parts.slice(0, parts.length - k).join(" ");
        const e = find(w);
        if (e) {
          who = w;
          cents = c;
          emp = e;
          break;
        }
        fallback ??= { who: w, cents: c };
      }
      if (!emp) {
        who = fallback?.who ?? parts.slice(0, -1).join(" ");
        cents = fallback?.cents ?? null;
        // Первое поле — код известного сотрудника, а между ним и суммой что-то
        // непонятное: сумме не верим.
        if (parts.length > 2 && byCode.get(norm(parts[0]))) cents = null;
      }
    }

    if (cents === null) return bad("bad_amount");
    if (!emp) return bad("no_employee");
    if (seen.has(emp.id)) return bad("duplicate");
    seen.add(emp.id);
    result.matched.push({ employeeId: emp.id, cents, line });
  });
  return result;
}
