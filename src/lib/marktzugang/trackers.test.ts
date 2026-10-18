import { describe, expect, it } from "vitest";
import type { MaDocType, MaList, MaListItem } from "@/types/database";
import {
  buildTrackers,
  compareVersions,
  expiringWithin,
  isLegalPerson,
  issueDateRequired,
  expiryFor,
  listShortName,
  nextStep,
  registrationView,
  usageByDoc,
  type EngineDoc,
  type EngineFacts,
  type EngineMark,
} from "./trackers";

// Фрагмент справочника 208 — те же сроки и условия, что в миграции.
function type(code: string, over: Partial<MaDocType> = {}): MaDocType {
  return {
    code,
    name_de: code,
    name_key: `maType_${code}`,
    issuer_hint: "",
    validity_source: "issue_date",
    default_max_age_months: 12,
    default_max_age_days: null,
    instance_kind: "none",
    superseded_by: null,
    sensitivity: "normal",
    sort_order: 0,
    active_from: "2024-07-18",
    active_to: null,
    ...over,
  };
}

const TYPES = new Map<string, MaDocType>(
  [
    type("BNETZA_AV", { validity_source: "on_change", default_max_age_months: null }),
    type("GEWERBE", { validity_source: "on_change", default_max_age_months: null }),
    type("SCHULDNER", { default_max_age_months: null, default_max_age_days: 90 }),
    type("STEUER_FA"),
    type("STEUER_GEMEINDE", { instance_kind: "gemeinde" }),
    type("STRAF_ERKL", { validity_source: "on_change", default_max_age_months: null, sensitivity: "high" }),
    type("GUEKG", { validity_source: "explicit_until", default_max_age_months: null }),
    type("EU_LIZENZ", { validity_source: "explicit_until", default_max_age_months: null }),
    type("UBB_BG_QUAL", { validity_source: "explicit_until" }),
    type("UB_KK", { default_max_age_months: 3, instance_kind: "insurer" }),
    type("MITGLIED_KK_GF", { default_max_age_months: 3, instance_kind: "director", sensitivity: "high" }),
    type("VORSTEUER", { validity_source: "on_change", default_max_age_months: null }),
  ].map((t) => [t.code, t]),
);

function list(code: string, over: Partial<MaList> = {}): MaList {
  return {
    code,
    name_de: code,
    name_key: `maList_${code}`,
    version: "1",
    source_url: "",
    is_statutory: false,
    client_code: null,
    sort_order: 1,
    valid_from: "2024-07-18",
    valid_to: null,
    ...over,
  };
}

let seq = 0;
function item(list_code: string, doc_type: string, over: Partial<MaListItem> = {}): MaListItem {
  seq++;
  return {
    id: `i${seq}`,
    list_code,
    doc_type,
    group_code: null,
    mandatory: true,
    condition: null,
    max_age_months: null,
    max_age_days: null,
    max_age_at_check_months: null,
    warn_days: 30,
    sort_order: seq,
    note_key: null,
    active_from: "2024-07-18",
    active_to: null,
    ...over,
  };
}

const LISTS = [
  list("BNETZA", { is_statutory: true, sort_order: 1 }),
  list("PQKEP", { sort_order: 2 }),
  list("AUFTRAGGEBER", { client_code: "AUFTRAGGEBER", sort_order: 3 }),
];

