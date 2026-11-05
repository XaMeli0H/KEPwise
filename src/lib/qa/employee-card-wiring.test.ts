// Сторож проводки карточки сотрудника и экрана отпуска (ночной аудит 27.09).
// Поведение кнопок и действий проверяют свои тесты; здесь — что страница
// передаёт им правильные права и читает правильные строки.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { t } from "@/lib/i18n/messages";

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
    expect(card).toContain("vacationFact(factVacation, {");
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

  it("Warenschaden: только при claims или админе, по локациям компании, в общей волне (UHB 18.10)", () => {
    expect(card).toMatch(/const canSeeWarenschaden = isAdmin\(session\) \|\| hasModuleAccess\(session, "claims"\)/);
    expect(card).toMatch(/canSeeWarenschaden\s*\?\s*getEmployeeWarenschadenSummary\(readableOrgIds, id\)/);
    // В той же волне Promise.all, что штрафы и ДТП, а не отдельной ступенью после неё.
    expect(card).toMatch(/from\("accidents"\)[\s\S]{0,2000}getEmployeeWarenschadenSummary\(readableOrgIds[\s\S]{0,1500}\]\);\s*if \(!employee\)/);
    expect(card).toMatch(/canSeeWarenschaden \? \[\{ id: "emp-warenschaden"/);
    expect(card).toMatch(/\{canSeeWarenschaden \? \(\s*<CardBlock id="emp-warenschaden">/);
  });

  it("Fahrzeugschein: копии читаются только при праве автопарка или админе, в общей волне, блок и пункт оглавления", () => {
    expect(card).toMatch(/const canSeeDfz = isAdmin\(session\) \|\| hasModuleAccess\(session, "fleet"\)/);
    expect(card).toMatch(/canSeeDfz\s*\?\s*getEmployeeDfzCopies\(supabase, readableOrgIds, id\)/);
    expect(card).toMatch(/canSeeDfz \? \[\{ id: "emp-dfz"/);
    expect(card).toMatch(/\{canSeeDfz \? \(\s*<CardBlock id="emp-dfz">/);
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

// /qa 01.10 (перенос отпуска и Personalfragebogen): проводка находок, которые
// чистые тесты не видят — что страница и сборщики передают нужные признаки.
describe("отпуск и Personalfragebogen — проводка (/qa 01.10)", () => {
  const pfb = readFileSync("src/lib/reports/personalfragebogen/build-server.ts", "utf8");
  const rollback = readFileSync("src/lib/actions/import-archive.ts", "utf8");
  const reminders = readFileSync("src/lib/reminders/query.ts", "utf8");
  const actions = readFileSync("src/lib/actions/employees.ts", "utf8");

  it("ушедший: карточка и PDF берут год факта из factYearOf (год ухода), а не текущий", () => {
    expect(card).toContain("factYearOf(vacationLedger, today)");
    expect(card).toMatch(/vacationFact\(factVacation, \{\s*exit: factYear\.exit/);
    expect(pfb).toContain("factYearOf(ledger, todayIn(org.timezone, args.now))");
    expect(pfb).toMatch(/exit: fy\.exit \? \{ date: fy\.exit, remaining: bal\.remaining \}/);
  });

  it("якорь снимается галочкой «Berechnung übernehmen», а не кнопкой (Enter)", () => {
    expect(card).toMatch(/anchorApplies && \([\s\S]{0,120}name="vacation_anchor_reset"/);
    expect(card).not.toMatch(/<button[^>]*name="vacation_anchor_reset"/);
    expect(actions).toContain('anchorReset: read("vacation_anchor_reset") === "1"');
  });

  it("полночь 31.12: форма шлёт свой год, действие сверяет его до записи отпуска", () => {
    expect(card).toContain('<input type="hidden" name="vacation_year" value={year} />');
    expect(actions).toContain('vacationYearStale(read("vacation_year"), year, yearWrite)');
    // Не redirect (17.10): адрес с отметкой возвращается форме (`LeaveForm`), та закрывает экран
    // правки шагом назад — иначе «Назад» с карточки снова открывал форму.
    expect(actions).toMatch(/if \(yearStale\) return `\/employees\/\$\{employeeId\}\?vacationYearChanged=1`;\s*const beforeRow/);
    expect(card).toContain('t(locale, "vacationYearChanged")');
  });

  it("поля остатка скрыты (стажёр, договор с будущего года) — та же подсказка, что в форме добавления", () => {
    expect(card).toMatch(/vacationFieldsShown \?[\s\S]{0,4000}exited \|\| leftBeforeYear \? "vacationExitNoEdit" : "vacationBalanceNotNow"/);
  });

  it("стёртый по ст. 17: ни списка пробелов, ни PDF в карточке; маршрут отказывает", () => {
    expect(card).toMatch(/const pfbGaps: PfbGap\[\] \| "agency" \| null = showPfbTools && !erased/);
    expect(card).toContain("erased={erased}");
    expect(pfb).toMatch(/if \(data\.erased\) throw new PfbExportError\(410, "pfbErrErased"\)/);
    expect(pfb).not.toContain('"rptErrNoRight"');
  });

  it("ушедший (дата позади, и в год ухода): полей остатка нет — они спорили бы с «offen bei Austritt»", () => {
    expect(card).toContain("const exited = factYear.exit != null;");
    expect(card).toContain("const vacationFieldsShown = vacationEditable && !leftBeforeYear && !exited;");
    // Поля и галочки отпуска — только под vacationFieldsShown.
    expect(card).toMatch(/\{vacationFieldsShown \? \([\s\S]{0,200}name="vacation_balance"/);
    expect(card).toContain('const carryApplies = vacation?.mode === "computed" && vacationFieldsShown;');
    expect(card).toContain('const anchorApplies = vacation?.mode === "anchor" && vacationFieldsShown;');
  });

  it("«Stand bei Übernahme nicht eingetragen» доходит до факта карточки (кроме ушедшего)", () => {
    expect(card).toContain("entryMissing: vacationLedger != null && !factYear.exit && needsBalanceEntry(vacationLedger, factYear.year)");
    expect(card).toMatch(/part\.muted \? "text-muted-foreground"/);
  });

  it("справочник ассистента называет право hr так же, как UI и отказ (t(\"hr\"))", () => {
    const guide = readFileSync("src/lib/assistant/app-guide.ts", "utf8");
    expect(guide).not.toMatch(/прав(о|а|ом) «(Сотрудники|Кадры)»/);
    expect(guide).not.toContain("«Кадры»");
    expect(guide).toContain(`право «${t("ru", "hr")}»`);
    expect(guide).toContain(`«${t("de", "hr")}»`);
  });

  it("откат импорта собирает строку через restorePatch (адрес снимков до 215)", () => {
    expect(rollback).toContain("const patch = restorePatch(row.table, row.before, SKIP_COLUMNS);");
  });

  it("напоминание зовёт через vacationMissingPeople (и «Stand bei Übernahme»)", () => {
    expect(reminders).toContain("return vacationMissingPeople(ledgers, names, vacationYear);");
  });

  it("/scheduling передаёт «права ещё нет» в подпись и подсказку", () => {
    expect(scheduling).toContain("notYet: ledger ? !balanceEditable(ledger.baseYear, thisYear) : false,");
    expect(scheduling).toContain("exited: ledger ? factYearOf(ledger, todayIn(tz)).exit != null : false,");
  });
});
