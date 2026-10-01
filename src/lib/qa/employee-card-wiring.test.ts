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

  it("строка сотрудника — явным списком колонок, не select(\"*\") (спек 01.10)", () => {
    expect(card).toContain('from("employees").select(EMPLOYEE_CARD_COLUMNS)');
    expect(card).not.toMatch(/from\("employees"\)\.select\("\*"\)/);
    expect(card).toContain("as unknown as EmployeeCardRow");
    // Старый адрес одной строкой с 215 не читается.
    expect(card).not.toMatch(/\be\.address\b/);
  });

  it("Schwerbehinderung: читается только при hr и не провайдером, правится только при hr: edit (215)", () => {
    expect(card).toMatch(/const canSeeHealth = !session\.isPlatformAdmin && hasModuleAccess\(session, "hr"\)/);
    expect(card).toMatch(/const canEditHealth = canSeeHealth && canEditModule\(session, "hr"\)/);
    expect(card).toMatch(/canSeeHealth\s*\?\s*supabase\s*\.from\("employee_hr_health"\)/);
    expect(card).toMatch(/canEditHealth && !erased \?[\s\S]{0,80}<SevereDisabilityField/);
    expect(card).toContain('t(locale, "severeDisabilityProviderLocked")');
  });

  it("выгрузка DSGVO кладёт Schwerbehinderung только при hr или админе фирмы, не провайдеру (215)", () => {
    const data = readFileSync("src/lib/actions/employee-data.ts", "utf8");
    expect(data).toMatch(
      /const withHealth = !session\.isPlatformAdmin && \(isAdmin\(session\) \|\| hasModuleAccess\(session, "hr"\)\)/,
    );
    expect(data).toMatch(/withHealth\s*\?\s*supabase\s*\.from\("employee_hr_health"\)/);
    expect(data).toMatch(/\.\.\.\(withHealth\s*\?\s*\{ severe_disability:/);
  });

  it("Personalfragebogen: список и PDF — hr или админ, не наблюдателю без поддержки; ссылки — hr: edit", () => {
    expect(card).toMatch(
      /const showPfbTools =\s*hasModuleAccess\(session, "hr"\) && !\(session\.isPlatformAdmin && session\.observerMode && !session\.supportMode\)/,
    );
    expect(card).toContain('const canLinkPfbGaps = canEditModule(session, "hr")');
    // Сбой чтения здоровья — не «не указано»: пункт скрыт, строка с ошибкой.
    expect(card).toMatch(/canSeeHealth && !healthFailed \? \{ severe_disability: severeDisability \} : "hidden"/);
    expect(card).toContain('step="0.1"');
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
