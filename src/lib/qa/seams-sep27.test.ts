import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { companySupportState } from "@/lib/platform/support-request";
import { APP_GUIDE } from "@/lib/assistant/app-guide";

/**
 * Стыки между ночными волнами правок 27.09 — места, где каждая волна верна сама по себе,
 * а вместе расходились. По исходнику: правило дороже кода, потерять его легко.
 */
const read = (f: string) => readFileSync(f, "utf8");

describe("фото сотрудника после переезда", () => {
  it("списки берут адрес фото через employeePhotoHrefs (сверка папки под локациями компании)", () => {
    // Списки сотрудников и парка с 03.10 собирают общие загрузчики
    // (`roster-view.tsx`, `fleet-view.tsx`): их зовут и страница, и колонка ПК.
    for (const f of [
      "src/lib/personnel/roster-view.tsx",
      "src/lib/fleet/fleet-view.tsx",
      "src/app/(app)/fleet/[id]/page.tsx",
    ]) {
      const src = read(f);
      // С 25.10 — постоянный адрес `/employees/<id>/photo` вместо подписанной ссылки:
      // та же сверка папки, но браузер держит фото в кэше.
      expect(src, f).toContain("employeePhotoHrefs(");
      expect(src, f).not.toMatch(/getSignedUrls\([^)]*photo_path/);
    }
  });

  it("адрес фото — только папка employees ЭТОГО сотрудника под локациями компании", () => {
    const src = read("src/lib/personnel/sick-notes-server.ts");
    const fn = src.slice(src.indexOf("export async function employeePhotoHrefs"));
    expect(fn).toContain('isCompanyEmployeePath(r.photo_path, orgIds, r.id, "employees")');
  });

  it("старое фото снимается по локациям компании, ошибки — ActionError", () => {
    const src = read("src/lib/actions/employee-photo.ts");
    expect(src).toContain("companyOrgIdsOf(");
    expect(src).toContain('removeEmployeeFiles(companyOrgIds, employeeId, "employees"');
    expect(src).not.toContain("throw new Error(");
  });
});

describe("кабинет платформы: строка локации — по компании", () => {
  it("согласие — флаг головной, запрос — на любой организации компании", () => {
    const pending = new Set(["depot-2"]);
    expect(
      companySupportState({ headSupportEnabled: true, companyOrgIds: ["head", "depot-1", "depot-2"], pendingOrgIds: pending }),
    ).toEqual({ supportEnabled: true, requestPending: true });
    expect(
      companySupportState({ headSupportEnabled: false, companyOrgIds: ["head", "depot-1"], pendingOrgIds: pending }),
    ).toEqual({ supportEnabled: false, requestPending: false });
  });

  it("строка не читает свой support_access_enabled", () => {
    const row = read("src/components/platform/org-row.tsx");
    expect(row).not.toMatch(/supportEnabled:\s*org\.support_access_enabled/);
    const page = read("src/app/(app)/platform/page.tsx");
    expect(page).toContain("headSupportEnabled: head.support_access_enabled");
    expect(page).not.toContain("requestPending={pendingReqOrgIds.has(o.id)}");
  });
});

describe("справочник ассистента: смена локации", () => {
  it("на карте KEPgeo шапки нет — справочник не шлёт «в шапку» с этого экрана", () => {
    expect(APP_GUIDE).not.toContain("переключи локацию в шапке");
    // С 29.09 списка в «Инструментах» нет — ведём в шапку ДРУГОГО раздела.
    expect(APP_GUIDE).not.toContain("локацию переключишь в «Инструментах»");
    expect(APP_GUIDE).toContain("локацию переключишь по названию компании в шапке любого другого");
  });
  it("при одной фирме и нескольких локациях переключатель в шапке есть", () => {
    expect(APP_GUIDE).not.toContain("Если фирма одна — ни кнопки, ни переключателя нет.");
    expect(APP_GUIDE).toContain("Если фирма одна, а локаций несколько");
  });
});

describe("карточка сотрудника: почты по id, а не первой страницей", () => {
  it("нет listUsers, есть emailsByUserIds", () => {
    const src = read("src/app/(app)/employees/[id]/page.tsx");
    expect(src).not.toMatch(/\.listUsers\(/);
    expect(src).toContain("emailsByUserIds(");
  });
});