const ITEMS: MaListItem[] = [
  item("BNETZA", "GUEKG", { group_code: "LICENSE", condition: "route_license" }),
  item("BNETZA", "EU_LIZENZ", { group_code: "LICENSE", condition: "route_license" }),
  item("BNETZA", "GEWERBE", { condition: "route_documents" }),
  item("BNETZA", "SCHULDNER", { condition: "route_documents", max_age_days: 90, warn_days: 14 }),
  item("BNETZA", "STEUER_FA", { condition: "route_documents", max_age_months: 12 }),
  item("BNETZA", "STEUER_GEMEINDE", { condition: "route_documents", max_age_months: 12 }),
  item("BNETZA", "STRAF_ERKL", { condition: "route_documents" }),
  item("BNETZA", "BNETZA_AV", { mandatory: false, condition: "bnetza_filed" }),
  item("PQKEP", "BNETZA_AV"),
  item("PQKEP", "STEUER_FA", { max_age_months: 12, max_age_at_check_months: 3 }),
  item("PQKEP", "UBB_BG_QUAL", { max_age_at_check_months: 3 }),
  item("PQKEP", "GUEKG", { group_code: "LICENSE", condition: "has_heavy_vehicles", warn_days: 60 }),
  item("PQKEP", "EU_LIZENZ", { group_code: "LICENSE", condition: "has_heavy_vehicles", warn_days: 60 }),
  item("PQKEP", "UB_KK", { condition: "has_employees", max_age_months: 3, max_age_at_check_months: 3, warn_days: 21 }),
  item("PQKEP", "MITGLIED_KK_GF", { condition: "no_employees", max_age_months: 3, warn_days: 21 }),
  item("AUFTRAGGEBER", "VORSTEUER"),
  item("AUFTRAGGEBER", "UBB_BG_QUAL", { max_age_months: 6 }),
  item("AUFTRAGGEBER", "UB_KK", { condition: "has_employees", max_age_months: 6 }),
];

const CATALOG = { docTypes: TYPES, lists: LISTS, items: ITEMS };

const FACTS: EngineFacts = {
  hasEmployees: true,
  heavyVehicles: false,
  route: "documents",
  legalPerson: true,
  bnetzaFiled: false,
  insurers: ["TK", "BARMER"],
  directors: [{ key: "d1", name: "Max Mustermann" }],
  gemeinden: ["Dortmund"],
  clients: ["GLS"],
};

let docSeq = 0;
function doc(doc_type: string, over: Partial<EngineDoc> = {}): EngineDoc {
  docSeq++;
  return {
    id: `d${docSeq}`,
    doc_type,
    instance_key: null,
    status: "ok",
    issued_on: "2026-08-15",
    valid_until: null,
    created_at: `2026-07-01T10:00:${String(docSeq).padStart(2, "0")}Z`,
    restricted: false,
    ...over,
  };
}

function run(docs: EngineDoc[], facts: Partial<EngineFacts> = {}, today = "2026-09-28", marks: EngineMark[] = []) {
  return buildTrackers({ catalog: CATALOG, docs, marks, facts: { ...FACTS, ...facts }, today });
}

function rowsOf(trackers: ReturnType<typeof run>, listCode: string, docType: string) {
  const tr = trackers.find((t) => t.list.code === listCode)!;
  return tr.items.find((i) => i.docTypes.includes(docType))?.rows ?? [];
}

describe("buildTrackers — пустая фирма (момент «ещё ничего нет»)", () => {
  it("всё серое, ничего красного: пустое поле ≠ нарушение", () => {
    const trackers = run([]);
    for (const tr of trackers) {
      expect(tr.counts.red).toBe(0);
      expect(tr.counts.green).toBe(0);
      expect(tr.counts.gray).toBeGreaterThan(0);
    }
  });

  it("«Unterlagen Auftraggeber» — любой фирме, у которой указан хоть один заказчик", () => {
    const codes = (clients: string[]) => run([], { clients }).map((t) => t.list.code);
    expect(codes(["DPD"])).toEqual(["BNETZA", "PQKEP", "AUFTRAGGEBER"]);
    expect(codes(["GLS"])).toEqual(["BNETZA", "PQKEP", "AUFTRAGGEBER"]);
    // Прежний свободный текст тоже заказчик.
    expect(codes(["GLS GERMANY", "DPD DEUTSCHLAND"])).toContain("AUFTRAGGEBER");
  });

  it("без заказчиков договорного списка нет", () => {
    expect(run([], { clients: [] }).map((t) => t.list.code)).toEqual(["BNETZA", "PQKEP"]);
    // Пустые строки — не заказчик.
    expect(run([], { clients: ["", "  "] }).map((t) => t.list.code)).toEqual(["BNETZA", "PQKEP"]);
  });

  it("необязательное подтверждение BNetzA до подачи не делает трекер серее", () => {
    const bnetza = run([], { bnetzaFiled: true }).find((t) => t.list.code === "BNETZA")!;
    const av = bnetza.items.find((i) => i.docTypes.includes("BNETZA_AV"))!;
    expect(av.mandatory).toBe(false);
    expect(av.rows[0].state).toBe("missing");
    // 4 документа варианта B + по одной общине — серые; подтверждение не в счёте.
    expect(bnetza.counts.gray).toBe(5);
  });
});

