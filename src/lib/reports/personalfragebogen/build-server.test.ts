// @vitest-environment node
// Personalfragebogen: что печатается в графах (pfbFields) и кто вправе скачать
// (гард по локации САМОГО сотрудника, как у досье). Люди и фирмы выдуманы.
import { describe, expect, it, vi } from "vitest";
import { holidaysBetween } from "@/lib/scheduling/holidays";
import type { SessionContext } from "@/types/database";
import { KNOWN_ACTION_ERRORS } from "@/lib/i18n/action-errors";
import { t } from "@/lib/i18n/messages";
import { personalfragebogenGaps, type PfbEmployee } from "@/lib/personnel/personalfragebogen-gaps";
import {
  buildPersonalfragebogenFile,
  PfbExportError,
  pfbFields,
  pfbRightsOfMembership,
  pfbSheet,
  type PfbExportDeps,
  type PfbFieldsInput,
} from "./build-server";

const EMP = "6f1c2a4e-1b7d-4c1a-9f3e-2d5b8a7c9e10";

const employee: PfbEmployee & { private_insured: boolean; employed_until: string | null } = {
  full_name: "Erika Beispiel",
  first_name: "Erika",
  last_name: "Beispiel",
  employee_code: "B-17",
  job_role: "driver",
  employment_type: "full_time",
  address_street: "Musterweg 3",
  address_postal_code: "10115",
  address_city: "Berlin",
  birth_name: "",
  birth_place: "",
  gender: "w",
  nationality: "RO",
  birth_date: "1990-02-03",
  social_security_number: "12030290B123",
  tax_id: "12345678901",
  health_insurance: "AOK Nordost",
  private_insured: false,
  iban: "DE02120300000000202051",
  employed_since: "2026-06-11",
  internship_started_on: null,
  employed_until: null,
  weekly_hours: 40,
  vacation_days_per_year: 20,
  other_employment: false,
  other_employment_marginal: null,
  probation: true,
  probation_months: 6,
  children_count: null,
};

const input = (over: Partial<PfbFieldsInput> = {}, emp: Partial<typeof employee> = {}): PfbFieldsInput => ({
  employee: { ...employee, ...emp },
  severeDisability: false,
  legalName: "Beispiel Logistik GmbH",
  vacation: null,
  calendar: { week: "mon_fri", holidays: new Set() },
  ...over,
});

