import { describe, expect, it } from "vitest";
import type { SessionContext } from "@/types/database";
import { messages } from "@/lib/i18n/messages";
import { fuelScreenReportAllScope, pickTarget, REPORTS, rowAvailability, showReportsHub, visibleReports } from "./registry";

function s(access: Record<string, string>, extra: Partial<SessionContext> = {}): SessionContext {
  return {
    userId: "u", email: "", profile: null, membership: { is_owner: false, module_access: access } as never,
    organization: { id: "o" } as never, isPlatformAdmin: false, observerMode: false, supportMode: false,
    supportExpiresAt: null, billing: null, company: { id: "o" } as never,
    depots: [{ id: "o", name: "", isHead: true, federal_state: null }], scope: { all: false, eligible: false }, ...extra,
  } as SessionContext;
}

describe("реестр отчётов", () => {
  it("у каждой строки ключи названия и описания, у живой — ссылка", () => {
    for (const r of REPORTS) {
      expect(r.titleKey).toBeTruthy();
      expect(r.descKey).toBeTruthy();
      if (!r.soon) expect(r.href).toBeTruthy();
    }
  });
  // Ключи titleKey/descKey подставляются в t() динамически (t(locale, r.titleKey)),
  // поэтому статический сторож src/lib/i18n/keys-exist.test.ts их не видит —
  // опечатка тут не поймает ни один другой тест (тот же класс дыры, что закрывает
  // src/lib/personnel/job-roles.test.ts для JOB_ROLE_KEY).
  it("titleKey и descKey каждой строки есть в словаре", () => {
    for (const r of REPORTS) {
      expect(messages.de, `нет ключа ${r.titleKey} (строка ${r.id})`).toHaveProperty(r.titleKey);
      expect(messages.de, `нет ключа ${r.descKey} (строка ${r.id})`).toHaveProperty(r.descKey);
    }
  });
  it("право «Отчёты» видит всё", () => {
    expect(visibleReports(s({ reports: "view" })).map((r) => r.id)).toEqual(
      REPORTS.filter((r) => !r.userReaderOnly).map((r) => r.id),
    );
  });
  it("«Отчёты» без права «Рабочее время» не видит выгрузку времени; с правом — видит", () => {
    expect(visibleReports(s({ reports: "view" })).map((r) => r.id)).not.toContain("worktime_export");
    expect(visibleReports(s({ worktime: "view" })).map((r) => r.id)).toContain("worktime_export");
    expect(visibleReports(s({ reports: "view", worktime: "view" })).map((r) => r.id)).toContain("worktime_export");
  });
  it("владелец видит всё без явного права «Отчёты»", () => {
    const owner = s({});
    owner.membership = { is_owner: true, module_access: {} } as never;
    expect(visibleReports(owner).map((r) => r.id)).toEqual(REPORTS.map((r) => r.id));
  });
  it("админ (admin: edit) видит всё", () => {
    expect(visibleReports(s({ admin: "edit" })).map((r) => r.id)).toEqual(REPORTS.map((r) => r.id));
  });
  it("право одного модуля — только его выгрузка, без досье", () => {
    expect(visibleReports(s({ fuel: "view" })).map((r) => r.id)).toEqual([
      "fuel_transactions_export",
      "fuel_audit_export",
      "fuel_groups_export",
      "fuel_cards_export",
    ]);
  });
  it("месячный лист курьеров виден с правом «Планирование» и с правом «Отчёты», без обоих — нет", () => {
    expect(visibleReports(s({ scheduling: "view" })).map((r) => r.id)).toContain("courier_month_export");
    expect(visibleReports(s({ reports: "view" })).map((r) => r.id)).toContain("courier_month_export");
    expect(visibleReports(s({ fuel: "view" })).map((r) => r.id)).not.toContain("courier_month_export");
    expect(REPORTS.find((r) => r.id === "courier_month_export")).toMatchObject({
      href: "/api/tourenplanung/courier-month",
      module: "scheduling",
      format: "xlsx",
    });
  });
  it("нет ни reports, ни модулей с выгрузкой — хаба нет", () => {
    expect(showReportsHub(s({ inspection: "edit" }))).toBe(false);
  });
  it("провайдер-наблюдатель видит хаб (строки с пометкой «в сессии поддержки»)", () => {
    expect(showReportsHub(s({}, { membership: null, isPlatformAdmin: true, observerMode: true }))).toBe(true);
  });
  it("провайдер-наблюдатель в открытой сессии поддержки видит хаб полностью", () => {
    expect(
      visibleReports(s({}, { membership: null, isPlatformAdmin: true, observerMode: true, supportMode: true })).map(
        (r) => r.id,
      ),
    ).toEqual(REPORTS.map((r) => r.id));
  });
});