describe("сроки — в месяцах, по пункту списка", () => {
  it("справка кассы 02.07 действует для PQ-KEP до 02.10 (3 месяца, не 90 дней)", () => {
    const docs = [doc("UB_KK", { instance_key: "TK", issued_on: "2026-07-02" })];
    const [tk] = rowsOf(run(docs), "PQKEP", "UB_KK");
    expect(tk.expiresOn).toBe("2026-10-02");
    expect(tk.state).toBe("expiring"); // 4 дня, порог 21
    const [tkLater] = rowsOf(run(docs, {}, "2026-10-03"), "PQKEP", "UB_KK");
    expect(tkLater.state).toBe("expired");
  });

  it("та же справка у GLS живёт полгода: у документа свой срок в каждом списке", () => {
    const docs = [doc("UB_KK", { instance_key: "TK", issued_on: "2026-07-02" })];
    const trackers = run(docs, {}, "2026-10-10");
    expect(rowsOf(trackers, "PQKEP", "UB_KK")[0].state).toBe("expired");
    expect(rowsOf(trackers, "AUFTRAGGEBER", "UB_KK")[0].state).toBe("ok");
    const usage = usageByDoc(trackers).get(docs[0].id)!;
    expect(usage.map((u) => [u.listCode, u.expiresOn])).toEqual([
      ["PQKEP", "2026-10-02"],
      ["AUFTRAGGEBER", "2027-01-02"],
    ]);
  });

  it("явное «gültig bis» и возраст по пункту — действует то, что раньше", () => {
    const d = { issued_on: "2026-07-20", valid_until: "2027-01-16" };
    const t = TYPES.get("UBB_BG_QUAL")!;
    const gls = ITEMS.find((i) => i.list_code === "AUFTRAGGEBER" && i.doc_type === "UBB_BG_QUAL")!;
    const pq = ITEMS.find((i) => i.list_code === "PQKEP" && i.doc_type === "UBB_BG_QUAL")!;
    expect(expiryFor(d, t, gls)).toBe("2027-01-16");
    expect(expiryFor(d, t, pq)).toBe("2027-01-16");
    expect(expiryFor({ issued_on: "2026-01-10", valid_until: "2027-01-16" }, t, gls)).toBe("2026-07-10");
  });

  it("без явной даты у типа «до конца срока» берётся срок типа по умолчанию", () => {
    const t = TYPES.get("UBB_BG_QUAL")!;
    const pq = ITEMS.find((i) => i.list_code === "PQKEP" && i.doc_type === "UBB_BG_QUAL")!;
    expect(expiryFor({ issued_on: "2026-03-31", valid_until: null }, t, pq)).toBe("2027-03-31");
  });

  it("Schuldnerverzeichnis — 90 дней, в днях", () => {
    const [row] = rowsOf(run([doc("SCHULDNER", { issued_on: "2026-07-01" })]), "BNETZA", "SCHULDNER");
    expect(row.expiresOn).toBe("2026-09-29");
    expect(row.state).toBe("expiring");
  });

  it("«при изменении» не истекает", () => {
    const [row] = rowsOf(run([doc("GEWERBE", { issued_on: "2019-01-01" })]), "BNETZA", "GEWERBE");
    expect(row.state).toBe("ok");
    expect(row.expiresOn).toBeNull();
  });
});

describe("«не старше 3 месяцев на момент проверки» — счётчик, не цвет", () => {
  it("справка Finanzamt 5 месяцев: зелёная, но к отправке в PQ-KEP обновить", () => {
    const trackers = run([doc("STEUER_FA", { issued_on: "2026-04-20" })]);
    const [row] = rowsOf(trackers, "PQKEP", "STEUER_FA");
    expect(row.state).toBe("ok");
    expect(row.refreshForCheck).toBe(true);
    expect(trackers.find((t) => t.list.code === "PQKEP")!.refreshForCheck).toBe(1);
  });

  it("у свежей справки счётчика нет", () => {
    const [row] = rowsOf(run([doc("STEUER_FA", { issued_on: "2026-08-01" })]), "PQKEP", "STEUER_FA");
    expect(row.refreshForCheck).toBe(false);
  });
});

