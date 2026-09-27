// Построители досье сотрудника. Проверяется смысл, а не перевод: tr возвращает ключ,
// date — календарный день компании (см. fixtures.ts).
import { describe, expect, it } from "vitest";
import { cellText, type NumCell, type ReportSection, type TableBlock, type TimelineBlock } from "@/lib/reports/document";
import { buildAbsences } from "./build-absences";
import { buildAccidents } from "./build-accidents";
import { buildBriefings } from "./build-briefings";
import { buildDocuments } from "./build-documents";
import { buildFines } from "./build-fines";
import { buildHandovers } from "./build-handovers";
import { buildSummary } from "./build-summary";
import { buildTimeline } from "./build-timeline";
import { buildEmployeeDossier } from "./build";
import { ctxFixture, employeeFixture, paramsFixture } from "./fixtures";
import { DSGVO_DELETED_REASON } from "@/lib/reports/people";
import type { FineRow } from "./data";

const ctx = ctxFixture();
const tables = (s: ReportSection) => s.blocks.filter((b): b is TableBlock => b.kind === "table");
const rowsOf = (s: ReportSection, i = 0) => tables(s)[i].rows.map((r) => r.map(cellText));
const kinds = (s: ReportSection) => s.blocks.map((b) => b.kind);

describe("отсутствия", () => {
  const data = employeeFixture({
    leaves: [
      { id: "l1", leave_type: "vacation", status: "approved", starts_on: "2026-06-29", ends_on: "2026-07-03", note: "Sommer" },
      { id: "l2", leave_type: "unpaid", status: "approved", starts_on: "2025-05-05", ends_on: "2025-05-06", note: "" },
    ],
    sickLeaves: [{ id: "s1", starts_on: "2026-07-20", ends_on: null, note: "" }],
  });

  it("отсутствие — состояние: отпуск через границу месяца попадает в июльское досье", () => {
    const section = buildAbsences(data, paramsFixture(["absences"], { period: { from: "2026-07-01", to: "2026-07-31" } }), ctx);
    expect(rowsOf(section).map((r) => r[1])).toEqual(["2026-07-20", "2026-06-29"]);
  });
  it("незакрытый больничный: конец «laufend», дней нет, и об этом стоит пометка", () => {
    const section = buildAbsences(data, paramsFixture(["absences"]), ctx);
    const sick = rowsOf(section).find((r) => r[0] === "sickLeave")!;
    expect(sick[2]).toBe("ongoing");
    expect(sick[3]).toBe("—");
    expect(kinds(section)).toContain("note");
  });
  it("итоги по годам считаются по показанным строкам", () => {
    const section = buildAbsences(data, paramsFixture(["absences"], { period: { from: "2025-01-01", to: "2025-12-31" } }), ctx);
    // Число в Excel и текст в PDF строит одна ячейка: сверяем сырое число.
    expect(tables(section)[1].rows[0].map((c) => (typeof c === "object" && c !== null ? (c as NumCell).n : c))).toEqual(["2025", 0, 2, 0, 0, 2]);
  });
  it("ни отпусков, ни больничных — «не внесено», а не пустая таблица", () => {
    const section = buildAbsences(employeeFixture(), paramsFixture(["absences"]), ctx);
    expect(section.blocks).toEqual([{ kind: "empty", reason: "not_recorded", text: "rptEmptyNotRecorded" }]);
  });
  it("записи есть, но не в периоде — «за период записей нет»", () => {
    const section = buildAbsences(data, paramsFixture(["absences"], { period: { from: "2024-01-01", to: "2024-12-31" } }), ctx);
    expect(section.blocks[0]).toMatchObject({ kind: "empty", reason: "none_in_period" });
  });
});

const fine = (over: Partial<FineRow> = {}): FineRow => ({
  id: "f1", vehicle_id: "veh", occurred_at: "2026-05-10T08:00:00Z", kind: "speed", amount: 60,
  authority: "Bußgeldstelle Berlin", case_number: "AZ-1", forwarded_on: null, paid_on: null,
  appealed_on: null, driver_id: "emp", driver_unresolved: false, voided_at: null, void_reason: null,
  ...over,
});

