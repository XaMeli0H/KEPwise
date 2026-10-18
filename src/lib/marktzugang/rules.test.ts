import { describe, expect, it } from "vitest";
import type { MaDirector } from "@/types/database";
import {
  addWerktage,
  berlinDate,
  blockedDocs,
  consolidateKeyEvents,
  isCompletion,
  isGermanHoliday,
  dismissalFor,
  e2HeadcountDate,
  evaluateRules,
  findingHash,
  legalFormFromText,
  nameSimilarity,
  type Dismissal,
  type RuleConfig,
  type RuleDoc,
  type RuleProfile,
  type RulesInput,
} from "./rules";
import type { EngineFacts, Tracker } from "./trackers";
import { paysViaInsurer, type HeadcountRow } from "./facts";

const TODAY = "2026-09-29";

const CODES = [
  "R-A1", "R-A2", "R-A4", "R-A5", "R-C1", "R-C2", "R-C3", "R-C4", "R-C5",
  "R-D1", "R-D2", "R-D3", "R-D4", "R-D5", "R-D6", "R-D7", "R-D8",
  "R-E2", "R-E4", "R-E5", "R-E9", "R-E10", "R-E13", "R-F1", "R-F4", "R-F5", "R-F6", "R-F8", "R-G1",
];
const LISTS: Record<string, string[]> = {
  "R-A1": ["BNETZA", "PQKEP"],
  "R-A2": ["PQKEP", "AUFTRAGGEBER"],
  "R-D4": ["PQKEP"],
  "R-D7": ["BNETZA"],
  "R-E2": ["PQKEP", "AUFTRAGGEBER"],
  "R-E4": ["PQKEP", "AUFTRAGGEBER"],
  "R-E9": ["PQKEP", "AUFTRAGGEBER"],
  "R-E10": ["BNETZA"],
  "R-E13": ["PQKEP", "AUFTRAGGEBER"],
  "R-F1": ["PQKEP"],
  "R-F4": ["BNETZA"],
  "R-F5": ["BNETZA", "PQKEP"],
};
function rules(over: Partial<Record<string, Partial<RuleConfig>>> = {}): Map<string, RuleConfig> {
  return new Map(
    CODES.map((code) => [
      code,
      {
        code,
        enabled: true,
        severity: code === "R-D1" || code === "R-D7" || code === "R-A5" || code === "R-C3" ? "critical" : "warning",
        lists: LISTS[code] ?? [],
        params: code === "R-E2" ? { tolerance: 2, window_days: 21 } : code === "R-F5" ? { days: 365, pq_workdays: 10 } : {},
        blocking: code === "R-D1" || code === "R-D7",
        dismiss_by: "editor",
        ...over[code],
      } as RuleConfig,
    ]),
  );
}

let seq = 0;
function doc(p: Partial<RuleDoc> & { doc_type: string }): RuleDoc {
  seq++;
  return {
    id: `d${seq}`,
    instance_key: null,
    status: "ok",
    issued_on: "2026-06-25",
    valid_until: null,
    created_at: `2026-09-0${(seq % 9) + 1}T10:00:00Z`,
    restricted: false,
    extracted: {},
    ...p,
  };
}

/** Трекер из строк «документ засчитан в списке». */
function tracker(list: string, rows: { doc: RuleDoc; state?: string; instanceKey?: string | null }[]): Tracker {
  return {
    list: { code: list },
    items: rows.map((r) => ({
      key: `${list}:${r.doc.doc_type}:${r.instanceKey ?? ""}`,
      listCode: list,
      docTypes: [r.doc.doc_type],
      instanceKind: r.instanceKey ? "insurer" : "none",
      mandatory: true,
      warnDays: 30,
      rows: [{ instanceKey: r.instanceKey ?? null, state: r.state ?? "ok", doc: r.doc, docType: r.doc.doc_type, expiresOn: null, daysLeft: null, refreshForCheck: false, mark: null, undeterminedReason: null }],
    })),
    counts: { green: 0, yellow: 0, red: 0, gray: 0, missing: 0, unconfirmed: 0, undetermined: 0, marked: 0 },
    refreshForCheck: 0,
  } as unknown as Tracker;
}