describe("экземпляры: одна справка на кассу, GF, общину", () => {
  it("справка TK не закрывает BARMER", () => {
    const rows = rowsOf(run([doc("UB_KK", { instance_key: "TK" })]), "PQKEP", "UB_KK");
    expect(rows.map((r) => [r.instanceKey, r.state])).toEqual([
      ["TK", "ok"],
      ["BARMER", "missing"],
    ]);
  });

  it("справка кассы, где по данным людей нет, всё равно видна строкой", () => {
    const rows = rowsOf(run([doc("UB_KK", { instance_key: "DAK" })]), "PQKEP", "UB_KK");
    expect(rows.map((r) => r.instanceKey)).toEqual(["TK", "BARMER", "DAK"]);
  });

  it("касса без людей / слитая касса: истёкшая справка уходит в историю, не краснеет (QA 29.09)", () => {
    const docs = [doc("UB_KK", { instance_key: "IKK_BB", issued_on: "2026-05-01" })];
    const trackers = run(docs, {}, "2026-09-28");
    const row = rowsOf(trackers, "PQKEP", "UB_KK").find((r) => r.instanceKey === "IKK_BB")!;
    expect(row.state).toBe("historic");
    const pq = trackers.find((t) => t.list.code === "PQKEP")!;
    expect(pq.counts.red).toBe(0);
  });

  it("пока справка ушедшей кассы действует — она видна обычной строкой", () => {
    const row = rowsOf(run([doc("UB_KK", { instance_key: "IKK_BB", issued_on: "2026-09-01" })]), "PQKEP", "UB_KK").find(
      (r) => r.instanceKey === "IKK_BB",
    )!;
    expect(row.state).toBe("ok");
  });

  it("счётчики «не загружено», «проверить», «не хватает данных» раздельно", () => {
    const pq = run([doc("STEUER_FA", { status: "needs_confirmation" })], { hasEmployees: null }).find(
      (t) => t.list.code === "PQKEP",
    )!;
    expect(pq.counts.unconfirmed).toBe(1);
    expect(pq.counts.undetermined).toBe(2);
    expect(pq.counts.gray).toBe(pq.counts.missing + pq.counts.unconfirmed + pq.counts.undetermined);
  });

  it("кассы не известны — серый «не хватает данных», не красный", () => {
    const rows = rowsOf(run([], { insurers: [] }), "PQKEP", "UB_KK");
    expect(rows).toHaveLength(1);
    expect(rows[0].state).toBe("undetermined");
    expect(rows[0].undeterminedReason).toBe("insurers");
  });

  it("справка Gemeinde — по общине площадки", () => {
    const rows = rowsOf(run([doc("STEUER_GEMEINDE", { instance_key: "Dortmund" })]), "BNETZA", "STEUER_GEMEINDE");
    expect(rows.map((r) => [r.instanceKey, r.state])).toEqual([["Dortmund", "ok"]]);
  });
});

describe("условия пунктов", () => {
  it("без сотрудников — Mitgliedsbescheinigung GF вместо справок касс", () => {
    const trackers = run([], { hasEmployees: false, insurers: [] });
    expect(rowsOf(trackers, "PQKEP", "UB_KK")).toEqual([]);
    expect(rowsOf(trackers, "PQKEP", "MITGLIED_KK_GF").map((r) => r.instanceKey)).toEqual(["d1"]);
  });

  it("«есть ли сотрудники» не указано — оба пункта серые с причиной", () => {
    const trackers = run([], { hasEmployees: null });
    expect(rowsOf(trackers, "PQKEP", "UB_KK")[0].undeterminedReason).toBe("has_employees");
    expect(rowsOf(trackers, "PQKEP", "MITGLIED_KK_GF")[0].undeterminedReason).toBe("has_employees");
  });

  it("вариант A (лицензия): в законном списке — только лицензия и подтверждение", () => {
    const bnetza = run([], { route: "license", bnetzaFiled: true }).find((t) => t.list.code === "BNETZA")!;
    expect(bnetza.items.map((i) => i.docTypes.join("|"))).toEqual(["GUEKG|EU_LIZENZ", "BNETZA_AV"]);
  });

  it("альтернативы: действующая EU-Lizenz закрывает пункт «GüKG или EU»", () => {
    const docs = [doc("EU_LIZENZ", { issued_on: "2022-01-01", valid_until: "2031-12-31" })];
    const [row] = rowsOf(run(docs, { heavyVehicles: true }), "PQKEP", "EU_LIZENZ");
    expect(row.state).toBe("ok");
    expect(row.docType).toBe("EU_LIZENZ");
  });

  it("без тяжёлых машин лицензия PQ-KEP не нужна; масса неизвестна — серый", () => {
    expect(rowsOf(run([]), "PQKEP", "GUEKG")).toEqual([]);
    expect(rowsOf(run([], { heavyVehicles: null }), "PQKEP", "GUEKG")[0].undeterminedReason).toBe("heavy_vehicles");
  });
});