describe("штрафы", () => {
  it("строка, статус по датам и сумма за период", () => {
    const data = employeeFixture({ fines: [fine(), fine({ id: "f2", amount: 40, paid_on: "2026-05-30" })] });
    const section = buildFines(data, paramsFixture(["fines"]), ctx);
    expect(rowsOf(section).map((r) => [r[0], r[1], r[2], r[4], r[5], r[6]])).toEqual([
      ["2026-05-10", "fineKindSpeed", "B-KP 1001 · № K-001", "Bußgeldstelle Berlin", "AZ-1", "fineStDriverKnown"],
      ["2026-05-10", "fineKindSpeed", "B-KP 1001 · № K-001", "Bußgeldstelle Berlin", "AZ-1", "finePaid"],
    ]);
    // Сумма — сырым числом: строка валюты зависит от языка документа, смысл — нет.
    expect(tables(section)[0].rows.map((r) => (r[3] as NumCell).n)).toEqual([60, 40]);
    const note = section.blocks.at(-1);
    expect(note?.kind === "note" && note.text.startsWith("rptFinesTotal(amount=100")).toBe(true);
  });
  it("аннулированный остаётся строкой, но без суммы и вне итога", () => {
    const data = employeeFixture({ fines: [fine({ voided_at: "2026-06-01T10:00:00Z", void_reason: "Doppelt" })] });
    const section = buildFines(data, paramsFixture(["fines"]), ctx);
    expect(rowsOf(section)[0].slice(3)).toEqual(["—", "Bußgeldstelle Berlin", "AZ-1", "fineStVoided"]);
    expect(section.blocks.map((b) => (b.kind === "note" ? b.text : null))).toContain("rptVoidedOutOfTotals");
  });
});

describe("ДТП", () => {
  const data = employeeFixture({
    accidents: [{
      id: "a1", vehicle_id: "veh", occurred_at: "2026-04-02T07:30:00Z", fault: "ours",
      insurer_reported_on: "2026-04-03", settled_on: null, report_path: "x.pdf",
      voided_at: null, location_text: "Berlin, Hauptstr.",
    }],
  });
  it("дата, машина, вина, статус и день сообщения страховой", () => {
    const section = buildAccidents(data, paramsFixture(["accidents"]), ctx);
    expect(rowsOf(section)).toEqual([["2026-04-02", "B-KP 1001 · № K-001", "accFaultOurs", "accStReported", "2026-04-03"]]);
  });
  it("вторую сторону не печатает и говорит об этом прямо", () => {
    const section = buildAccidents(data, paramsFixture(["accidents"]), ctx);
    const text = JSON.stringify(section);
    expect(text).not.toContain("other");
    expect(text).toContain("rptAccNoThirdParty");
  });
});

describe("машины, карты и передачи", () => {
  const data = employeeFixture({
    assignments: [{ id: "as1", vehicle_id: "veh", assigned_at: "2025-04-01T06:00:00Z", released_at: null, start_known: false, end_known: true }],
    handovers: [{
      id: "h1", vehicle_id: "veh", from_employee_id: null, to_employee_id: "emp", odometer_km: 42000,
      reason: "scheduled", reason_note: null, submitted_at: "2025-04-01T06:00:00Z",
    }],
    cardHandovers: [{ id: "c1", card_id: "card", action: "issued", occurred_on: "2025-04-02", note: "" }],
  });
  it("закрепление без записанного начала не выдумывает дату", () => {
    const section = buildHandovers(data, paramsFixture(["handovers"]), ctx);
    expect(rowsOf(section, 0)).toEqual([["B-KP 1001 · № K-001", "rptStartNotRecorded", "ongoing"]]);
  });
  it("без галочки имён вторая сторона — «Водитель N», с галочкой — имя", () => {
    const withNames = buildHandovers(data, paramsFixture(["handovers"], { showNames: true }), ctxFixture(true));
    expect(rowsOf(withNames, 1)[0][3]).toBe("George Radu");
    const without = buildHandovers(data, paramsFixture(["handovers"]), ctxFixture(false));
    expect(without.blocks.filter((b) => b.kind === "table").length).toBe(3);
    expect((without.blocks[1] as TableBlock).rows[0][3]).toBe("Водитель 1");
  });
  it("карта: дата, подпись карты и действие", () => {
    const section = buildHandovers(data, paramsFixture(["handovers"]), ctx);
    expect(rowsOf(section, 2)).toEqual([["2025-04-02", "7003", "rptEvCardIssued", "—"]]);
  });
});

