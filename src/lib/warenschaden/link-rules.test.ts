import { describe, expect, it } from "vitest";
import { decideLink, type ComplaintHit } from "./link-rules";

const hit = (o: Partial<ComplaintHit> = {}): ComplaintHit => ({
  id: "c1",
  organization_id: "org",
  status: "lost",
  occurred_on: "2026-09-01",
  driver_id: null,
  client_tour_no: "",
  delivered_at: null,
  ...o,
});

describe("decideLink", () => {
  it("жалоб нет — красное, без привязки", () => {
    const d = decideLink([], "lost", "org");
    expect(d).toMatchObject({ tone: "red", noPriorComplaint: true, complaintId: null, otherDepotOrgId: null });
  });
  it("жалоба «потеряна» — зелёное", () => {
    expect(decideLink([hit()], "lost", "org")).toMatchObject({ tone: "green", complaintId: "c1", noPriorComplaint: false });
  });
  it("открытая жалоба + Verlust — закрыть как потерянную", () => {
    expect(decideLink([hit({ status: "open" })], "lost", "org")).toMatchObject({
      tone: "green_open", closeComplaintAsLost: true, commentOpenComplaint: false,
    });
  });
  it("открытая жалоба + Beschädigung — комментарий, не закрывать", () => {
    expect(decideLink([hit({ status: "waiting_client" })], "damaged", "org")).toMatchObject({
      tone: "green_open", closeComplaintAsLost: false, commentOpenComplaint: true,
    });
  });
  it("подпись получена + Verlust — жёлтое", () => {
    expect(decideLink([hit({ status: "resolved" })], "lost", "org")).toMatchObject({ tone: "yellow", priorSignature: true });
  });
  it("подпись получена + Beschädigung — зелёное", () => {
    expect(decideLink([hit({ status: "resolved" })], "damaged", "org")).toMatchObject({ tone: "green", priorSignature: false });
  });
  it("no_consequence — зелёное и вернуть в работу", () => {
    expect(decideLink([hit({ status: "no_consequence" })], "lost", "org")).toMatchObject({
      tone: "green", reopenFromNoConsequence: true,
    });
  });
  it("archived — зелёное", () => {
    expect(decideLink([hit({ status: "archived" })], "lost", "org").tone).toBe("green");
  });
  it("несколько жалоб — последняя по дате, остальные в others", () => {
    const d = decideLink([hit({ id: "a", occurred_on: "2026-09-01" }), hit({ id: "b", occurred_on: "2026-09-10" })], "lost", "org");
    expect(d.complaintId).toBe("b");
    expect(d.others).toEqual(["a"]);
  });
  it("одна дата — решает id", () => {
    const d = decideLink([hit({ id: "a" }), hit({ id: "b" })], "lost", "org");
    expect(d.complaintId).toBe("b");
  });
  it("жалоба только в чужом депо — other_depot", () => {
    const d = decideLink([hit({ organization_id: "other" })], "lost", "org");
    expect(d).toMatchObject({
      tone: "other_depot", otherDepotOrgId: "other", complaintId: null, noPriorComplaint: false,
      closeComplaintAsLost: false, commentOpenComplaint: false,
    });
  });
  it("жалобы в своём и чужом депо — решает своё", () => {
    const d = decideLink(
      [hit({ id: "mine", organization_id: "org", occurred_on: "2026-09-01" }), hit({ id: "x", organization_id: "other", occurred_on: "2026-09-20" })],
      "lost",
      "org",
    );
    expect(d).toMatchObject({ tone: "green", complaintId: "mine", otherDepotOrgId: null });
    expect(d.others).toEqual([]);
  });
});