const FACTS: EngineFacts = {
  hasEmployees: true,
  heavyVehicles: false,
  route: "documents",
  legalPerson: true,
  bnetzaFiled: true,
  insurers: ["AOK_NORDOST", "DAK", "AOK_SA"],
  directors: [],
  gemeinden: [],
  clients: ["GLS"],
};

const PROFILE: RuleProfile = {
  legal_name: "BRO Logistik GmbH",
  street: "Am Hafen 1",
  postal_code: "15711",
  city: "Königs Wusterhausen",
  branches: [],
  hr_number: "HRB 14698",
  legal_form_code: "gmbh",
  betriebsnummer: "92386388",
  extra_betriebsnummern: [],
  bnetza_status: "unknown",
  bnetza_route: null,
  elster_ready: true,
  bnetza_customer_reported_on: null,
  bnetza_applied_on: null,
  pq_reg_nr: "",
};

function run(over: Partial<RulesInput>) {
  return evaluateRules({
    rules: rules(),
    docs: [],
    trackers: [],
    facts: FACTS,
    profile: PROFILE,
    keyEvents: [],
    directors: [],
    subcontractors: [],
    gaps: [],
    headcountAt: null,
    today: TODAY,
    ...over,
  });
}
const codes = (fs: { rule: string }[]) => fs.map((f) => f.rule).sort();

describe("сравнение имени и формы", () => {
  it("BRO Logistics похоже на BRO Logistik, но не равно", () => {
    const s = nameSimilarity("BRO Logistics GmbH", "BRO Logistik GmbH");
    expect(s).toBeGreaterThan(0.6);
    expect(s).toBeLessThan(1);
    expect(nameSimilarity("bro logistik gmbh", "BRO Logistik GmbH")).toBe(1);
  });
  it("правовая форма из текста", () => {
    expect(legalFormFromText("GmbH & Co. KG")).toBe("gmbh_co_kg");
    expect(legalFormFromText("UG (haftungsbeschränkt)")).toBe("ug");
    expect(legalFormFromText("e.K.")).toBe("ek");
    expect(legalFormFromText("Stiftung")).toBeNull();
    expect(legalFormFromText("Gesellschaft mit beschränkter Haftung")).toBe("gmbh");
    expect(legalFormFromText("Unternehmergesellschaft (haftungsbeschränkt)")).toBe("ug");
  });
  it("Werktage — без воскресений", () => {
    // 28.09.2026 — понедельник; 10 Werktage (пн–сб), 03.10 — праздник → суббота
    // 10.10, а конец срока в субботу по § 193 BGB — понедельник 12.10 (T3).
    expect(addWerktage("2026-09-28", 10)).toBe("2026-10-12");
    // Рождество и Новый год не считаются; суббота 02.01.2027 → понедельник 04.01.
    expect(addWerktage("2026-12-18", 10)).toBe("2027-01-04");
    // Конец срока в будний день не двигается.
    expect(addWerktage("2026-09-29", 10)).toBe("2026-10-12");
    expect(isGermanHoliday("2026-04-03")).toBe(true); // Karfreitag
    expect(isGermanHoliday("2026-05-25")).toBe(true); // Pfingstmontag
    expect(berlinDate("2026-09-29T22:30:00Z")).toBe("2026-09-30");
  });
});

