// Сторож 205: время ПЕРВОЙ отметки пункта приёма и прежняя дата у возвращённого пункта.
//
// Дефект прогона 28.09: снятая и снова поставленная галочка (или откатанный и заново
// подписанный акт) писала отметку «сейчас», и оформленный год назад человек терял
// освобождение от пунктов 204 — падал со 100 % до 60–70 %. Держит это колонка
// `employees.onboarding_first_marks`, которую ведёт триггер. Сверяем текст ПОСЛЕДНИХ
// определений функций: разойдутся с приложением — освобождение снова будет пропадать молча.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DSGVO_DELETED_REASON } from "@/lib/reports/people";
import { parseMark } from "./onboarding-marks";

const DIR = "supabase/migrations";
const files = readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();
const lastBody = (fn: string) => {
  const file = [...files].reverse().find((f) => readFileSync(join(DIR, f), "utf8").includes(`function public.${fn}(`))!;
  const sql = readFileSync(join(DIR, file), "utf8");
  const from = sql.indexOf(`function public.${fn}(`);
  const open = sql.indexOf("$$", from);
  return sql.slice(from, sql.indexOf("$$;", open + 2));
};

describe("триггер первой отметки (205)", () => {
  const trigger = lastBody("employees_onboarding_first_marks");

  it("запоминает и снятую отметку (старое значение), и поставленную (новое)", () => {
    expect(trigger).toContain("jsonb_each(old.onboarding)");
    expect(trigger).toContain("jsonb_each(new.onboarding)");
    // Старое — раньше нового: у ключа без записи первой считается прежняя отметка.
    expect(trigger.indexOf("jsonb_each(old.onboarding)")).toBeLessThan(trigger.indexOf("jsonb_each(new.onboarding)"));
  });

  it("уже запомненное не перезаписывается, присланное запросом не принимается", () => {
    expect(trigger.match(/not v_first \? r\.key/g)?.length).toBe(2);
    expect(trigger).toContain("coalesce(old.onboarding_first_marks, '{}'::jsonb)");
    expect(trigger).not.toMatch(/v_first := coalesce\(new\.onboarding_first_marks/);
  });

  it("обезличивание очищает колонку — по той же причине, что пишет erasure.ts", () => {
    expect(trigger).toContain(`'${DSGVO_DELETED_REASON}'`);
  });

  it("«не сделано» в базе = «не сделано» в приложении (parseMark)", () => {
    const fn = lastBody("onboarding_mark_first_value");
    const empty = fn.slice(fn.indexOf("v in ("), fn.indexOf(") then null"));
    for (const [sqlLit, js] of [["'null'::jsonb", null], ["'false'::jsonb", false], ["'\"\"'::jsonb", ""], ["'0'::jsonb", 0]] as const) {
      expect(empty, sqlLit).toContain(sqlLit);
      expect(parseMark(js), String(js)).toBeNull();
    }
    for (const done of [true, "2026-09-01T08:00:00Z", { at: "2026-09-01T08:00:00Z", by: "u" }, {}]) {
      expect(parseMark(done), JSON.stringify(done)).not.toBeNull();
    }
  });

  it("колонку читает только правило освобождения, а не прогресс или подписи", () => {
    const allowed = new Set([
      "src/types/database.ts",
      "src/lib/personnel/onboarding-config.ts",
      "src/components/personnel/onboarding-checklist.tsx",
      // Список сотрудников (с 03.10 — общий загрузчик страницы и колонки ПК).
      "src/lib/personnel/roster-view.tsx",
      "src/app/(app)/employees/[id]/page.tsx",
      // Список колонок той же карточки (спек 01.10): выбор, а не чтение отметок.
      "src/lib/personnel/employee-card-columns.ts",
      "src/lib/reminders/query.ts",
      "src/lib/personnel/erasure.ts",
      "src/lib/import/template-schema.test.ts",
      "src/lib/personnel/onboarding-first-marks.test.ts",
    ]);
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
        d.isDirectory() ? walk(join(dir, d.name)) : /\.(ts|tsx)$/.test(d.name) ? [join(dir, d.name)] : [],
      );
    const readers = walk("src").filter((f) => readFileSync(f, "utf8").includes("onboarding_first_marks"));
    for (const f of readers) expect(allowed.has(f), `${f} читает onboarding_first_marks — это не отметка`).toBe(true);
  });
});

describe("возвращённый стандартный пункт — с прежней датой (205, решение владельца 28.09)", () => {
  it("переход и старая обёртка вставляют пункт с датой из onboarding_restored_introduced_at", () => {
    for (const fn of ["apply_onboarding_standard", "restore_default_onboarding_items"]) {
      expect(lastBody(fn), fn).toContain("public.onboarding_restored_introduced_at(p_org, s.key)");
    }
  });

  it("порядок: журнал удаления → набор 125 (пусто) → время перехода 204 → отметки (пусто) → фирма со стандартом 172 (пусто) → now()", () => {
    const fn = lastBody("onboarding_restored_introduced_at");
    const steps = [
      "'onboarding_item_deleted'",
      "onboarding_legacy_125_items()",
      "'onboarding_upgraded_to_standard'",
      "e.onboarding ? p_key",
      "o.created_at >= timestamptz",
      "return now()",
    ].map((s) => fn.indexOf(s));
    expect(steps.every((i) => i >= 0)).toBe(true);
    expect([...steps].sort((a, b) => a - b)).toEqual(steps);
  });

  it("удаление пункта пишет в журнал его дату появления", () => {
    const fn = lastBody("onboarding_items_log_delete");
    expect(fn).toContain("'onboarding_item_deleted'");
    expect(fn).toContain("'introduced_at', old.introduced_at");
  });

  it("объединение необратимо — в журнале id людей, чьи отметки переехали", () => {
    expect(lastBody("apply_onboarding_standard")).toContain("'employee_ids', to_jsonb(v_ids)");
  });
});

describe("галочка кадровика проходит через триггер (205)", () => {
  it("вложенная функция триггера открыта authenticated: триггер работает с правами пишущего", () => {
    const file = files.find((f) => /_205_/.test(f))!;
    const sql = readFileSync(join(DIR, file), "utf8");
    expect(sql).toContain("grant execute on function public.onboarding_mark_first_value(jsonb) to authenticated");
    expect(sql).not.toMatch(/revoke all on function public\.onboarding_mark_first_value\(jsonb\) from public, anon, authenticated/);
  });
});