describe("документы и инструктажи", () => {
  it("документ — состояние: истёкший в прошлом году виден в досье за тот год со статусом на его конец", () => {
    const data = employeeFixture({
      documents: [{ id: "d1", doc_type: "drivers_license", number: "B12", issued_on: "2020-01-01", expires_on: "2025-06-30", file_path: "p" }],
    });
    const section = buildDocuments(data, paramsFixture(["documents"], { period: { from: "2025-01-01", to: "2025-03-31" } }), ctx);
    expect(rowsOf(section)).toEqual([["licenseDoc", "B12", "2020-01-01", "2025-06-30", "docValid", "rptFileAttached"]]);
  });
  it("инструктаж: у закрытой ведомости — состояние участника, у аннулированной — самой ведомости, черновика нет", () => {
    const data = employeeFixture({
      briefings: [
        { participant_id: "p1", briefing_id: "b1", category: "datenschutz", title: "DSGVO", briefing_date: "2026-02-10", briefing_status: "closed", participant_status: "signed", signed_at: "2026-02-10T10:00:00Z", cycle_months: 12 },
        { participant_id: "p2", briefing_id: "b2", category: "brandschutz", title: "", briefing_date: "2026-03-01", briefing_status: "draft", participant_status: "pending", signed_at: null, cycle_months: 12 },
        { participant_id: "p3", briefing_id: "b3", category: "gleichbehandlung", title: "", briefing_date: "2026-03-05", briefing_status: "annulled", participant_status: "signed", signed_at: "2026-03-05T09:00:00Z", cycle_months: 12 },
      ],
    });
    const section = buildBriefings(data, paramsFixture(["briefings"]), ctx);
    expect(rowsOf(section)).toEqual([
      ["2026-02-10", "DSGVO (briefingCatDatenschutz)", "briefingStatusSigned", "2026-02-10"],
      ["2026-03-05", "briefingCatGleichbehandlung", "briefingStatusAnnulled", "2026-03-05"],
    ]);
    const timeline = buildTimeline(data, paramsFixture(["timeline"]), ctx);
    expect((timeline.blocks[0] as TimelineBlock).items.map((i) => i.date)).not.toContain("2026-03-01");
  });
});