describe("C1/A5/C2 — адресат", () => {
  it("AOK Sachsen-Anhalt на «BRO Logistics» — C1, не A5", () => {
    const d = doc({ doc_type: "UB_KK", instance_key: "AOK_SA", extracted: { addressee_name: "BRO Logistics GmbH", addressee_address: "Am Hafen 1, 15711 KW" } });
    const f = run({ docs: [d], trackers: [tracker("PQKEP", [{ doc: d, instanceKey: "AOK_SA" }])] });
    expect(codes(f)).toEqual(["R-C1"]);
    expect(f[0].scope).toBe("live");
    expect(f[0].lists).toEqual(["PQKEP"]);
  });
  it("ИИ склеил имя с адресом, другой регистр — не находка (прогон BRO 29.09)", () => {
    const d = doc({ doc_type: "STEUER_FA", extracted: { addressee_name: "BRO LOGISTIK GmbH, Am Hafen 1, 15711 Königs Wusterhausen" } });
    expect(run({ docs: [d] })).toEqual([]);
    // Хвост стал адресом: чужой индекс теперь виден как C2, а не теряется.
    const moved = doc({ doc_type: "STEUER_FA", extracted: { addressee_name: "BRO LOGISTIK GmbH, Am Mostpfuhl 9, 12529 Schönefeld" } });
    expect(codes(run({ docs: [moved] }))).toEqual(["R-C2"]);
  });
  it("совсем другая фирма с чужим индексом — A5 critical", () => {
    const d = doc({ doc_type: "STEUER_FA", extracted: { addressee_name: "Müller Transporte", addressee_address: "Hauptstr. 3, 80331 München" } });
    const f = run({ docs: [d] });
    expect(codes(f)).toEqual(["R-A5"]);
    expect(f[0].severity).toBe("critical");
  });
  it("имя до переименования из журнала — не находка", () => {
    const d = doc({ doc_type: "IHK", extracted: { addressee_name: "BRO Transporte GmbH" } });
    const f = run({
      docs: [d],
      keyEvents: [{ id: "e1", field: "legal_name", old_value: "BRO Transporte GmbH", new_value: "BRO Logistik GmbH", changed_at: "2026-09-01T10:00:00Z" }],
    });
    // Документ не «чужой»; само переименование — «сообщи» (F5), не C1.
    expect(codes(f)).toEqual(["R-F5"]);
  });
  it("имени фирмы в профиле нет — правила имени молчат", () => {
    const d = doc({ doc_type: "IHK", extracted: { addressee_name: "Irgendwas GmbH" } });
    expect(run({ docs: [d], profile: { ...PROFILE, legal_name: "" } })).toEqual([]);
  });
  it("индекс площадки — свой адрес", () => {
    const d = doc({ doc_type: "IHK", extracted: { addressee_name: "BRO Logistik GmbH", addressee_address: "Weg 2, 03046 Cottbus" } });
    expect(codes(run({ docs: [d] }))).toEqual(["R-C2"]);
    const withBranch = { ...PROFILE, branches: [{ street: "Weg 2", postal_code: "03046", city: "Cottbus" }] };
    expect(run({ docs: [d], profile: withBranch })).toEqual([]);
  });
});

describe("C3/C4/C5 — номера и форма", () => {
  it("Betriebsnummer — основная или площадки; пустой профиль молчит", () => {
    const d = doc({ doc_type: "UB_KK", extracted: { betriebsnummer: "12345678" } });
    expect(codes(run({ docs: [d] }))).toEqual(["R-C3"]);
    expect(run({ docs: [d], profile: { ...PROFILE, extra_betriebsnummern: ["12345678"] } })).toEqual([]);
    expect(run({ docs: [d], profile: { ...PROFILE, betriebsnummer: "" } })).toEqual([]);
  });
  it("HRB сравнивается по цифрам", () => {
    const ok = doc({ doc_type: "HRA", extracted: { register_number: "HRB 14698 CB" } });
    const bad = doc({ doc_type: "IHK", extracted: { register_number: "HRB 99999" } });
    expect(codes(run({ docs: [ok, bad] }))).toEqual(["R-C4"]);
  });
  it("правовая форма отличается", () => {
    const d = doc({ doc_type: "GEWERBE", extracted: { legal_form_text: "UG (haftungsbeschränkt)" } });
    expect(codes(run({ docs: [d] }))).toEqual(["R-C5"]);
  });
});

