// Сторож: `audit_log` не читают напрямую под сессией человека (197).
//
// С 28.09 журнал читают только админы фирмы (решение владельца): там смены прав
// и почты входа, отключения аккаунтов, следы больничных. Прямой
// `.from("audit_log").select(...)` пользовательским клиентом у кадровика,
// бухгалтера или механика вернёт НОЛЬ строк без ошибки — экран покажет «истории
// нет», а отмена назначенного увольнения обнулит конец срочного договора. Так
// выглядит тихий отказ из AGENTS.md.
//
// Правило: не-админские экраны читают события через `readEntityEvents`
// (`src/lib/audit/entity-events.ts` → функция базы `audit_entity_events`, она
// сама проверяет право модуля объекта). Прямое чтение — только служебным ключом
// после своего гарда; такие файлы перечислены ниже с причиной.

import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/** Читают журнал СЛУЖЕБНЫМ клиентом после своего гарда — причина рядом. */
const SERVICE_READERS: Record<string, string> = {
  // Досье машины: выгрузка идёт служебным ключом после beginReportExport.
  "src/lib/reports/vehicle/collect-server.ts": "service db after report guard",
  // Стирание по ст. 17: удаляет следы больничных служебным ключом, `.select` — проверка удаления.
  "src/lib/actions/employee-data.ts": "service delete ... select(id)",
  // Журнал выгрузки отчёта: служебная вставка, `.select("id")` — проверка, что строка легла.
  "src/lib/reports/audit-server.ts": "service insert ... select(id)",
  // Ночной архив назначенных увольнений и отмена назначенного (personnel.ts зовёт тот же
  // latestDismissalScheduled после requirePersonnelAccess): решение «вход не закрывать»
  // (SEC1a) и прежняя дата ухода из события назначения. Служебный ключ; эта компания
  // (все локации — событие остаётся в локации назначения после переезда), этот человек.
  "src/lib/personnel/dismissal-sweep-server.ts": "cron service read of dismissal_scheduled",
  // Демо-сид «год работы» (служебный ключ, ночной сброс демо и seed-showcase): claims стирает прежние
  // события жалоб/Warenschaden фирмы перед записью (`.select("id")` после delete — ответ, а не чтение журнала).
  "src/lib/demo/year/claims.ts": "demo seed service delete ... select(id)",
  // То же для штрафов и ДТП: находит id своих прежних событий, чтобы убрать их перед повторной записью.
  "src/lib/demo/year/incidents.ts": "demo seed service read of own audit ids before rewrite",
};

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(path);
  }
  return out;
}

function directReaders(): string[] {
  const hits = new Set<string>();
  for (const path of walk("src")) {
    const src = readFileSync(path, "utf8");
    for (const m of src.matchAll(/\.from\(\s*"audit_log"\s*\)((?:(?!\.from\()[\s\S])*?)(?=;|\.from\()/g)) {
      if (/\.select\(/.test(m[1])) hits.add(path);
    }
  }
  return [...hits].sort();
}

describe("audit_log читают только админы (197)", () => {
  it("прямого чтения журнала под сессией человека нет", () => {
    const bad = directReaders().filter((p) => !(p in SERVICE_READERS));
    expect(
      bad,
      `Прямое чтение audit_log: у не-админа RLS отдаст ноль строк без ошибки (197).\n` +
        `Читай через readEntityEvents (src/lib/audit/entity-events.ts) или, если это\n` +
        `служебный ключ после гарда, добавь файл в SERVICE_READERS с причиной.\n${bad.join("\n")}`,
    ).toEqual([]);
  });

  it("список служебных читателей не устарел", () => {
    const current = directReaders();
    const stale = Object.keys(SERVICE_READERS).filter((p) => !current.includes(p));
    expect(stale, `Убери из SERVICE_READERS:\n${stale.join("\n")}`).toEqual([]);
  });

  it("функция базы и хелпер знают одни и те же объекты", () => {
    const sql = readFileSync("supabase/migrations/20260928020000_197_access_hardening.sql", "utf8");
    const helper = readFileSync("src/lib/audit/entity-events.ts", "utf8");
    for (const entity of ["fine", "accident", "vehicle", "employee", "fuel"]) {
      expect(sql, entity).toContain(`'${entity}'`);
      expect(helper, entity).toContain(`"${entity}"`);
    }
    // Политика чтения — админская, а не «любой член фирмы».
    expect(sql).toMatch(/create policy "admins read audit log"[\s\S]*organization_id in \(select public\.admin_org_ids\(\)\)/);
    // Назначенное увольнение (в событии основание) — только право `hr`.
    expect(sql).toMatch(/p_action = 'dismissal_scheduled'\s*then public\.current_user_has_module\(p_org, 'hr'\)\n/);
  });
});