describe("pfbFields — строки листа", () => {
  it("Elterneigenschaft: дети есть → ja; 0 и null → строки нет, никогда «nein»", () => {
    expect(pfbFields(input({}, { children_count: 2 })).elterneigenschaft).toBe("ja");
    expect(pfbFields(input({}, { children_count: 0 })).elterneigenschaft).toBeNull();
    expect(pfbFields(input({}, { children_count: null })).elterneigenschaft).toBeNull();
    expect(pfbFields(input({}, { children_count: 0 })).kinder).toBe("0");
    const kinder = (n: number | null) =>
      pfbSheet(pfbFields(input({}, { children_count: n })), [])
        .sections.flatMap((x) => x.rows)
        .find((r) => r.label === "Kinder")?.value;
    expect(kinder(2)).toBe("2 · Elterneigenschaft (PV): ja");
    expect(kinder(0)).toBe("0");
    expect(kinder(null)).toBeNull();
  });

  it("Praktikum: даты совпадают — практики не было, строки нет", () => {
    const f = pfbFields(input({}, { internship_started_on: "2026-06-11", employed_since: "2026-06-11" }));
    expect(f.praktikum).toBeNull();
    const rows = pfbSheet(f, []).sections.flatMap((x) => x.rows);
    expect(rows.find((r) => r.label === "Praktikum")).toBeUndefined();
  });

  it("Praktikum раньше договора: с начала по последний рабочий день перед Eintrittsdatum", () => {
    // Договор с четверга — практика до среды.
    expect(pfbFields(input({}, { internship_started_on: "2026-06-08", employed_since: "2026-06-11" })).praktikum).toBe(
      "08.06.–10.06.2026",
    );
    // Через границу года — обе даты полностью; договор с пн 05.01 → пт 02.01.
    expect(pfbFields(input({}, { internship_started_on: "2025-12-15", employed_since: "2026-01-05" })).praktikum).toBe(
      "15.12.2025–02.01.2026",
    );
  });

  it("Praktikum: реальный случай владельца — договор с пн 28.09 → практика до пт 25.09, а не до вс 27.09", () => {
    const dates = { internship_started_on: "2026-09-14", employed_since: "2026-09-28" };
    expect(pfbFields(input({}, dates)).praktikum).toBe("14.09.–25.09.2026");
    // Рабочая суббота у фирмы — практика до субботы.
    expect(pfbFields(input({ calendar: { week: "mon_sat", holidays: new Set() } }, dates)).praktikum).toBe(
      "14.09.–26.09.2026",
    );
  });

  it("Praktikum: праздники земли пропускаются (договор с Ostermontag → до четверга перед Karfreitag)", () => {
    const calendar = { week: "mon_fri" as const, holidays: holidaysBetween(2026, 2026, "BE") };
    expect(
      pfbFields(input({ calendar }, { internship_started_on: "2026-03-16", employed_since: "2026-04-06" })).praktikum,
    ).toBe("16.03.–02.04.2026");
  });

  it("Praktikum: последний рабочий день раньше начала практики (кривые данные) — только начало", () => {
    // Практика с воскресенья 27.09, договор с пн 28.09: рабочих дней практики нет.
    expect(
      pfbFields(input({}, { internship_started_on: "2026-09-27", employed_since: "2026-09-28" })).praktikum,
    ).toBe("27.09.2026");
  });

  it("стажёр без договора: «seit …», Eintrittsdatum пусто", () => {
    const f = pfbFields(input({}, { internship_started_on: "2026-06-08", employed_since: null }));
    expect(f.praktikum).toBe("seit 08.06.2026");
    expect(f.eintrittsdatum).toBeNull();
  });

  it("стажёр ушёл без договора (Ende des Praktikums): практика по дату ухода, а не «seit …»", () => {
    const f = pfbFields(
      input({}, { internship_started_on: "2026-10-19", employed_since: null, employed_until: "2026-10-30" }),
    );
    expect(f.praktikum).toBe("19.10.–30.10.2026");
    expect(f.eintrittsdatum).toBeNull();
    // Дата ухода раньше начала (кривые данные) — конец не выдумываем.
    expect(
      pfbFields(input({}, { internship_started_on: "2026-10-19", employed_since: null, employed_until: "2026-10-10" }))
        .praktikum,
    ).toBe("seit 19.10.2026");
  });

  it("Beschäftigungsart: немецкое слово для каждого вида, unknown — пусто", () => {
    expect(pfbFields(input({}, { employment_type: "full_time" })).beschaeftigungsart).toBe("Vollzeit");
    expect(pfbFields(input({}, { employment_type: "part_time" })).beschaeftigungsart).toBe("Teilzeit");
    expect(pfbFields(input({}, { employment_type: "mini_job" })).beschaeftigungsart).toBe("Minijob");
    expect(pfbFields(input({}, { employment_type: "managing_director" })).beschaeftigungsart).toBe(
      "Mitarbeitender Geschäftsführer",
    );
    // temporary — в смысле Marktzugang (210, facts.ts): kurzfristige
    // Beschäftigung, а не «befristet» — бухгалтер ведёт их по-разному.
    expect(pfbFields(input({}, { employment_type: "temporary" })).beschaeftigungsart).toBe(
      "Kurzfristige Beschäftigung",
    );
    for (const t of ["lent_out", "borrowed"] as const) {
      expect(pfbFields(input({}, { employment_type: t })).beschaeftigungsart).toBeTruthy();
    }
    expect(pfbFields(input({}, { employment_type: "unknown" })).beschaeftigungsart).toBeNull();
  });

  it("Firma: пустой legal_name — ничего взамен, но пробел «Firma» в листе, как в карточке", () => {
    expect(pfbFields(input({ legalName: "  " })).firma).toBeNull();
    expect(pfbFields(input()).firma).toBe("Beispiel Logistik GmbH");
    // Тот же список пробелов, что у блока карточки: число пунктов совпадает.
    const data = input({ legalName: "" });
    const gaps = personalfragebogenGaps(data.employee, { severe_disability: false }, { legal_name: "" });
    if (gaps === "agency") throw new Error("unexpected");
    const sheet = pfbSheet(pfbFields(data), gaps);
    expect(sheet.company).toBeNull();
    expect(sheet.missing).toEqual(["Firma"]);
    expect(sheet.missing).toHaveLength(gaps.length);
  });

  it("Geschlecht: d → «divers»", () => {
    expect(pfbFields(input({}, { gender: "d" })).geschlecht).toBe("divers");
    expect(pfbFields(input({}, { gender: "m" })).geschlecht).toBe("männlich");
    expect(pfbFields(input({}, { gender: null })).geschlecht).toBeNull();
  });

  it("Resturlaub — только при известном переносе больше нуля", () => {
    expect(pfbFields(input({ vacation: { year: 2026, carry: 4.5, carryUnknown: false } })).resturlaub).toEqual({
      label: "Resturlaub aus 2025",
      value: "4,5 Tage",
    });
    expect(pfbFields(input({ vacation: { year: 2026, carry: 0, carryUnknown: false } })).resturlaub).toBeNull();
    expect(pfbFields(input({ vacation: { year: 2026, carry: 3, carryUnknown: true } })).resturlaub).toBeNull();
    expect(pfbFields(input({ vacation: null })).resturlaub).toBeNull();
    expect(pfbFields(input()).urlaubsanspruch).toBe("20 Tage/Jahr");
  });

  it("ушедший: год ухода, право из снимка года и «Offen bei Austritt» (/qa 01.10)", () => {
    const f = pfbFields(
      input({
        vacation: {
          year: 2026,
          carry: 4,
          carryUnknown: false,
          entitlementDays: 24,
          exit: { date: "2026-10-31", remaining: 10 },
        },
      }),
    );
    expect(f.resturlaub).toEqual({ label: "Resturlaub aus 2025", value: "4 Tage" });
    expect(f.austritt).toEqual({ label: "Offen bei Austritt (31.10.2026)", value: "10 Tage" });
    expect(f.urlaubsanspruch).toBe("24 Tage/Jahr");
    const urlaub = pfbSheet(f, []).sections.flatMap((x) => x.rows).map((r) => r.label);
    expect(urlaub).toContain("Offen bei Austritt (31.10.2026)");
    // Перенос года ухода неизвестен — и остаток при уходе неизвестен.
    expect(
      pfbFields(input({ vacation: { year: 2026, carry: 0, carryUnknown: true, exit: { date: "2026-10-31", remaining: 3 } } }))
        .austritt,
    ).toBeNull();
    // Работающий — строки нет.
    expect(pfbFields(input({ vacation: { year: 2026, carry: 4, carryUnknown: false } })).austritt).toBeNull();
  });

  it("имя, подстрока, Geburtsname — только если отличается", () => {
    const f = pfbFields(input());
    expect(f.name).toBe("Erika Beispiel");
    expect(pfbSheet(f, []).subline).toBe("Fahrer · Vollzeit seit 11.06.2026");
    expect(pfbFields(input({}, { birth_name: "Muster" })).geburtsname).toBe("Muster");
    expect(pfbFields(input({}, { birth_name: "beispiel" })).geburtsname).toBeNull();
  });

  it("Personalnummer и Personengruppe не печатаются — их ведёт Lohnbüro в DATEV (решение владельца 01.10)", () => {
    // Номер в фикстуре задан (B-17), лист всё равно о нём молчит. Personengruppe
    // сборщик и не читает (её нет в PfbEmployee и в выборке колонок).
    const sheet = pfbSheet(pfbFields(input()), []);
    const printed = JSON.stringify(sheet);
    expect(printed).not.toContain("B-17");
    expect(printed).not.toContain("Personalnummer");
    expect(printed).not.toContain("Personengruppe");
  });

  it("номера форматтерами, страна по-немецки, PKV словами", () => {
    const f = pfbFields(input({}, { private_insured: true }));
    expect(f.iban).toBe("DE02 1203 0000 0000 2020 51");
    expect(f.staatsangehoerigkeit).toBe("Rumänien");
    expect(f.krankenkasse).toBe("AOK Nordost (privat versichert)");
    expect(f.geburtsdatum).toBe("03.02.1990");
    expect(f.probezeit).toBe("ja · 6 Monate");
    expect(f.weitereBeschaeftigung).toBe("nein");
    expect(pfbFields(input({}, { other_employment: true, other_employment_marginal: true })).weitereBeschaeftigung).toBe(
      "ja · geringfügig",
    );
    expect(f.wochenstunden).toBe("40 Std.");
  });

  it("Schwerbehindert: провайдеру строки нет, «не указано» — «—»", () => {
    const rows = (sd: PfbFieldsInput["severeDisability"]) =>
      pfbSheet(pfbFields(input({ severeDisability: sd })), []).sections.flatMap((x) => x.rows);
    expect(rows("hidden").find((r) => r.label === "Schwerbehindert")).toBeUndefined();
    expect(rows(null).find((r) => r.label === "Schwerbehindert")?.value).toBeNull();
    expect(rows(true).find((r) => r.label === "Schwerbehindert")?.value).toBe("ja");
  });

  it("Fehlende Angaben — подписями граф, фирма тоже; Verleiher вместо списка", () => {
    const sheet = pfbSheet(pfbFields(input()), [
      { field: "tax_id", key: "taxId", anchor: "tax_id" },
      { field: "company_legal_name", key: "x", anchor: "" },
    ]);
    expect(sheet.missing).toEqual(["Steuer-ID", "Firma"]);
    const agency = pfbSheet(pfbFields(input()), "agency");
    expect(agency.agency).toBe(true);
    expect(agency.missing).toEqual([]);
  });

  it("сотрудник без единого поля — строки на месте с пустыми значениями, без падения", () => {
    const empty = pfbFields({
      employee: {
        ...employee,
        full_name: "", first_name: "", last_name: "", employee_code: null, employment_type: "unknown",
        address_street: "", address_postal_code: "", address_city: "", gender: null, nationality: null,
        birth_date: null, social_security_number: "", tax_id: "", health_insurance: "", iban: "",
        employed_since: null, weekly_hours: null, vacation_days_per_year: null, other_employment: null,
        probation: null, probation_months: null,
      },
      severeDisability: null,
      legalName: "",
      vacation: null,
      calendar: { week: "mon_fri", holidays: new Set() },
    });
    const sheet = pfbSheet(empty, []);
    expect(sheet.company).toBeNull();
    expect(sheet.name).toBe("—");
    expect(sheet.subline).toBe("Fahrer");
    const rows = sheet.sections.flatMap((x) => x.rows);
    expect(rows.find((r) => r.label === "IBAN")?.value).toBeNull();
    expect(rows.find((r) => r.label === "Steuer-ID")?.value).toBeNull();
    expect(rows.find((r) => r.label === "Urlaubsanspruch")?.value).toBeNull();
  });
});