describe("подтверждение и отметки", () => {
  it("неподтверждённый документ не считается: серый «уточните»", () => {
    const d = doc("VORSTEUER", { status: "needs_confirmation" });
    const [row] = rowsOf(run([d]), "AUFTRAGGEBER", "VORSTEUER");
    expect(row.state).toBe("unconfirmed");
    expect(row.doc?.id).toBe(d.id);
  });

  it("свежая неподтверждённая версия не вытесняет подтверждённую", () => {
    const ok = doc("VORSTEUER", { issued_on: "2025-01-01" });
    const pending = doc("VORSTEUER", { status: "needs_confirmation", issued_on: "2026-09-01" });
    const [row] = rowsOf(run([ok, pending]), "AUFTRAGGEBER", "VORSTEUER");
    expect(row.state).toBe("ok");
    expect(row.doc?.id).toBe(ok.id);
  });

  it("«не относится» — на пункт списка: вне счёта серых", () => {
    const mark: EngineMark = { id: "m1", list_code: "AUFTRAGGEBER", doc_type: "VORSTEUER", instance_key: null, reason: "" };
    const trackers = run([], {}, "2026-09-28", [mark]);
    const [row] = rowsOf(trackers, "AUFTRAGGEBER", "VORSTEUER");
    expect(row.state).toBe("marked");
    expect(trackers.find((t) => t.list.code === "AUFTRAGGEBER")!.counts.marked).toBe(1);
    // В PQ-KEP отметка GLS не действует.
    expect(rowsOf(trackers, "PQKEP", "UBB_BG_QUAL")[0].state).toBe("missing");
  });

  it("отметка на одну кассу не закрывает другую", () => {
    const mark: EngineMark = { id: "m1", list_code: "PQKEP", doc_type: "UB_KK", instance_key: "BARMER", reason: "" };
    const rows = rowsOf(run([], {}, "2026-09-28", [mark]), "PQKEP", "UB_KK");
    expect(rows.map((r) => r.state)).toEqual(["missing", "marked"]);
  });
});

describe("регистрация BNetzA", () => {
  const p = (v: NonNullable<Parameters<typeof registrationView>[0]>) => v;

  it("не указано — серый, без штрафа", () => {
    const v = registrationView(null, "2026-09-28");
    expect(v.color).toBe("gray");
    expect(v.showFine).toBe(false);
  });

  it("штраф — только когда человек сам отметил «не подавал»", () => {
    const v = registrationView(p({ bnetza_status: "not_submitted", bnetza_applied_on: null, bnetza_provisional_until: null }), "2026-09-28");
    expect(v.color).toBe("red");
    expect(v.showFine).toBe(true);
  });

  it("подал после 19.08.2026 — жёлтый с точной формулировкой; > 4 недель — проверить статус", () => {
    const v = registrationView(
      p({ bnetza_status: "submitted", bnetza_applied_on: "2026-08-01", bnetza_provisional_until: null }),
      "2026-09-28",
    );
    expect(v.color).toBe("yellow");
    expect(v.hintKey).toBe("maRegHintSubmittedAfterTransition");
    expect(v.checkStatus).toBe(true);
  });

  it("принята к рассмотрению — до общего срока 31.03.2027, потом красный", () => {
    const prof = p({ bnetza_status: "provisional", bnetza_applied_on: null, bnetza_provisional_until: null });
    expect(registrationView(prof, "2026-09-28")).toMatchObject({ color: "green", until: "2027-03-31" });
    expect(registrationView(prof, "2027-03-01").color).toBe("yellow");
    expect(registrationView(prof, "2027-04-01")).toMatchObject({ color: "red", hintKey: "maRegHintProvisionalEnded" });
  });
});

