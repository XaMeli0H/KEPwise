// Сторож проводки карточки сотрудника и экрана отпуска (ночной аудит 27.09).
// Поведение кнопок и действий проверяют свои тесты; здесь — что страница
// передаёт им правильные права и читает правильные строки.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const card = readFileSync("src/app/(app)/employees/[id]/page.tsx", "utf8");
const scheduling = readFileSync("src/app/(app)/scheduling/page.tsx", "utf8");
const dossier = readFileSync("src/lib/reports/employee/collect-server.ts", "utf8");

describe("карточка сотрудника", () => {
  it("форма правки — действие из src/lib/actions, а не server action страницы (S1-H1, L12)", () => {
    expect(card).toContain("saveEmployeeCard.bind(null, id)");
    expect(card).not.toMatch(/async function updateDetails/);
    expect(card).not.toMatch(/vacation_days_adjustment:/);
  });

  it("остаток: step=\"any\" и формат языка (S1-M2)", () => {
    expect(card).toMatch(/name="vacation_balance"[\s\S]{0,300}step="any"/);
    expect(card).toMatch(/name="vacation_carry"[\s\S]{0,300}step="any"/);
    // Дни отпуска в факте — в формате языка (числа уже округлены vacationFact).
    expect(card).toContain("vacationFact(vacation)");
    expect(card).toMatch(/: formatDays\(Number\(n\), locale\)/);
  });

  it("отпуск — из гроссбуха по годам, не из старой поправки на employees (спек 01.10)", () => {
    for (const page of [card, scheduling]) {
      expect(page).toContain("loadVacationLedgers(");
      expect(page).not.toMatch(/vacation_days_adjustment|vacation_adjustment_year|remainingVacation\(/);
    }
  });

  it("стирание — админ с правом записи; выгрузка — и под read-only (LM7)", () => {
    expect(card).toMatch(/const canEraseData = isAdmin\(session\) && canWrite\(session\)/);
    expect(card).toMatch(/const canExportData = isAdmin\(session\) \|\| canEdit/);
    // Стирание — только у сотрудника в архиве (решение владельца 29.09): у
    // работающего внизу пара «Выгрузить данные» · «Уволить сотрудника».
    expect(card).toContain("canErase={canEraseData && !!e.archived_at}");
    expect(card).toContain("aside={canExportData ? <EmployeeDataActions employeeId={id} canExport wide /> : undefined}");
  });

  it("«Восстановить» не показывается стёртому (S2-M5)", () => {
    expect(card).toMatch(/e\.archived_at && erased \?[\s\S]{0,300}employeeErasedNoRestore[\s\S]{0,200}: e\.archived_at \?/);
  });

  it("штрафы, ДТП и акты — по локациям компании, файлы — служебным ключом по папке (S3-M5, S2-M2)", () => {
    expect(card).toMatch(/from\("fines"\)[\s\S]{0,200}\.in\("organization_id", readableOrgIds\)/);
    expect(card).toMatch(/from\("accidents"\)[\s\S]{0,400}\.in\("organization_id", readableOrgIds\)/);
    expect(card).toContain("getHandoverHistory(readableOrgIds");
    expect(card).toContain('employeeFileSignedUrls(companyOrg, id, "employee-docs"');
    expect(card).not.toMatch(/getSignedUrls?\(/);
  });

  it("аккаунт в другой локации доходит до секции доступа (S2-M3)", () => {
    expect(card).toContain("linkedElsewhere={linkedElsewhere}");
  });
});

describe("экран «Добавить отсутствие» открыт кадровику без планирования (S1-M3)", () => {
  it("гард пропускает showAddLeave, календарь — только право «Планирование»", () => {
    expect(scheduling).toMatch(/if \(!canSeeCalendar && !showAddLeave\)/);
    expect(scheduling).toMatch(/safeNextPath\(sp\.back, canSeeCalendar \? "\/scheduling" : "\/employees"\)/);
  });
});

describe("досье: штрафы, ДТП, закрепления и передачи — по локациям компании (S3-M5)", () => {
  it.each(["fines", "accidents", "vehicle_assignments", "vehicle_handovers", "fuel_card_handovers"])("%s", (table) => {
    const re = new RegExp(`from\\("${table}"\\)[^\\n]*\\.in\\("organization_id", companyOrgIds\\)`);
    expect(dossier).toMatch(re);
  });
});
