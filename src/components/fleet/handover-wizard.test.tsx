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
  { id: "v2", plate_number: "KW BL 11", make: "Mercedes-Benz", model: "Sprinter", current_odometer: 37911 },
];

function labels(mode: "issue" | "return") {
  render(
    <I18nProvider locale="de" messages={de}>
      <HandoverWizard
        mode={mode}
        orgId="o1"
        employees={[
          {
            id: "e2",
            full_name: "Ivan Kulaksyz",
            vehicleId: mode === "return" ? "v2" : null,
            vehiclePlate: mode === "return" ? "KW BL 11" : null,
            lastCheck: mode === "return" ? { on: "2026-10-12", kind: "handover" as const } : null,
          },
        ]}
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

  it("возврат: водитель в списке — с госномером, без номера парка и без даты (23.10)", () => {
    labels("return");
    const option = Array.from(document.querySelectorAll("option")).find((o) => o.textContent?.startsWith("Ivan"))!;
    expect(option.textContent).toBe("Ivan Kulaksyz — KW BL 11");
    expect(option.textContent).not.toContain("№");
  });

  // Карточка сотрудника → «Возврат машины» (16.10): водитель приходит из адреса.
  function returnFor(fixedEmployeeId: string) {
    render(
      <I18nProvider locale="de" messages={de}>
        <HandoverWizard
          mode="return"
          orgId="o1"
          employees={[{ id: "e2", full_name: "Ivan Kulaksyz", vehicleId: "v2", vehiclePlate: "KW BL 11", lastCheck: { on: "2026-10-12", kind: "handover" as const } }]}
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
    // Машина — госномером, без номера парка; дата последней передачи — в скобках у машины (23.10).
    expect(document.body.textContent).toContain("KW BL 11 (letzte Übergabe 12.10.2026)");
    expect(document.body.textContent).not.toContain("№ 2");
  });

  it("чужой или уже без машины сотрудник в адресе — обычный выбор, не тупик", () => {
    expect(returnFor("e-unknown").value).toBe("");
    // Строка списка госномер несёт, а блок машины с датой и моделью — нет.
    expect(document.body.textContent).not.toContain("letzte Übergabe");
    expect(document.body.textContent).not.toContain("Mercedes-Benz Sprinter");
  });
});
