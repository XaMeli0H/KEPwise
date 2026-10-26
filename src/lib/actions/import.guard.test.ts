import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * Ветки записи импорта читаем по исходнику — тот же приём, что в
 * fuel-invoices.guard.test.ts: поднимать Supabase ради порядка вызовов дорого, а
 * все четыре находки ночного QA 27.09 (H1, H2, M3, M9) были именно про то, КАКОЙ
 * вызов стоит в ветке, а не про чистую логику.
 */
const src = readFileSync("src/lib/actions/import.ts", "utf8");
const archiveSrc = readFileSync("src/lib/actions/import-archive.ts", "utf8");

/** Тело функции от её объявления до следующего объявления верхнего уровня. */
function body(source: string, fn: string): string {
  const from = source.indexOf(`async function ${fn}(`);
  expect(from, fn).toBeGreaterThan(-1);
  const rest = source.slice(from + 1);
  const next = rest.search(/\n(export )?(async )?function |\ntype |\nconst /);
  return next === -1 ? rest : rest.slice(0, next);
}

describe("импорт: ветка обновления не теряет колонки файла", () => {
  it("сотрудник обновляется тем же набором полей, что вставка (H1: почта)", () => {
    const emp = body(src, "importEmployees");
    expect(emp).toContain("employeeUpdatePatch(r, name)");
    // Свой список колонок в ветке обновления — ровно то, что однажды разъехалось.
    expect(emp).not.toMatch(/updateRow\(supabase, "employees", orgId, r\.record_id, \{/);
  });

  it("машина обновляется тем же набором полей, что вставка", () => {
    const veh = body(src, "importVehiclesSection");
    expect(veh).toContain("vehicleUpdatePatch(r)");
    expect(veh).not.toMatch(/updateRow\(supabase, "vehicles", orgId, r\.record_id, \{/);
  });

  it("TÜV пишется и у обновляемой машины, под снимком архива (H2)", () => {
    const veh = body(src, "importVehiclesSection");
    const update = veh.slice(veh.indexOf("if (r.update && r.record_id)"), veh.indexOf("const key = norm(fleet)"));
    expect(update).toContain("saveTuv(");
    const tuv = body(src, "saveTuv");
    // Правка — через updateRow с archive (снимок ДО), новый документ — snapshotCreated.
    expect(tuv).toMatch(/updateRow\([^)]*"vehicle_documents"[\s\S]*archive\)/);
    expect(tuv).toContain("snapshotCreated(");
  });

  it("водитель из файла доезжает и до существующей машины, с историей закрепления (M3)", () => {
    const veh = body(src, "importVehiclesSection");
    const update = veh.slice(veh.indexOf("if (r.update && r.record_id)"), veh.indexOf("const key = norm(fleet)"));
    expect(update).toContain("setVehicleDriver(");
    const driver = body(src, "setVehicleDriver");
    expect(driver).toContain("snapshotBefore(");
    expect(driver).toContain("syncVehicleAssignment(");
    expect(driver).toContain('.select("id")');
  });

  it("туры сотрудника — и у обновлённых строк, и списком (M3)", () => {
    const emp = body(src, "importEmployees");
    const update = emp.slice(emp.indexOf("if (r.update && r.record_id)"), emp.indexOf("const key = norm(name)"));
    expect(update).toContain("splitTourNumbers(r.tour_number)");
    expect(emp).toContain("attachTours(");
  });

  it("тур заводится сразу закреплённым — сирот не бывает (M3)", () => {
    const attach = body(src, "attachTours");
    expect(attach).toMatch(/insert\(\{[^}]*assigned_employee_id: employeeId/);
    // Чужой тур не перехватывается молча.
    expect(attach).toContain("importTourTakenByOther");
  });

  it("лист машин не заводит туры из обновляемых строк (M3)", () => {
    const veh = body(src, "importVehiclesSection");
    expect(veh).toMatch(/ensureTours\([\s\S]*?rows\.filter\(\(r\) => !\(r\.update && r\.record_id\)\)/);
  });
});

describe("откат импорта: «возвращено» считает только реально записанные строки (M9)", () => {
  const rollback = archiveSrc.slice(archiveSrc.indexOf("export async function rollbackImport"));

  it("каждый UPDATE отката проверяет число строк", () => {
    const updates = rollback.split(".update(").slice(1);
    expect(updates.length).toBeGreaterThan(3);
    for (const tail of updates) {
      // До конца цепочки (`;`) обязан стоять .select("id").
      expect(tail.slice(0, tail.indexOf(";"))).toContain('.select("id")');
    }
  });

  it("счётчик восстановленных растёт только по rowWrite === written", () => {
    expect(rollback).toContain("rowWrite(written, error)");
    expect(rollback).toContain("ROW_MISSING_KEY");
  });
});

describe("импорт: лист «Bußgelder»", () => {
  const all = body(src, "importAll");

  it("без права «ДТП и штрафы» раздел отказывается кодом и в базу не идёт", () => {
    expect(all).toMatch(/summary\.fines\s*=\s*canEditModule\(session, "incidents"\)\s*\?\s*await importFinesSection\([^)]*\)\s*:\s*denied\(finesRows\)/);
  });

  it("штрафы без архива загрузки не пишем — остановка ДО первой записи, как у инвентаря", () => {
    const guard = all.indexOf('finesRows.length && canEditModule(session, "incidents") && !archive.runId');
    expect(guard).toBeGreaterThan(-1);
    expect(all.slice(guard, guard + 200)).toContain('ActionError("import_archive_failed")');
    expect(guard).toBeLessThan(all.indexOf("summary.employees"));
  });

  it("старый клиент без fines — пустой список", () => {
    expect(all).toContain("Array.isArray(payload.fines)");
  });

  it("раздел пересчитывает план на сервере и вставляет по одной строке, снимок — после каждой", () => {
    const fines = body(src, "importFinesSection");
    expect(fines).toContain("planFineRows(");
    expect(fines).toContain("loadFinesContext(");
    expect(fines).toMatch(/\.insert\(\{[^}]*import_run_id: archive\.runId \?\? null/);
    expect(fines).not.toMatch(/\.insert\(\s*(rows|creates|batch)/);
    expect(fines).toContain('snapshotCreated(supabase, archive.runId, runOrgId, "fines"');
    expect(fines).toContain("explainDbError(");
    expect(fines).not.toContain("created_by");
  });
});

describe("откат импорта: штрафы — одним вызовом базы", () => {
  const rollback = archiveSrc.slice(archiveSrc.indexOf("export async function rollbackImport"));

  it("import_rollback_fines вызывается после заявки на откат", () => {
    const claim = rollback.indexOf('"claim_import_rollback"');
    const fines = rollback.indexOf('"import_rollback_fines"');
    expect(claim).toBeGreaterThan(-1);
    expect(fines).toBeGreaterThan(claim);
  });
});

describe("импорт штрафов: слитая строка сама не создаётся", () => {
  const fines = body(src, "importFinesSection");

  it("строка, которую клиент видел как merged_away, пропускается, даже если сервер считает её получателем", () => {
    expect(fines).toContain('const mergedOnClient = rows[i].plan?.code === "merged_away"');
    // Гейт стоит в том же условии, что ведёт к skipped++, ДО вставки.
    const gate = fines.indexOf("|| mergedOnClient");
    expect(gate).toBeGreaterThan(-1);
    expect(gate).toBeLessThan(fines.indexOf('.from("fines")'));
    // Получатель (клиентский план create/duplicate) гейтом не задет.
    expect(fines).not.toMatch(/mergedOnClient[^\n]*mergedFrom/);
  });
});

describe("импорт штрафов: вернутый галочкой дубль создаётся", () => {
  const fines = body(src, "importFinesSection");

  it("дубль по плану создаётся (строка в запросе — выбор человека), прочие skip остаются", () => {
    expect(fines).toContain('r.note.action === "skip" && r.note.code === "duplicate"');
    expect(fines).toContain("reEnabledDuplicate");
    // Явный выбор: клиент сам видел дубль. Дубль, которого он не видел, остаётся пропуском.
    expect(fines).toContain('rows[i].plan?.code === "duplicate"');
    // Только duplicate: никакой общей ветки «любой skip с вставкой».
    expect(fines).not.toMatch(/note\.code !== "(no_date|plate_required|merged_away)"/);
  });
});
