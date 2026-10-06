// Сторож: коды ошибок server actions кидаются через ActionError.
//
// `throw new Error("errDatesConflict")` работает в dev и молчит на проде: Next
// стирает message, клиент видит «Ошибка». Причина доезжает только в `digest`,
// который ставит ActionError. Ловится это лишь прод-сборкой под живым
// пользователем — поэтому сторож.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ActionError } from "@/lib/actions/action-error";
import { errorCode } from "@/lib/i18n/action-errors";

describe("коды ошибок доезжают до прод-клиента", () => {
  it("в src/lib/actions нет throw new Error(\"код\")", () => {
    const dir = "src/lib/actions";
    const bad: string[] = [];
    for (const name of readdirSync(dir)) {
      if (!name.endsWith(".ts") || name.endsWith(".test.ts")) continue;
      const src = readFileSync(join(dir, name), "utf8");
      // И «коды» из нескольких слов ("Not found", "no permission"): на проде они
      // точно так же превращаются в «Ошибка».
      for (const m of src.matchAll(/throw new Error\("([A-Za-z0-9_ ]+)"\)/g)) bad.push(`${name}: ${m[1]}`);
      // explainDbError отдаёт КОД словаря — через new Error он тоже стирается в проде.
      for (const m of src.matchAll(/throw new Error\(explainDbError\(/g)) bad.push(`${name}: explainDbError@${m.index}`);
      // Литерал внутри ВЫРАЖЕНИЯ, а не сразу за скобкой: тернарник и `?? "код"`
      // мимо двух правил выше проходили, и 14.09 так и нашлись два живых
      // нарушения при зелёном стороже. `throw new Error(error.message)` под это
      // правило не попадает намеренно — там текст базы маскируется осознанно.
      for (const m of src.matchAll(/throw new Error\((?!"[A-Za-z0-9_ ]+"\))([^;\n]*"[A-Za-z0-9_ ]+"[^;\n]*)\)/g)) {
        bad.push(`${name}: ${m[1].trim()}`);
      }
    }
    expect(bad, 'Код ошибки через new Error теряется в прод-сборке. Кидай new ActionError("код").').toEqual([]);
  });

  it("server actions внутри страниц (\"use server\" в page.tsx) — тоже без new Error(\"код\")", () => {
    // Ночной аудит 27.09 (L12): карточка сотрудника кидала
    // `throw new Error("personalIdsInvalid")` из действия внутри страницы, и
    // сторож его не видел — он смотрел только src/lib/actions.
    const bad: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/^(page|layout)\.tsx$/.test(entry.name)) {
          const src = readFileSync(full, "utf8");
          if (!src.includes('"use server"')) continue;
          for (const m of src.matchAll(/throw new Error\("([A-Za-z0-9_ ]+)"\)/g)) bad.push(`${full}: ${m[1]}`);
          for (const m of src.matchAll(/throw new Error\(explainDbError\(/g)) bad.push(`${full}: explainDbError@${m.index}`);
        }
      }
    };
    walk("src/app");
    expect(bad, 'Код ошибки через new Error теряется в прод-сборке. Кидай new ActionError("код").').toEqual([]);
  });

  it("действия раздела «Сотрудники» не кидают new Error вовсе", () => {
    // Сырой текст базы в них больше не нужен: explainDbError даёт ключ с
    // объяснением, и отказ доезжает до прод-клиента (ночной аудит 27.09, L12).
    const STRICT = ["personnel.ts", "employees.ts", "employee-data.ts"];
    const bad: string[] = [];
    for (const name of STRICT) {
      const src = readFileSync(join("src/lib/actions", name), "utf8");
      for (const m of src.matchAll(/throw new Error\(/g)) bad.push(`${name}@${m.index}`);
    }
    expect(bad).toEqual([]);
  });

  it("ActionError несёт код в digest, errorCode читает его и после стирания message", () => {
    const e = new ActionError("errDatesConflict");
    expect(e.digest).toBe("errDatesConflict");
    expect(errorCode(e)).toBe("errDatesConflict");
    // так ошибка выглядит на клиенте прод-сборки
    const prod = Object.assign(
      new Error("The specific message is omitted in production builds to avoid leaking sensitive details."),
      { digest: "errDatesConflict" },
    );
    expect(errorCode(prod)).toBe("errDatesConflict");
    // а так — в браузере прод-сборки Next 16.3 (React 19.2): текст другой, digest тот же.
    // До 06.10 errorCode искал только «omitted in production», и на проде каждый
    // отказ во всех разделах показывал «Ошибка».
    const prod163 = Object.assign(
      new Error("Minified React error #441; visit https://react.dev/errors/441 for the full message or use the non-minified dev environment for full errors and additional helpful warnings."),
      { digest: "errTourExists:T8" },
    );
    expect(errorCode(prod163)).toBe("errTourExists:T8");
    expect(errorCode(new Error("duplicate key"))).toBe("duplicate key");
  });

  it("errorCode узнаёт стёртый текст той версии React, что стоит в node_modules", () => {
    // Сборка браузера заменяет message ошибки server action в resolveErrorProd().
    // Сменится его текст при обновлении Next — сторож скажет об этом здесь, а
    // не клиент на проде: обычная ошибка с хешем в digest иначе отдала бы
    // в UI сырой служебный текст вместо «Ошибка».
    const bundle = readFileSync(
      "node_modules/next/dist/compiled/react-server-dom-turbopack/cjs/react-server-dom-turbopack-client.browser.production.js",
      "utf8",
    );
    const m = /function resolveErrorProd\(\) \{\s*var error = Error\(([^;]+)\);/.exec(bundle);
    expect(m, "resolveErrorProd() не найден — сверь errorCode с новой сборкой React").not.toBeNull();
    const arg = m![1].trim();
    const code = /^formatProdErrorMessage\((\d+)\)$/.exec(arg);
    const literal = /^"([^"]+)"$/.exec(arg);
    expect(code ?? literal, `Неизвестная форма стёртого текста: ${arg}`).not.toBeNull();
    const message = code
      ? `Minified React error #${code[1]}; visit https://react.dev/errors/${code[1]} for the full message or use the non-minified dev environment for full errors and additional helpful warnings.`
      : literal![1];
    const hashed = Object.assign(new Error(message), { digest: "2894384223" });
    expect(errorCode(hashed)).toBeNull();
    const coded = Object.assign(new Error(message), { digest: "errDatesConflict" });
    expect(errorCode(coded)).toBe("errDatesConflict");
  });
});