describe("pfbRightsOfMembership", () => {
  const m = (module_access: Record<string, unknown>, over = {}) => ({ is_owner: false, is_active: true, module_access, ...over });
  it("hr view и edit скачивают со здоровьем; fleet — нет", () => {
    expect(pfbRightsOfMembership(m({ hr: "view" }), { isPlatformAdmin: false })).toEqual({ download: true, health: true });
    expect(pfbRightsOfMembership(m({ hr: "edit" }), { isPlatformAdmin: false })).toEqual({ download: true, health: true });
    expect(pfbRightsOfMembership(m({ fleet: "edit" }), { isPlatformAdmin: false }).download).toBe(false);
  });
  it("админ фирмы — да; выключенное членство и его отсутствие — нет", () => {
    expect(pfbRightsOfMembership(m({}, { is_owner: true }), { isPlatformAdmin: false }).download).toBe(true);
    expect(pfbRightsOfMembership(m({ admin: "edit" }), { isPlatformAdmin: false }).download).toBe(true);
    expect(pfbRightsOfMembership(m({ hr: "edit" }, { is_active: false }), { isPlatformAdmin: false }).download).toBe(false);
    expect(pfbRightsOfMembership(null, { isPlatformAdmin: false }).download).toBe(false);
  });
  it("провайдер — скачивает, но без Schwerbehinderung", () => {
    expect(pfbRightsOfMembership(null, { isPlatformAdmin: true })).toEqual({ download: true, health: false });
  });
});