describe("доступность строки хаба (rowAvailability)", () => {
  it("«скоро» — soon у кого угодно, даже у владельца и наблюдателя в сессии поддержки", () => {
    // Строки «скоро» в реестре может не быть вовсе (все отчёты выпущены) — правило
    // проверяем на строке, помеченной «скоро» здесь: оно про сам флаг, а не про
    // конкретный отчёт.
    const soonRow = { ...REPORTS[0], soon: true };
    const owner = s({});
    owner.membership = { is_owner: true, module_access: {} } as never;
    expect(rowAvailability(owner, soonRow)).toBe("soon");
    const observerInSupport = s({}, { membership: null, isPlatformAdmin: true, observerMode: true, supportMode: true });
    expect(rowAvailability(observerInSupport, soonRow)).toBe("soon");
  });
  it("наблюдатель без сессии поддержки: каждая НЕ «скоро» строка — support_only, а не open", () => {
    const observer = s({}, { membership: null, isPlatformAdmin: true, observerMode: true, supportMode: false });
    for (const r of REPORTS) {
      expect(rowAvailability(observer, r), `строка ${r.id}`).toBe(r.soon ? "soon" : "support_only");
    }
  });
  it("наблюдатель В открытой сессии поддержки: каждая НЕ «скоро» строка открыта", () => {
    const observerInSupport = s({}, { membership: null, isPlatformAdmin: true, observerMode: true, supportMode: true });
    for (const r of REPORTS) {
      expect(rowAvailability(observerInSupport, r), `строка ${r.id}`).toBe(r.soon ? "soon" : "open");
    }
  });
  it("платформенный админ в СВОЕЙ организации без «Отчётов» и админа — строк досье нет, support_only нет (IS3)", () => {
    const own = s({ fuel: "view" }, { isPlatformAdmin: true, observerMode: false, supportMode: false });
    const rows = visibleReports(own);
    // Выгрузки модулей платформенному админу открывает hasModuleAccess, как и сами экраны модулей.
    expect(rows.map((r) => r.id)).toEqual(REPORTS.filter((r) => r.module !== null).map((r) => r.id));
    expect(rows.some((r) => r.group === "dossier")).toBe(false);
    for (const r of rows) expect(rowAvailability(own, r)).toBe("open");
  });
  it("платформенный админ в своей организации с правом «Отчёты» — досье открыто", () => {
    const own = s({ reports: "view" }, { isPlatformAdmin: true, observerMode: false, supportMode: false });
    const dossier = REPORTS.find((r) => r.id === "vehicle_dossier")!;
    expect(visibleReports(own)).toContain(dossier);
    expect(rowAvailability(own, dossier)).toBe("open");
  });
  it("support_only — только наблюдателю без сессии поддержки, никому больше", () => {
    const sessions = [
      s({ fuel: "view" }),
      s({ reports: "view" }),
      s({ fuel: "view" }, { isPlatformAdmin: true }),
      s({}, { membership: null, isPlatformAdmin: true, observerMode: true, supportMode: true }),
    ];
    for (const sess of sessions) for (const r of REPORTS) expect(rowAvailability(sess, r)).not.toBe("support_only");
  });
  it("обычный член с правом модуля видит свою выгрузку открытой", () => {
    const fuelMember = s({ fuel: "view" });
    const fuelRow = REPORTS.find((r) => r.id === "fuel_cards_export")!;
    expect(rowAvailability(fuelMember, fuelRow)).toBe("open");
  });
});

