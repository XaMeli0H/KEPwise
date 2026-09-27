// Подпись фирмы в акте передачи — с ролью, а не голой картинкой (ночной прогон
// 27.09): в досье было не понять, кто расписался за компанию.
import { describe, expect, it } from "vitest";
import { dossierFixture, ctxFixture } from "./fixtures";
import { buildTimeline } from "./build-timeline";
import { buildDrivers, handoverSignerLabel } from "./build-drivers";
import type { DossierParams } from "./params";

const params: DossierParams = {
  vehicleId: "veh", period: { from: null, to: null }, locale: "ru", format: "pdf",
  attachments: "sketches", showNames: true, sections: ["timeline", "drivers"],
};
const handover = { id: "h1", from_employee_id: null, to_employee_id: "b", odometer_km: 5000, reason: "scheduled", reason_note: null, fuel_percent: null, submitted_at: "2026-05-01T08:00:00Z" };
const companySig = { id: "s-c", parent_id: "h1", role: "company", signer_employee_id: null, signature_path: "c.png", signed_at: "2026-05-01T08:00:00Z" };
const driverSig = { id: "s-b", parent_id: "h1", role: "driver_to", signer_employee_id: "b", signature_path: "b.png", signed_at: "2026-05-01T08:00:00Z" };

describe("подпись представителя фирмы в досье машины", () => {
  it("роль печатается всегда, имя — если он сотрудник", () => {
    const ctx = ctxFixture(true);
    expect(handoverSignerLabel(ctx, { role: "company", signer_employee_id: null })).toBe("handoverRoleCompany");
    expect(handoverSignerLabel(ctx, { role: "company", signer_employee_id: "a" })).toBe("handoverRoleCompany: Anna Nowak");
    expect(handoverSignerLabel(ctx, { role: "driver_to", signer_employee_id: "b" })).toBe("Petru Ionescu");
    expect(handoverSignerLabel(ctx, { role: "driver_to", signer_employee_id: null })).toBeNull();
  });

  it("хронология берёт подпись водителя, даже если фирма расписалась первой", () => {
    const data = dossierFixture({ handovers: [handover], handoverSignatures: [companySig, driverSig] });
    const tl = buildTimeline(data, params, ctxFixture(true)).blocks[0] as { items: { signature?: { key: string; caption?: string } }[] };
    expect(tl.items[0].signature).toEqual({ key: "hsig:s-b", caption: "Petru Ionescu" });
  });

  it("одна подпись фирмы — с ролью, а не без подписи", () => {
    const data = dossierFixture({ handovers: [handover], handoverSignatures: [companySig] });
    const tl = buildTimeline(data, params, ctxFixture(true)).blocks[0] as { items: { signature?: { key: string; caption?: string } }[] };
    expect(tl.items[0].signature).toEqual({ key: "hsig:s-c", caption: "handoverRoleCompany" });
    const { section } = buildDrivers(data, params, ctxFixture(true));
    const imgs = section.blocks.filter((b) => b.kind === "images") as unknown as { images: { key: string; caption?: string }[] }[];
    expect(imgs.flatMap((b) => b.images)).toContainEqual({ key: "hsig:s-c", caption: "2026-05-01 — handoverRoleCompany" });
  });
});