describe("обзор: следующий шаг и «истекает в 60 дней»", () => {
  const nameOf = (c: string) => c;
  const reg = (status: "unknown" | "registered" | "not_submitted") =>
    registrationView({ bnetza_status: status, bnetza_applied_on: null, bnetza_provisional_until: null }, "2026-09-28");

  it("первым делом — статус регистрации", () => {
    expect(nextStep({ registration: reg("unknown"), trackers: run([]), unconfirmedCount: 0, nameOf }).key).toBe(
      "maNextRegUnknown",
    );
  });

  it("«не подавал» — подготовить первый недостающий документ заявки", () => {
    const step = nextStep({ registration: reg("not_submitted"), trackers: run([]), unconfirmedCount: 0, nameOf });
    expect(step).toMatchObject({ key: "maNextRegPrepare", params: { name: "GEWERBE" }, color: "red" });
  });

  it("внесён в реестр — дальше просроченное, потом неподтверждённое", () => {
    const trackers = run([doc("UB_KK", { instance_key: "TK", issued_on: "2026-05-01" })], { bnetzaFiled: true });
    expect(nextStep({ registration: reg("registered"), trackers, unconfirmedCount: 2, nameOf })).toMatchObject({
      key: "maNextRenew",
      params: { name: "UB_KK", list: "PQ-KEP" },
    });
  });

  it("каждый документ в «истекает» один раз, с самым ранним сроком", () => {
    const d = doc("UB_KK", { instance_key: "TK", issued_on: "2026-07-02" });
    const list = expiringWithin(run([d]), 60);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ expiresOn: "2026-10-02", lists: ["PQKEP"] });
  });
});

describe("версии и возраст без даты выдачи (QA 29.09, T1/T2/J4)", () => {
  it("продление с датой выдачи побеждает старую версию без неё (T1)", () => {
    const old = doc("UBB_BG_QUAL", { issued_on: null, valid_until: "2026-10-08" });
    const renewal = doc("UBB_BG_QUAL", { issued_on: "2026-09-23", valid_until: "2027-03-01" });
    const row = rowsOf(run([old, renewal], {}, "2026-10-12"), "PQKEP", "UBB_BG_QUAL")[0];
    expect(row.doc?.id).toBe(renewal.id);
    expect(row.state).not.toBe("expired");
    expect(compareVersions(renewal, old)).toBeGreaterThan(0);
    // Обе без даты выдачи — решает «до»; всё пусто — порядок загрузки.
    expect(compareVersions({ issued_on: null, valid_until: "2027-01-01", created_at: "a" }, { issued_on: null, valid_until: "2026-01-01", created_at: "b" })).toBe(1);
  });

  it("лимит возраста у пункта без даты выдачи — жёлтый «уточни», не зелёный (T2)", () => {
    const d = doc("UBB_BG_QUAL", { issued_on: null, valid_until: "2027-06-30" });
    const row = rowsOf(run([d], {}, "2026-12-01"), "AUFTRAGGEBER", "UBB_BG_QUAL")[0];
    expect(row.state).toBe("expiring");
    expect(row.issueDateMissing).toBe(true);
  });

  it("дата выдачи обязательна для «gültig bis»-типа, если в списках есть лимит возраста (T2)", () => {
    expect(issueDateRequired(TYPES.get("UBB_BG_QUAL")!, ITEMS)).toBe(true);
    expect(issueDateRequired(TYPES.get("GUEKG")!, ITEMS.filter((i) => i.doc_type !== "GUEKG"))).toBe(false);
    expect(issueDateRequired(TYPES.get("STEUER_FA")!, [])).toBe(true);
  });

  it("правовая форма «другая» — неизвестно, юрлицо ли (J4)", () => {
    expect(isLegalPerson("other")).toBeNull();
    expect(isLegalPerson("gmbh")).toBe(true);
    expect(isLegalPerson("gbr")).toBe(false);
  });
});

describe("короткое имя списка", () => {
  it("Auftraggeber — словом, а не кодом", () => {
    expect(listShortName("AUFTRAGGEBER")).toBe("Auftraggeber");
    expect(listShortName("PQKEP")).toBe("PQ-KEP");
    expect(listShortName("BNETZA")).toBe("BNetzA");
  });
});