// ── Гард выгрузки ──────────────────────────────────────────────────────────
const session = (over: Partial<SessionContext> = {}) =>
  ({
    userId: "u1",
    profile: { locale: "de" },
    organization: { id: "org1", timezone: "Europe/Berlin" },
    company: { id: "org1", name: "Beispiel" },
    membership: { is_owner: false, is_active: true, module_access: { hr: "view" } },
    depots: [{ id: "org1" }, { id: "org2" }],
    isPlatformAdmin: false,
    observerMode: false,
    supportMode: false,
    scope: { all: false, eligible: false },
    ...over,
  }) as unknown as SessionContext;

function deps(over: Partial<PfbExportDeps> = {}, membership: Record<string, unknown> | null = { hr: "view" }) {
  const bucket = {
    upload: vi.fn(async () => ({ data: {}, error: null })),
    createSignedUrl: vi.fn(async () => ({ data: { signedUrl: "https://s.example/signed" }, error: null })),
    list: vi.fn(async () => ({ data: [], error: null })),
    remove: vi.fn(async () => ({ data: [], error: null })),
  };
  const db = { storage: { from: vi.fn(() => bucket) } };
  const d: PfbExportDeps = {
    adminDb: vi.fn(() => db as never),
    findEmployeeOrg: vi.fn(async (_db, _id, orgIds: string[]) => (orgIds.includes("org2") ? "org2" : null)),
    findMembership: vi.fn(async () =>
      membership ? { is_owner: false, is_active: true, module_access: membership } : null,
    ),
    collect: vi.fn(async () => ({
      employee: { ...employee, id: EMP, organization_id: "org2" },
      severeDisability: false,
      legalName: "Beispiel Logistik GmbH",
      vacation: null,
      calendar: { week: "mon_fri" as const, holidays: new Set<string>() },
      timezone: "Europe/Berlin",
    })),
    audit: vi.fn(async () => true),
    render: vi.fn(async () => Buffer.from("%PDF-1.7")),
    now: () => new Date("2026-10-01T10:00:00Z"),
    uuid: () => "11111111-2222-4333-8444-555555555555",
    ...over,
  };
  return { d, bucket };
}