describe("D — содержание", () => {
  it("долги блокируют, отклонение админа снимает блок", () => {
    const d = doc({ doc_type: "STEUER_FA", extracted: { has_arrears: true } });
    const r = rules();
    expect(blockedDocs([d], r).get(d.id)?.rule).toBe("R-D1");
    const dismissal: Dismissal = {
      id: "x",
      rule_code: "R-D1",
      document_id: d.id,
      instance_key: null,
      params_hash: findingHash({ blocking: true }),
      reason: "Ratenzahlung vereinbart",
      dismissed_at: "2026-09-29T00:00:00Z",
      revoked_at: null,
    };
    expect(blockedDocs([d], r, [dismissal]).size).toBe(0);
    const f = run({ docs: [d] }).find((x) => x.rule === "R-D1")!;
    expect(f.blocking).toBe(true);
    expect(dismissalFor(f, [dismissal])?.id).toBe("x");
  });
  it("неподтверждённый с долгами не блокирует", () => {
    const d = doc({ doc_type: "STEUER_FA", status: "needs_confirmation", extracted: { has_arrears: true } });
    expect(blockedDocs([d], rules()).size).toBe(0);
    expect(run({ docs: [d] })[0].scope).toBe("doc");
  });
  it("D4: KSt у юрлица, ESt у персонального; форма неизвестна — молчит", () => {
    const d = doc({ doc_type: "STEUER_FA", extracted: { tax_types: ["USt", "GewSt", "LSt", "ESt"] } });
    expect(run({ docs: [d] }).find((f) => f.rule === "R-D4")?.params.missing).toBe("KSt");
    expect(run({ docs: [d], facts: { ...FACTS, legalPerson: false } }).find((f) => f.rule === "R-D4")).toBeUndefined();
    expect(run({ docs: [d], facts: { ...FACTS, legalPerson: null } }).find((f) => f.rule === "R-D4")).toBeUndefined();
  });
  it("нет поля — правило не оценивается", () => {
    const fa = doc({ doc_type: "STEUER_FA", extracted: {} });
    const kk = doc({ doc_type: "UB_KK", extracted: {} });
    const manual = doc({ doc_type: "GZR", extracted: null });
    expect(run({ docs: [fa, kk, manual] })).toEqual([]);
  });
  it("D5, D6, D7, D8", () => {
    const docs = [
      doc({ doc_type: "UB_KK", extracted: { contributions_paid: false } }),
      doc({ doc_type: "GZR", extracted: { has_entries: true } }),
      doc({ doc_type: "SCHULDNER", extracted: { has_entries: true } }),
      doc({ doc_type: "STEUER_FA", extracted: { original_only: true } }),
    ];
    expect(codes(run({ docs }))).toEqual(["R-D5", "R-D6", "R-D7", "R-D8"]);
  });
  it("закрытая строка без содержания не проверяется", () => {
    const d = doc({ doc_type: "STEUER_FA", hidden: true, extracted: { has_arrears: true } });
    expect(run({ docs: [d] })).toEqual([]);
    expect(blockedDocs([d], rules()).size).toBe(0);
  });
});

