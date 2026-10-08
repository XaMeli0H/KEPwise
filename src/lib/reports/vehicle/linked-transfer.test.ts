// Досье машины, побывавшей в связанной фирме (237; финальное ревью 08.10): события
// передачи названы с фирмой, а не «Статус», точка пробега передачи — не «вручную».
import { describe, expect, it } from "vitest";
import { cellText } from "@/lib/reports/document";
import { createPeople } from "@/lib/reports/people";
import { buildOdometer } from "./build-odometer";
import { statusLines } from "./build-statuses";
import { makeContext } from "./context";
import { ctxFixture, dossierFixture, fixturePeople } from "./fixtures";
import type { DossierParams } from "./params";

const base: DossierParams = { vehicleId: "veh", period: { from: null, to: null }, locale: "ru", format: "pdf", attachments: "none", showNames: false, sections: ["odometer"] };

describe("досье: передача между фирмами", () => {
  it("события передачи — с названием другой фирмы", () => {
    const data = dossierFixture({
      statusEvents: [
        { previous_status: "active", new_status: "out_of_service", event_type: "transferred_out", created_at: "2026-10-07T09:00:00Z", comment: "Beta GmbH" },
        { previous_status: "out_of_service", new_status: "at_base", event_type: "returned_in", created_at: "2026-10-20T09:00:00Z", comment: "Beta GmbH" },
      ],
    });
    const kinds = statusLines(data, ctxFixture()).map((l) => l.kind);
    expect(kinds).toEqual(["lnkTransferredTo(name=Beta GmbH)", "lnkEvReturnedIn(name=Beta GmbH)"]);
    // В языке документа.
    const ru = makeContext("ru", "Europe/Berlin", "2026-10-25", createPeople(fixturePeople, { showNames: false, driverWord: "Водитель", deletedWord: "—", unknownWord: "—" }));
    expect(statusLines(data, ru)[0].kind).toBe("Передана в фирму «Beta GmbH»");
  });

  it("точка пробега передачи подписана «передача между фирмами»", () => {
    const data = dossierFixture({ odometer: [{ odometer: 120000, recorded_at: "2026-10-07T09:00:00Z", source: "transfer" }] });
    const sec = buildOdometer(data, base, ctxFixture());
    const table = sec.blocks.find((b) => b.kind === "table");
    const row = table && table.kind === "table" ? table.rows[0] : [];
    expect(row.map((c) => cellText(c))).toContain("lnkOdoSourceTransfer");
  });
});