describe("хронология", () => {
  const data = employeeFixture({
    leaves: [{ id: "l1", leave_type: "vacation", status: "approved", starts_on: "2026-06-29", ends_on: "2026-07-03", note: "" }],
    fines: [fine()],
    documents: [{ id: "d1", doc_type: "contract", number: "V-1", issued_on: "2025-03-01", expires_on: null, file_path: null }],
  });
  it("события идут по возрастанию, как читают историю", () => {
    const section = buildTimeline(data, paramsFixture(["timeline", "fines"]), ctx);
    const items = (section.blocks[0] as TimelineBlock).items;
    expect(items.map((i) => i.date)).toEqual([...items.map((i) => i.date)].sort());
    expect(items.map((i) => i.kindLabel)).toEqual(["rptEvInternship", "rptEvHired", "rptEvDocIssued", "rptEvFine", "vacation"]);
  });
  it("штраф в ленту не попадает, если раздел «Штрафы» не отмечен", () => {
    const section = buildTimeline(data, paramsFixture(["timeline"]), ctx);
    expect((section.blocks[0] as TimelineBlock).items.map((i) => i.kindLabel)).not.toContain("rptEvFine");
  });
  it("будущая дата ухода — ещё не событие: человек работает", () => {
    const leaving = employeeFixture({ employee: { ...employeeFixture().employee, employed_until: "2026-12-31", termination_type: "employee" } });
    const future = buildTimeline(leaving, paramsFixture(["timeline"]), ctx);
    expect((future.blocks[0] as TimelineBlock).items.map((i) => i.kindLabel)).not.toContain("rptEvLeft");
    const past = employeeFixture({ employee: { ...employeeFixture().employee, employed_until: "2026-08-31", termination_type: "employee" } });
    const gone = buildTimeline(past, paramsFixture(["timeline"]), ctx);
    expect((gone.blocks[0] as TimelineBlock).items.map((i) => i.kindLabel)).toContain("rptEvLeft");
  });
  it("в САМ день ухода человек ещё работает: «уволен» появляется на следующий день", () => {
    // Граница дня (находка 20.09): дата ухода — последний рабочий день, и утром
    // этого дня водитель едет в рейс. `ctx` стоит на 2026-09-15.
    const lastDay = employeeFixture({
      employee: { ...employeeFixture().employee, employed_until: "2026-09-15", termination_type: "employee" },
    });
    const working = buildTimeline(lastDay, paramsFixture(["timeline"]), ctx);
    expect((working.blocks[0] as TimelineBlock).items.map((i) => i.kindLabel)).not.toContain("rptEvLeft");
    const yesterday = employeeFixture({
      employee: { ...employeeFixture().employee, employed_until: "2026-09-14", termination_type: "employee" },
    });
    const left = buildTimeline(yesterday, paramsFixture(["timeline"]), ctx);
    expect((left.blocks[0] as TimelineBlock).items.map((i) => i.kindLabel)).toContain("rptEvLeft");
  });
});

describe("сводка и документ целиком", () => {
  it("плитки: дни отсутствия и больничные раздельно, прочерк вместо уверенного нуля", () => {
    const summary = buildSummary(employeeFixture(), paramsFixture(["absences"]), ctx);
    expect(summary.tiles.map((t) => [t.label, t.value])).toEqual([
      ["rptTileAbsenceDays", "rptNotRecorded"],
      ["rptTileSickDays", "rptNotRecorded"],
      // Передачи — считаемые акты: ноль здесь факт папки, а не пробел учёта.
      ["rptTileHandovers", "0"],
    ]);
  });
  it("плитки штрафов и ДТП — только при отмеченных внутренних разделах, своя вина красным", () => {
    const data = employeeFixture({
      fines: [fine()],
      accidents: [{ id: "a1", vehicle_id: "veh", occurred_at: "2026-04-02T07:30:00Z", fault: "ours", insurer_reported_on: null, settled_on: null, report_path: null, voided_at: null, location_text: "" }],
    });
    expect(buildSummary(data, paramsFixture(["absences"]), ctx).tiles.map((t) => t.label)).not.toContain("incFines");
    const full = buildSummary(data, paramsFixture(["fines", "accidents"]), ctx).tiles;
    expect(full.find((t) => t.label === "incAccidents")).toMatchObject({ value: "1", note: "rptOwnFaultCount(n=1)", tone: "alert" });
  });
  it("документ: имя в шапке, разделы в порядке реестра, картинок нет", () => {
    const { document } = buildEmployeeDossier(employeeFixture(), paramsFixture(["documents", "timeline"]), ctx);
    expect(document.subject).toBe("George Radu · № K-12");
    expect(document.sections.map((s) => s.id)).toEqual(["timeline", "documents"]);
    expect(document.title).toBe("rptEmployeeDossier");
  });
  it("удалённый по ст. 17 DSGVO обезличен даже в собственном досье", () => {
    const data = employeeFixture({ employee: { ...employeeFixture().employee, archive_reason: DSGVO_DELETED_REASON } });
    const { document } = buildEmployeeDossier(data, paramsFixture([]), ctx);
    expect(document.subject).toBe("rptWordDeleted · № K-12");
  });
});