describe("A — не тот документ", () => {
  it("A1: старая § 36 без новой после 19.08.2026", () => {
    const old = doc({ doc_type: "BNETZA_36_OLD" });
    expect(codes(run({ docs: [old] }))).toEqual(["R-A1"]);
    expect(run({ docs: [old], today: "2026-08-01" })).toEqual([]);
    const av = doc({ doc_type: "BNETZA_AV" });
    expect(run({ docs: [old, av], trackers: [tracker("BNETZA", [{ doc: av }])] })).toEqual([]);
  });
  it("A2: простая UBB — info при действующей квалифицированной, иначе warning", () => {
    const simple = doc({ doc_type: "UBB_BG_SIMPLE" });
    const qual = doc({ doc_type: "UBB_BG_QUAL" });
    const withQual = run({ docs: [simple, qual], trackers: [tracker("PQKEP", [{ doc: qual }])] }).find((f) => f.rule === "R-A2")!;
    expect(withQual.severity).toBe("info");
    const empty = tracker("PQKEP", []);
    expect(run({ docs: [simple], trackers: [empty] }).find((f) => f.rule === "R-A2")!.severity).toBe("warning");
    // Нет списков PQ-KEP/Auftraggeber — не относится.
    expect(run({ docs: [simple] }).find((f) => f.rule === "R-A2")).toBeUndefined();
    // Список Auftraggeber у фирмы с любым заказчиком (не только GLS) — правило работает.
    const onlyClient = run({ docs: [simple], trackers: [tracker("AUFTRAGGEBER", [])], facts: { ...FACTS, clients: ["DPD"] } }).find((f) => f.rule === "R-A2")!;
    expect(onlyClient.severity).toBe("warning");
    expect(onlyClient.lists).toContain("AUFTRAGGEBER");
  });
  it("A4 и G1 — только до подтверждения", () => {
    const other = doc({ doc_type: "OTHER", status: "needs_confirmation" });
    const blurry = doc({ doc_type: "GZR", status: "needs_confirmation", extracted: { unreadable: true } });
    const blurryOk = doc({ doc_type: "GZR", extracted: { unreadable: true } });
    expect(codes(run({ docs: [other, blurry, blurryOk] }))).toEqual(["R-A4", "R-G1"]);
  });
});

describe("E2/E9/E4 — справки касс против «Сотрудников»", () => {
  const aok = doc({ doc_type: "UB_KK", instance_key: "AOK_NORDOST", issued_on: "2026-06-25", extracted: { employee_count: 5 } });
  const dak = doc({ doc_type: "UB_KK", instance_key: "DAK", issued_on: "2026-06-26", extracted: { employee_count: 5 } });
  const tr = tracker("PQKEP", [
    { doc: aok, instanceKey: "AOK_NORDOST" },
    { doc: dak, instanceKey: "DAK" },
  ]);
  const hc = (aokN: number, dakN: number) => ({
    date: "2026-06-26",
    rows: [
      { category: "full_time", kep: true, insurer_code: "AOK_NORDOST", private_insured: false, headcount: aokN },
      { category: "full_time", kep: true, insurer_code: "DAK", private_insured: false, headcount: dakN },
      { category: "mini_job", kep: true, insurer_code: null, private_insured: false, headcount: 7 },
    ],
  });
  it("дата — самая поздняя выдача", () => {
    expect(e2HeadcountDate([tr], [aok, dak])).toBe("2026-06-26");
  });
  it("в допуске — тихо; расхождение — E2 с цифрами и E9 по кассе", () => {
    expect(run({ docs: [aok, dak], trackers: [tr], headcountAt: hc(5, 5) })).toEqual([]);
    const f = run({ docs: [aok, dak], trackers: [tr], headcountAt: hc(1, 5) });
    expect(codes(f)).toEqual(["R-E2", "R-E9"]);
    expect(f.find((x) => x.rule === "R-E2")!.params).toEqual({ docs: 10, app: 6, date: "2026-06-26" });
  });
  it("пробелы данных или справки вразнобой — E2 молчит", () => {
    expect(run({ docs: [aok, dak], trackers: [tr], headcountAt: hc(1, 5), gaps: [{ gap: "employees_no_start", n: 3 }] })).toEqual([]);
    const late = { ...dak, issued_on: "2026-09-20" };
    const tr2 = tracker("PQKEP", [
      { doc: aok, instanceKey: "AOK_NORDOST" },
      { doc: late, instanceKey: "DAK" },
    ]);
    expect(run({ docs: [aok, late], trackers: [tr2], headcountAt: { ...hc(1, 5), date: "2026-09-20" } })).toEqual([]);
  });
  it("E4 — касса без людей; молчит, пока у кого-то не указана касса", () => {
    const tk = doc({ doc_type: "UB_KK", instance_key: "TK" });
    const t = tracker("PQKEP", [{ doc: tk, instanceKey: "TK" }]);
    expect(codes(run({ docs: [tk], trackers: [t] }))).toEqual(["R-E4"]);
    expect(run({ docs: [tk], trackers: [t], gaps: [{ gap: "employees_no_insurer", n: 60 }] })).toEqual([]);
  });
});

