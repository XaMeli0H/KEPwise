// Мастер передачи машины (08.10, решение владельца): при выдаче сначала машина, потом
// кому — как у «Замены». При возврате наоборот: выбирают водителя, а его машина (она у
// него ровно одна) подставляется сама.
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/lib/actions/vehicle-handover-actions", () => ({
  handOverVehicle: vi.fn(),
  getVehicleReplaceInfo: vi.fn(async () => ({ vehicle: null, openMarks: [] })),
}));
vi.mock("@/lib/fleet/photo-upload", () => ({ compressImage: vi.fn(), uploadDamageBlob: vi.fn() }));
// Холста в jsdom нет: подпись при выбранном водителе не рисуем.
vi.mock("@/components/fleet/signature-pad", () => ({ SignaturePad: () => null }));

const { HandoverWizard } = await import("./handover-wizard");
const { I18nProvider } = await import("@/lib/i18n/context");
const { messagesFor } = await import("@/lib/i18n/messages");

const de = messagesFor("de");
const vehicles = [
  { id: "v2", fleet_number: "2", plate_number: "KW BL 11", make: "Mercedes-Benz", model: "Sprinter", current_odometer: 37911 },
];

function labels(mode: "issue" | "return") {
  render(
    <I18nProvider locale="de" messages={de}>
      <HandoverWizard
        mode={mode}
        orgId="o1"
        employees={[{ id: "e2", full_name: "Ivan Kulaksyz", vehicleId: mode === "return" ? "v2" : null }]}
        vehicles={vehicles}
        performerName="Chef"
      />
    </I18nProvider>,
  );
  return Array.from(document.querySelectorAll("label.font-semibold")).map((l) => l.textContent);
}

afterEach(cleanup);

describe("HandoverWizard", () => {
  it("выдача: сначала машина, потом кому", () => {
    expect(labels("issue")).toEqual([de.replaceStepVehicle, de.handoverPickDriver]);
  });

  it("возврат: начинается с водителя, машину не выбирают", () => {
    expect(labels("return")).toEqual([de.handoverPickDriverReturn]);
  });

  // Карточка сотрудника → «Возврат машины» (16.10): водитель приходит из адреса.
  function returnFor(fixedEmployeeId: string) {
    render(
      <I18nProvider locale="de" messages={de}>
        <HandoverWizard
          mode="return"
          orgId="o1"
          employees={[{ id: "e2", full_name: "Ivan Kulaksyz", vehicleId: "v2" }]}
          vehicles={vehicles}
          performerName="Chef"
          fixedEmployeeId={fixedEmployeeId}
          returnTo="/employees/e2"
        />
      </I18nProvider>,
    );
    return document.querySelector("select") as HTMLSelectElement;
  }

  it("возврат из карточки: водитель выбран, его машина подставлена", () => {
    expect(returnFor("e2").value).toBe("e2");
    expect(document.body.textContent).toContain("№ 2 · KW BL 11");
  });

  it("чужой или уже без машины сотрудник в адресе — обычный выбор, не тупик", () => {
    expect(returnFor("e-unknown").value).toBe("");
    expect(document.body.textContent).not.toContain("№ 2 · KW BL 11");
  });
});
