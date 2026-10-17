// Пометка источника пробега в шапке карточки ремонта стоит сразу за км, а не после
// локации: «99 412 km · GLS Pilot с трекера» читалось как «GLS Pilot — с трекера»
// (найдено глазами 18.10, задача 10 «пробег с трекера»).
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import { repairActions } from "@/lib/workshop/repair-stage";
import type { RepairDetail } from "@/lib/maintenance/query";

vi.mock("@/components/workshop/repair-parts", () => ({ RepairParts: () => null }));
vi.mock("@/components/workshop/repair-stage-bar", () => ({ RepairStageBar: () => null }));

import { RepairCard } from "./repair-card";

afterEach(cleanup);

const detail = {
  repair: {
    id: "r1",
    status: "new",
    kind: "repair",
    cause: "repair",
    description: "Тормоза",
    occurred_on: "2026-10-18",
    odometer: 99412,
    finished_at: null,
    finished_odometer: null,
    started_at: null,
    recorded_at: "2026-10-18T07:00:00Z",
    authorName: "Eval Bot",
    labor_cost: 0,
    counter_before: null,
  },
  parts: [],
  events: [],
  resets: [],
  vehicle: { plateNumber: "B-KEP 1016", make: "Mercedes-Benz", model: "Sprinter", locationLabel: "GLS Pilot" },
  partsCost: 0,
  total: 0,
} as unknown as RepairDetail;

describe("RepairCard: пометка источника пробега", () => {
  it("стоит сразу за км, до локации", () => {
    const { container } = render(
      <I18nProvider locale="ru" messages={messagesFor("ru")}>
        <RepairCard
          detail={detail}
          locale="ru"
          tz="Europe/Berlin"
          today="2026-10-18"
          actions={repairActions(
            { status: "new", kind: "repair", liveParts: 0, stockPartsEver: 0, isMine: true, vehicleArchived: false },
            { maintenanceEdit: false },
          )}
          canEditNew={false}
          stock={[]}
          vehicle={null}
          complete={{} as never}
          traces={new Map([["repair_open:r1", { source: "telematics", telematicsKm: 99412, telematicsAt: "2026-10-18T06:00:00Z" }]])}
        />
      </I18nProvider>,
    );
    const text = (container.textContent ?? "").replace(/ | /g, " ");
    expect(text).toMatch(/99 412 km с трекера · GLS Pilot/);
  });
});