describe("F и E10/E13 — фирма", () => {
  const gf = (p: Partial<MaDirector>): MaDirector => ({
    id: "g1",
    organization_id: "o",
    full_name: "Max Muster",
    employee_id: null,
    since: "2020-01-01",
    until: null,
    fz_ordered_on: null,
    created_at: "",
    updated_at: "",
    ...p,
  });
  it("F4 только при поданной заявке по варианту «документы»", () => {
    expect(run({ directors: [gf({})], facts: { ...FACTS, bnetzaFiled: false } })).toEqual([]);
    expect(codes(run({ directors: [gf({})], facts: { ...FACTS, bnetzaFiled: true } }))).toEqual(["R-F4"]);
    expect(run({ directors: [gf({})], facts: { ...FACTS, bnetzaFiled: true, route: "license" } })).toEqual([]);
    expect(run({ directors: [gf({ fz_ordered_on: "2026-09-01" })], facts: { ...FACTS, bnetzaFiled: true } })).toEqual([]);
  });
  it("F5 — изменение за 60 дней, только если фирма в PQ или подала BNetzA", () => {
    const ev = { id: "e1", field: "address" as const, old_value: "Am Hafen 1 15711 KW", new_value: "Neu 2 15711 KW", changed_at: "2026-09-28T10:00:00Z" };
    const notFiled = { ...FACTS, bnetzaFiled: false };
    expect(run({ keyEvents: [ev], facts: notFiled })).toEqual([]);
    const f = run({ keyEvents: [ev], facts: notFiled, profile: { ...PROFILE, pq_reg_nr: "KEP010.62209" } });
    expect(f.map((x) => [x.rule, x.params.pqUntil, x.params.overdue, x.lists.join()])).toEqual([["R-F5", "2026-10-12", 0, "PQKEP"]]);
    expect(f[0].params.from).toBe("Am Hafen 1 15711 KW");
    // Заявка подана — и BNetzA; поданная ПОСЛЕ изменения — нет (изменение уже в заявке).
    expect(run({ keyEvents: [ev] })[0].lists).toEqual(["BNETZA"]);
    expect(run({ keyEvents: [ev], profile: { ...PROFILE, bnetza_applied_on: "2026-09-29" } })).toEqual([]);
    // Хеш не зависит от списков: подача BNetzA не воскрешает «Сообщил».
    const pqOnly = run({ keyEvents: [ev], facts: notFiled, profile: { ...PROFILE, pq_reg_nr: "X" } })[0];
    const both = run({ keyEvents: [ev], profile: { ...PROFILE, pq_reg_nr: "X" } })[0];
    expect(both.hash).toBe(pqOnly.hash);
    // Срок PQ-KEP прошёл — находка остаётся, с пометкой.
    const late = run({ keyEvents: [{ ...ev, changed_at: "2026-06-01T10:00:00Z" }], profile: { ...PROFILE, pq_reg_nr: "X" } });
    expect(late[0].params.overdue).toBe(1);
    // PQ-KEP: только действующий сертификат; изменение до его выдачи уже учтено.
    const oldCert = doc({ doc_type: "PQ_CERT", issued_on: "2024-10-01", valid_until: "2025-10-01" });
    expect(run({ keyEvents: [ev], facts: notFiled, docs: [oldCert] })).toEqual([]);
    const cert = doc({ doc_type: "PQ_CERT", issued_on: "2026-09-01", valid_until: "2027-09-01" });
    expect(run({ keyEvents: [ev], facts: notFiled, docs: [cert] })[0].lists).toEqual(["PQKEP"]);
    const recert = doc({ doc_type: "PQ_CERT", issued_on: "2026-09-29", valid_until: "2027-09-29" });
    expect(run({ keyEvents: [ev], facts: notFiled, docs: [cert, recert] })).toEqual([]);
    // Больше года — уже не показываем.
    expect(run({ keyEvents: [{ ...ev, changed_at: "2025-06-01T10:00:00Z" }], profile: { ...PROFILE, pq_reg_nr: "X" } })).toEqual([]);
  });
  it("F6 и F8 по статусу; хеш меняется со статусом", () => {
    expect(codes(run({ facts: { ...FACTS, bnetzaFiled: false }, profile: { ...PROFILE, elster_ready: false } }))).toEqual(["R-F6"]);
    const reg = run({ profile: { ...PROFILE, bnetza_status: "provisional", elster_ready: true }, facts: { ...FACTS, bnetzaFiled: true } });
    expect(codes(reg)).toEqual(["R-F8"]);
    const reg2 = run({ profile: { ...PROFILE, bnetza_status: "registered", elster_ready: true }, facts: { ...FACTS, bnetzaFiled: true } });
    expect(reg2[0].hash).not.toBe(reg[0].hash);
  });
  it("E10 — GF в выписке и в профиле расходятся", () => {
    const hra = doc({ doc_type: "HRA", extracted: { directors: ["Max Muster", "Erika Beispiel"] } });
    const f = run({ docs: [hra], trackers: [tracker("AUFTRAGGEBER", [{ doc: hra }])], directors: [gf({})] });
    expect(f.find((x) => x.rule === "R-E10")?.params).toEqual({ hra: "Erika Beispiel", app: "—" });
  });
  it("E13 и F1 — только когда список PQ-KEP действует", () => {
    const sub = { id: "s1", name: "Sub GmbH", pq_reg_nr: "", archived_at: null };
    expect(run({ subcontractors: [sub] }).some((f) => f.rule === "R-E13")).toBe(false);
    const f = run({ subcontractors: [sub], trackers: [tracker("PQKEP", [])], facts: { ...FACTS, bnetzaFiled: false } });
    expect(codes(f)).toEqual(["R-E13", "R-F1"]);
    const f1 = f.find((x) => x.rule === "R-F1")!;
    expect(f1.banner).toBe(true);
    expect(f1.dismissBy).toBe("none");
  });
  it("выключенное правило не срабатывает", () => {
    expect(evaluateRules({
      rules: rules({ "R-F6": { enabled: false } }),
      docs: [], trackers: [], facts: { ...FACTS, bnetzaFiled: false }, profile: { ...PROFILE, elster_ready: false }, keyEvents: [], directors: [], subcontractors: [], gaps: [], headcountAt: null, today: TODAY,
    })).toEqual([]);
  });
});