async function status(p: Promise<unknown>): Promise<number | "ok"> {
  try {
    await p;
    return "ok";
  } catch (e) {
    if (e instanceof PfbExportError) return e.status;
    throw e;
  }
}

describe("buildPersonalfragebogenFile — гард", () => {
  it("нет сессии — 401, сервисный ключ не создаётся", async () => {
    const { d } = deps();
    expect(await status(buildPersonalfragebogenFile(null, EMP, d))).toBe(401);
    expect(d.adminDb).not.toHaveBeenCalled();
  });

  it("кривой id — 400 до базы", async () => {
    const { d } = deps();
    expect(await status(buildPersonalfragebogenFile(session(), "x' or 1=1", d))).toBe(400);
    expect(d.adminDb).not.toHaveBeenCalled();
  });

  it("только автопарк в локации сотрудника — 403, данные не читаются", async () => {
    const { d } = deps({}, { fleet: "edit" });
    expect(await status(buildPersonalfragebogenFile(session(), EMP, d))).toBe(403);
    expect(d.collect).not.toHaveBeenCalled();
    expect(d.audit).not.toHaveBeenCalled();
  });

  it("hr в АКТИВНОЙ локации, но не в локации сотрудника — 403", async () => {
    // Активная локация org1 с hr, сотрудник в org2, где у человека только fleet.
    const { d } = deps({}, { fleet: "view" });
    expect(await status(buildPersonalfragebogenFile(session(), EMP, d))).toBe(403);
    expect(d.findMembership).toHaveBeenCalledWith(expect.anything(), "u1", "org2");
  });

  it("hr view — 200: журнал, файл, ссылка; здоровье читается", async () => {
    const { d, bucket } = deps();
    const r = await buildPersonalfragebogenFile(session(), EMP, d);
    expect(r).toEqual({ url: "https://s.example/signed", fileName: "Personalfragebogen – Beispiel Erika – Beispiel – 01.10.2026.pdf" });
    expect(d.collect).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ orgId: "org2", companyId: "org1", withHealth: true }));
    expect(d.audit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ organizationId: "org2", entityType: "employee", entityId: EMP, report: "personalfragebogen" }),
    );
    expect(bucket.upload).toHaveBeenCalledWith(
      expect.stringMatching(/^org2\/personalfragebogen\/.+\.pdf$/),
      expect.anything(),
      expect.objectContaining({ contentType: "application/pdf", upsert: false }),
    );
    // В подписанную ссылку — только ASCII: storage-js кодирует `download` дважды (П1).
    expect(bucket.createSignedUrl).toHaveBeenCalledWith(expect.any(String), 600, {
      download: "Personalfragebogen_Beispiel_Erika_Beispiel_01.10.2026.pdf",
    });
  });

  it("имя файла — из full_name, когда first/last пусты (старые записи)", async () => {
    const { d } = deps({
      collect: vi.fn(async () => ({
        employee: { ...employee, first_name: "", last_name: "", full_name: "Ion Muster", id: EMP, organization_id: "org2" },
        severeDisability: false,
        legalName: "",
        vacation: null,
        calendar: { week: "mon_fri" as const, holidays: new Set<string>() },
        timezone: "Europe/Berlin",
      })),
    });
    expect((await buildPersonalfragebogenFile(session(), EMP, d)).fileName).toBe("Personalfragebogen – Muster Ion – Beispiel – 01.10.2026.pdf");
  });

  it("сотрудник чужой организации (вне границы) — 403, а не «не найдено» с данными", async () => {
    const { d } = deps({ findEmployeeOrg: vi.fn(async () => null) });
    expect(await status(buildPersonalfragebogenFile(session(), EMP, d))).toBe(403);
    expect(d.collect).not.toHaveBeenCalled();
  });

  it("провайдер в сессии поддержки — скачивает без здоровья", async () => {
    const { d } = deps();
    const s = session({
      isPlatformAdmin: true,
      observerMode: true,
      supportMode: true,
      membership: null,
      organization: { id: "org2", timezone: "Europe/Berlin" } as never,
      depots: [],
    });
    await buildPersonalfragebogenFile(s, EMP, d);
    expect(d.findMembership).not.toHaveBeenCalled();
    expect(d.collect).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ withHealth: false }));
  });

  it("журнал не записался — 503, файла нет", async () => {
    const { d, bucket } = deps({ audit: vi.fn(async () => false) });
    expect(await status(buildPersonalfragebogenFile(session(), EMP, d))).toBe(503);
    expect(d.render).not.toHaveBeenCalled();
    expect(bucket.upload).not.toHaveBeenCalled();
  });

  it("отказ прав называет право «Personal», а не «Berichte» (/qa 01.10)", async () => {
    const { d } = deps({}, { fleet: "edit" });
    await expect(buildPersonalfragebogenFile(session(), EMP, d)).rejects.toMatchObject({ status: 403, code: "pfbErrNoRight" });
    const { d: d2 } = deps({ findEmployeeOrg: vi.fn(async () => null) });
    await expect(buildPersonalfragebogenFile(session(), EMP, d2)).rejects.toMatchObject({ code: "pfbErrNoRight" });
    expect(KNOWN_ACTION_ERRORS.has("pfbErrNoRight")).toBe(true);
    expect(t("de", "pfbErrNoRight")).toContain("„Personal“");
  });

  it("стёртый по ст. 17 — отказ своим кодом, без журнала и файла (/qa 01.10)", async () => {
    const { d, bucket } = deps({
      collect: vi.fn(async () => ({
        employee: { ...employee, id: EMP, organization_id: "org2" },
        severeDisability: false,
        legalName: "",
        vacation: null,
        calendar: { week: "mon_fri" as const, holidays: new Set<string>() },
        timezone: "Europe/Berlin",
        erased: true,
      })),
    });
    await expect(buildPersonalfragebogenFile(session(), EMP, d)).rejects.toMatchObject({ status: 410, code: "pfbErrErased" });
    expect(d.audit).not.toHaveBeenCalled();
    expect(bucket.upload).not.toHaveBeenCalled();
    expect(KNOWN_ACTION_ERRORS.has("pfbErrErased")).toBe(true);
  });

  it("read-only подписка — скачивание разрешено (это чтение)", async () => {
    const { d } = deps();
    const s = session({ billing: { accessLevel: "read_only" } as never });
    expect(await status(buildPersonalfragebogenFile(s, EMP, d))).toBe("ok");
  });
});