// «Все локации» (07.10): общий режим — только чтение по всем депо человека. Строка
// без allScope работает по одной локации — серая «Выбери локацию» со ссылкой туда.
describe("хаб в «Все локации»", () => {
  const owner = { is_owner: true, module_access: {} };
  const all = s(
    {},
    {
      membership: owner as never,
      depots: [
        { id: "H", name: "", isHead: true, federal_state: null },
        { id: "S", name: "Süd", isHead: false, federal_state: null },
      ],
      organization: { id: "H" } as never,
      scope: { all: true, eligible: true, orgIds: ["H", "S"], access: { H: owner, S: owner } },
    },
  );
  const row = (id: string) => REPORTS.find((r) => r.id === id)!;

  it("общие строки: досье, топливо на фирму, отсутствия, численность", () => {
    expect(REPORTS.filter((r) => r.allScope).map((r) => r.id).sort()).toEqual(
      [
        "vehicle_dossier",
        "employee_dossier",
        // Заправки, аудит, группы — таблицы головы (230, fuelHeadOf): общие на фирму.
        "fuel_transactions_export",
        "fuel_audit_export",
        "fuel_groups_export",
        "scheduling_export",
        "headcount_export",
      ].sort(),
    );
  });
  it("передачи карт читают одну локацию — «Выбери локацию» (07.10)", () => {
    expect(rowAvailability(all, row("fuel_cards_export"))).toBe("pick_location");
    expect(pickTarget(row("fuel_cards_export"))).toBe("/locations/pick?next=%2Freports%2Ffuel%3Freport%3Dcards");
  });
  it("экран топлива в общем виде: открыты только общие отчёты", () => {
    expect(["transactions", "audit", "groups", "cards"].filter(fuelScreenReportAllScope)).toEqual(["transactions", "audit", "groups"]);
  });
  it("ремонты — «Выбери локацию», численность — открыта", () => {
    expect(rowAvailability(all, row("maintenance_export"))).toBe("pick_location");
    expect(rowAvailability(all, row("headcount_export"))).toBe("open");
    for (const r of REPORTS) expect(rowAvailability(all, r), r.id).toBe(r.allScope ? "open" : "pick_location");
  });
  it("«Hauptstandort» = вся фирма (12.10): отчёт по одной локации открыт и помечен «только головная»", () => {
    const viaHead = { ...all, scope: { ...(all.scope as object), viaHead: true, pick: false } } as typeof all;
    expect(rowAvailability(viaHead, row("complaints_export"))).toBe("head_only");
    // Ремонты — общие на фирму: файл и из головной покрывает всё, пометки нет.
    expect(rowAvailability(viaHead, row("maintenance_export"))).toBe("open");
    expect(rowAvailability(viaHead, row("headcount_export"))).toBe("open");
    for (const r of REPORTS) expect(rowAvailability(viaHead, r), r.id).toBe(r.allScope || r.companyWide ? "open" : "head_only");
  });
  it("в обычном режиме pick_location не бывает", () => {
    const owner1 = s({}, { membership: owner as never });
    for (const r of REPORTS) expect(rowAvailability(owner1, r)).toBe("open");
  });
  it("«скоро» сильнее «Выбери локацию»: обещанного экрана нет ни в одной локации", () => {
    expect(rowAvailability(all, { ...row("maintenance_export"), soon: true })).toBe("soon");
  });
  it("наблюдатель без сессии поддержки — support_only сильнее «Выбери локацию»", () => {
    const odd = { ...all, membership: null, isPlatformAdmin: true, observerMode: true, supportMode: false } as SessionContext;
    expect(rowAvailability(odd, row("maintenance_export"))).toBe("support_only");
  });
  it("куда ведёт «Выбери локацию»: страница отчёта — на неё, файл /api — на хаб отчётов", () => {
    expect(pickTarget(row("fleet_usage_export"))).toBe("/locations/pick?next=%2Ffleet%2Fusage");
    expect(pickTarget(row("worktime_export"))).toBe("/locations/pick?next=%2Fworktime");
    // Файл после выбора скачался бы, а человек остался бы на служебной странице.
    expect(pickTarget(row("maintenance_export"))).toBe("/locations/pick?next=%2Freports");
    expect(pickTarget(row("tourenplanung_export"))).toBe("/locations/pick?next=%2Freports");
  });
});