describe("журнал ключевых данных — опечатки", () => {
  const e = (id: string, from: string, to: string, at: string) => ({ id, field: "legal_name" as const, old_value: from, new_value: to, changed_at: at });
  it("опечатка и исправление за сутки — не изменение", () => {
    expect(
      consolidateKeyEvents([
        e("1", "BRO Logistik GmbH", "BRO Logistk GmbH", "2026-09-28T10:00:00Z"),
        e("2", "BRO Logistk GmbH", "BRO Logistik GmbH", "2026-09-28T10:05:00Z"),
      ]),
    ).toEqual([]);
  });
  it("правки за сутки склеиваются; промежуточное значение не становится прежним", () => {
    const c = consolidateKeyEvents([
      e("1", "Alpha GmbH", "Alfa GmbH", "2026-09-28T10:00:00Z"),
      e("2", "Alfa GmbH", "Beta GmbH", "2026-09-28T12:00:00Z"),
    ]);
    expect(c.map((x) => [x.from, x.to, x.key])).toEqual([["Alpha GmbH", "Beta GmbH", "ev:2"]]);
  });
  it("первое заполнение с опечаткой и её исправление — не изменение для F5", () => {
    const c = consolidateKeyEvents([
      e("1", "", "Typo GmbH", "2026-09-28T10:00:00Z"),
      e("2", "Typo GmbH", "BRO Logistik GmbH", "2026-09-28T10:05:00Z"),
    ]);
    expect(c.map((x) => [x.from, x.to])).toEqual([["", "BRO Logistik GmbH"]]);
  });
  it("исправление позже суток (A→B, через два дня B→A) — не изменение (QA 29.09, U1)", () => {
    expect(
      consolidateKeyEvents([
        e("1", "BRO Logistik GmbH", "BRO Logistk GmbH", "2026-09-20T10:00:00Z"),
        e("2", "BRO Logistk GmbH", "BRO Logistik GmbH", "2026-09-22T09:00:00Z"),
      ]),
    ).toEqual([]);
    // Через месяц — это уже настоящее возвращение прежнего имени: два изменения.
    expect(
      consolidateKeyEvents([
        e("1", "A GmbH", "B GmbH", "2026-06-01T10:00:00Z"),
        e("2", "B GmbH", "A GmbH", "2026-08-01T10:00:00Z"),
      ]),
    ).toHaveLength(2);
  });
  it("дописанный адрес — не изменение, другой адрес — изменение (U1)", () => {
    const a = (id: string, from: string, to: string, at: string) => ({ ...e(id, from, to, at), field: "address" as const });
    expect(consolidateKeyEvents([a("1", "Hauptstr. 1", "Hauptstr. 1 12529 Schönefeld", "2026-09-20T10:00:00Z")])).toEqual([]);
    expect(consolidateKeyEvents([a("1", "Hauptstr. 1 12529 Schönefeld", "Neue Str. 5 12529 Schönefeld", "2026-09-20T10:00:00Z")])).toHaveLength(1);
    expect(isCompletion("BRO Logistik", "BRO Logistik GmbH")).toBe(true);
    expect(isCompletion("Hauptstr 1", "Hauptstr 2 12529")).toBe(false);
  });
  it("разнесённые изменения — отдельно", () => {
    expect(
      consolidateKeyEvents([
        e("1", "A", "B", "2026-01-01T10:00:00Z"),
        e("2", "B", "C", "2026-05-01T10:00:00Z"),
      ]),
    ).toHaveLength(2);
  });
});

