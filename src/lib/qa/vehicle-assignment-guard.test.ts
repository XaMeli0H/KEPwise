// Сторож 265: водитель машины меняется только актом — и в коде, и в базе.
//
// 17.10 нашли: «машина уходит от водителя только актом» держал один слой server
// actions, а любой с «Автопарк: изменять» менял vehicles.assigned_employee_id и
// историю закреплений прямым запросом PostgREST. Миграция 265 поставила стражи в базе;
// этот тест не даёт коду снова начать писать мимо них. Ошибка тихая для сборки: новая
// прямая запись под JWT пользователя просто упадёт у живого человека отказом базы
// ('vehicle_assignment_act_required'), а прямая запись сервисным ключом молча обойдёт акт.
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

const files = [...walk("src"), ...walk("scripts")];
const rel = (f: string) => f.replace(/\\/g, "/");

// Запись водителя машины литеральным объектом (как в assignment-history.test.ts).
const WRITES_DRIVER = /from\("vehicles"\)[\s\S]{0,200}?\.(update|insert|upsert)\(\{[\s\S]{0,400}?assigned_employee_id/g;
// Любая запись в историю закреплений из кода.
const WRITES_HISTORY = /from\("vehicle_assignments"\)[\s\S]{0,120}?\.(update|insert|upsert|delete)\(/;

/**
 * Кто вправе писать водителя машины напрямую и почему:
 *  — fleet.ts — новая машина с водителем (insert) и снятие водителя с архивной
 *    машины (архив, возврат из архива) — страж 265 это пускает;
 *  — vehicle-handover-actions.ts — замена архивной: снять водителя с архивной;
 *  — import.ts — водитель из файла, сервисным ключом после гарда (решение 17.10);
 *  — import-archive.ts — откат загрузки возвращает водителя из снимка сервисным ключом,
 *    ТОЛЬКО это поле и только сотрудника своей организации (ревью безопасности 17.10);
 *  — demo/seed.ts и scripts/* — сиды сервисным ключом;
 *  — demo/year/acts.ts (часть «год работы») водителя машины НЕ пишет — только журнал
 *    закреплений (см. HISTORY_WRITERS), поэтому здесь его нет.
 */
const DRIVER_WRITERS = new Set([
  "src/lib/actions/fleet.ts",
  "src/lib/actions/vehicle-handover-actions.ts",
  "src/lib/actions/import.ts",
  "src/lib/actions/import-archive.ts",
  "src/lib/demo/seed.ts",
  "scripts/seed-pilot.ts",
  "scripts/seed-demo.ts",
]);
/** В этих файлах запись водителя идёт сессией пользователя — только снятие (null) или новая машина. */
const USER_SESSION_WRITERS = new Set(["src/lib/actions/vehicle-handover-actions.ts"]);

/** История закреплений: импорт сервисным ключом (assignment-server) и сиды (в т.ч. demo/year/acts.ts: журнал закреплений «года работы», служебный ключ). */
const HISTORY_WRITERS = new Set([
  "src/lib/fleet/assignment-server.ts",
  "src/lib/demo/seed.ts",
  "src/lib/demo/year/acts.ts",
  "scripts/seed-pilot.ts",
  "scripts/seed-demo.ts",
]);

describe("водитель машины — только актом (265)", () => {
  it("прямая запись vehicles.assigned_employee_id — только в разрешённых файлах", () => {
    const offenders = files.filter((f) => {
      WRITES_DRIVER.lastIndex = 0;
      return WRITES_DRIVER.test(readFileSync(f, "utf8")) && !DRIVER_WRITERS.has(rel(f));
    });
    expect(
      offenders,
      `пишут водителя машины мимо акта (rpc vehicle_assign_by_handover / vehicle_revert_handover):\n${offenders.join("\n")}`,
    ).toEqual([]);
  });

  it("откат импорта пишет сервисным ключом только водителя, а не весь снимок", () => {
    const src = readFileSync("src/lib/actions/import-archive.ts", "utf8");
    expect(src).not.toMatch(/driverChanges \? createAdminClient\(\) : supabase/);
    expect(src).toMatch(/createAdminClient\(\)\s*\.from\("vehicles"\)\s*\.update\(\{ assigned_employee_id: nextDriverId \}\)/);
    expect(src).toMatch(/from\("employees"\)[\s\S]{0,120}\.eq\("id", nextDriverId\)[\s\S]{0,60}\.eq\("organization_id", orgId\)/);
  });

  it("сессия пользователя водителя только снимает — никого не назначает", () => {
    for (const f of USER_SESSION_WRITERS) {
      const src = readFileSync(f, "utf8");
      for (const m of src.matchAll(/\.update\(\{[^)]*?assigned_employee_id:\s*([^,}\s]+)/g)) {
        expect(m[1], `${f}: назначение водителя прямой правкой — только через функцию акта`).toBe("null");
      }
    }
  });

  it("vehicle_assignments пишут только сервисный синк импорта и сиды", () => {
    const offenders = files.filter((f) => WRITES_HISTORY.test(readFileSync(f, "utf8")) && !HISTORY_WRITERS.has(rel(f)));
    expect(
      offenders,
      `пишут историю закреплений напрямую — сессии пользователя это закрыто стражем 265, нужен rpc vehicle_assignment_follow:\n${offenders.join("\n")}`,
    ).toEqual([]);
  });

  it("сервисный синк истории принимает только сервисный клиент", () => {
    const src = readFileSync("src/lib/fleet/assignment-server.ts", "utf8");
    expect(src).toMatch(/export async function syncVehicleAssignment\(\s*supabase: AdminDb,/);
    // Пользовательские пути — через функцию базы, которая лишь догоняет машину.
    expect(src).toContain('rpc("vehicle_assignment_follow"');
  });

  it("стражи 265 в миграциях на месте и пропускают только не-authenticated или флаг", () => {
    const dir = "supabase/migrations";
    const sql = readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .sort()
      .map((f) => readFileSync(join(dir, f), "utf8"))
      .join("\n");
    expect(sql).toMatch(/create trigger vehicles_assignment_guard\s+before insert or update of assigned_employee_id on public\.vehicles/);
    expect(sql).toMatch(/create trigger vehicle_assignments_act_guard\s+before insert or update on public\.vehicle_assignments/);
    expect(sql).toContain("current_user <> 'authenticated'");
    for (const fn of ["vehicle_assign_by_handover(uuid, text)", "vehicle_revert_handover(uuid)", "vehicle_assignment_follow(uuid)"]) {
      expect(sql).toContain(`revoke all on function public.${fn} from public, anon;`);
      expect(sql).toContain(`grant execute on function public.${fn} to authenticated;`);
    }
    // Ядро без проверки прав не выдаётся никому.
    expect(sql).toContain("revoke all on function public.vehicle_assignment_follow_core(uuid) from public, anon, authenticated;");
    expect(sql).not.toMatch(/grant execute on function public\.vehicle_assignment_follow_core/);
  });

  // Ревью безопасности 17.10: подделанный или переиспользованный черновик акта.
  describe("акт помнит своё назначение (265)", () => {
    const dir = "supabase/migrations";
    const all = readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .sort()
      .map((f) => readFileSync(join(dir, f), "utf8").replace(/--[^\n]*/g, ""));
    /** Последнее определение функции public.<name>. */
    const lastFn = (name: string): string => {
      let found = "";
      const head = new RegExp(`create\\s+or\\s+replace\\s+function\\s+public\\.${name}\\s*\\(`, "gi");
      for (const sql of all) {
        for (const m of sql.matchAll(head)) {
          const rest = sql.slice(m.index);
          found = rest.slice(0, rest.indexOf("$$;", rest.indexOf("$$") + 2) + 3);
        }
      }
      return found;
    };

    it("назначение — один раз, по своему черновику, с записью фактического прежнего водителя", () => {
      const body = lastFn("vehicle_assign_by_handover");
      expect(body).toMatch(/h\.assignment_applied_at is not null then\s+raise exception 'forbidden'/);
      expect(body).toMatch(/h\.created_by is distinct from v_uid/);
      expect(body).toMatch(/assignment_previous_employee_id = v\.assigned_employee_id/);
      // Прежний водитель читается под блокировкой машины.
      expect(body).toMatch(/from public\.vehicles where id = h\.vehicle_id\s+for update/);
    });

    it("«кому» — сотрудник той же организации, подпись фирмы — с файлом в Storage", () => {
      const body = lastFn("vehicle_assign_by_handover");
      expect(body).toMatch(/e\.id = h\.to_employee_id and e\.organization_id = h\.organization_id/);
      expect(body).toMatch(/join storage\.objects o on o\.bucket_id = 'signatures' and o\.name = s\.signature_path/);
      expect(body).toContain("s.role = 'company'");
    });

    it("откат возвращает ЗАПИСАННОГО прежнего водителя, один раз и в 15 минут от назначения", () => {
      const body = lastFn("vehicle_revert_handover");
      expect(body).toMatch(/set assigned_employee_id = h\.assignment_previous_employee_id/);
      expect(body, "from_employee_id строки акта подделывается — откат его не читает").not.toContain("from_employee_id");
      expect(body).toMatch(/h\.assignment_reverted_at is not null/);
      expect(body).toMatch(/h\.assignment_applied_at < now\(\) - interval '15 minutes'/);
      expect(body).not.toMatch(/created_at < now\(\)/);
      expect(body).toMatch(/set assignment_reverted_at = now\(\)/);
    });

    it("страж актов: подделанные поля вставки перезаписаны, назначенный акт не удалить и не переписать", () => {
      const body = lastFn("vehicle_handovers_act_guard");
      expect(body).toContain("current_user <> 'authenticated'");
      for (const line of [
        "new.created_by := public.verified_uid();",
        "new.created_at := now();",
        "new.status := 'draft';",
        "new.assignment_applied_at := null;",
        "new.assignment_previous_employee_id := null;",
      ]) {
        expect(body).toContain(line);
      }
      expect(body).toMatch(/old\.assignment_applied_at is not null and old\.assignment_reverted_at is null then\s+raise exception/);
      expect(body).toMatch(/new\.to_employee_id is distinct from old\.to_employee_id/);
      expect(all.join("\n")).toMatch(
        /create trigger vehicle_handovers_act_guard\s+before insert or update or delete on public\.vehicle_handovers/,
      );
    });

    it("откат ноги в приложении: машина → строка акта → и только потом файлы подписей", () => {
      const src = readFileSync("src/lib/actions/vehicle-handover-actions.ts", "utf8");
      const start = src.indexOf("const rollback = async () => {");
      const body = src.slice(start, src.indexOf("\n  };\n", start));
      const revert = body.indexOf('rpc("vehicle_revert_handover"');
      const del = body.indexOf('.from("vehicle_handovers")\n      .delete()');
      const removeAct = body.indexOf('remove(actFiles)');
      expect(revert).toBeGreaterThan(-1);
      expect(del).toBeGreaterThan(revert);
      expect(removeAct, "файлы акта удаляются только после удаления его строки").toBeGreaterThan(del);
    });

    it("смоук стражей на месте", () => {
      const smoke = readFileSync("scripts/vehicle-assignment-smoke.sql", "utf8");
      expect(smoke).toContain("VEHICLE ASSIGNMENT SMOKE OK");
      for (const label of ["повтор назначения", "удалить черновик с действующим назначением", "«кому» — сотрудник чужой фирмы", "откат возвращает ЗАПИСАННОГО"]) {
        expect(smoke).toContain(label);
      }
    });
  });
});
