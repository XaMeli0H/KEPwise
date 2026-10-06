// Сторож порядка в маршрутах выгрузки «Инвентаря»: гард права — буквальной строкой
// (её ищет qa:map), журнал выгрузки — ДО чтения данных и сборки файла (fail-closed:
// незаписанная выгрузка не оставляет файла нигде).
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const ROUTES = [
  { file: "src/app/api/inventory/export/route.ts", entity: "inventory_register", build: ["loadInventoryExport", "renderPdf", "renderXlsx"] },
  { file: "src/app/api/inventory/labels/route.ts", entity: "inventory_labels", build: ["loadLabelItems", "renderLabelSheet"] },
];

describe.each(ROUTES)("$file", ({ file, entity, build }) => {
  const src = readFileSync(file, "utf8");

  it('содержит буквальный гард hasModuleAccess(session, "inventory")', () => {
    expect(src).toMatch(/hasModuleAccess\(\s*session\s*,\s*"inventory"\s*\)/);
  });

  it("порядок: сессия → право → параметры → журнал → чтение и сборка → хранилище", () => {
    const at = (needle: string) => {
      const i = src.indexOf(needle);
      expect(i, `в маршруте нет «${needle}»`).toBeGreaterThan(-1);
      return i;
    };
    const order = [at("getSessionContext()"), at("hasModuleAccess("), at("rptErrParams"), at("recordReportExport("), at("storeInventoryFile(")];
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    for (const fn of build) expect(at(`${fn}(`), `${fn} раньше журнала`).toBeGreaterThan(at("recordReportExport("));
  });

  it("журнал пишется с нужным видом объекта и отказывает 503 при сбое записи", () => {
    expect(src).toContain(`entityType: "${entity}"`);
    expect(src).toMatch(/if \(!logged\) return fail\(503, "errReportAuditFailed"\)/);
  });

  it("наблюдатель провайдера без сессии поддержки файла не получает", () => {
    expect(src).toContain("isObserverWithoutSupport(session)");
  });
});