describe("кого считать в справках касс (решение владельца 29.09)", () => {
  const row = (p: Partial<HeadcountRow>): HeadcountRow => ({
    category: "full_time",
    kep: true,
    insurer_code: "AOK_NORDOST",
    private_insured: false,
    personengruppe: null,
    headcount: 1,
    ...p,
  });
  it("по PGR: 101 и 102 — да, 109/110/000 — нет; PGR важнее типа занятости", () => {
    expect(paysViaInsurer(row({ personengruppe: "101" }))).toBe(true);
    expect(paysViaInsurer(row({ personengruppe: "102" }))).toBe(true);
    expect(paysViaInsurer(row({ personengruppe: "109" }))).toBe(false);
    expect(paysViaInsurer(row({ personengruppe: "110" }))).toBe(false);
    expect(paysViaInsurer(row({ category: "managing_director", personengruppe: "101" }))).toBe(true);
    expect(paysViaInsurer(row({ category: "managing_director", personengruppe: "000" }))).toBe(false);
  });
  it("без PGR: Fremd-GF с кассой — да, GF без кассы или в PKV — нет; Minijob/kurzfristig/Leiharbeit — нет", () => {
    expect(paysViaInsurer(row({ category: "managing_director" }))).toBe(true);
    expect(paysViaInsurer(row({ category: "managing_director", insurer_code: null }))).toBe(false);
    expect(paysViaInsurer(row({ category: "managing_director", private_insured: true }))).toBe(false);
    expect(paysViaInsurer(row({ category: "mini_job" }))).toBe(false);
    expect(paysViaInsurer(row({ category: "temporary" }))).toBe(false);
    expect(paysViaInsurer(row({ category: "borrowed" }))).toBe(false);
  });
});
