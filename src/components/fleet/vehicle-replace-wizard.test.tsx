// Мастер «Замена машины» (08.10, решение владельца): сначала машина, на которую меняем,
// потом кто её получает, потом причина. Нынешний водитель выбранной машины получателем
// быть не может — это его же машина, сервер такую замену отклоняет (`invalid_payload`).
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/lib/actions/vehicle-handover-actions", () => ({
  replaceDriverVehicle: vi.fn(),
  getEmployeeCurrentVehicle: vi.fn(async () => ({ vehicle: null, openMarks: [] })),
  getVehicleReplaceInfo: vi.fn(async () => ({ vehicle: null, openMarks: [] })),
}));
vi.mock("@/lib/fleet/photo-upload", () => ({ compressImage: vi.fn(), uploadDamageBlob: vi.fn() }));

const { VehicleReplaceWizard } = await import("./vehicle-replace-wizard");
const { I18nProvider } = await import("@/lib/i18n/context");
const { messagesFor } = await import("@/lib/i18n/messages");

const de = messagesFor("de");
const employees = [
  { id: "e1", full_name: "Andrian Cealic", currentVehiclePlate: "KW BL 10", lastHandoverOn: "2026-10-12" },
  { id: "e2", full_name: "Ivan Kulaksyz", currentVehiclePlate: null },
];
const vehicles = [
  { id: "v1", plate_number: "KW BL 10", make: "Mercedes-Benz", model: "Sprinter", occupantName: "Andrian Cealic", occupantId: "e1" },
  { id: "v2", plate_number: "KW BL 11", make: "Mercedes-Benz", model: "Sprinter", occupantName: null, occupantId: null },
];

function view() {
  render(
    <I18nProvider locale="de" messages={de}>
      <VehicleReplaceWizard orgId="o1" employees={employees} vehicles={vehicles} performerName="Chef" />
    </I18nProvider>,
  );
}

afterEach(cleanup);

describe("VehicleReplaceWizard", () => {
  it("порядок: сначала машина, потом получатель, потом причина", () => {
    view();
    const labels = Array.from(document.querySelectorAll("label.font-semibold")).map((l) => l.textContent);
    expect(labels).toEqual([de.replaceStepNewVehicle, de.replaceStepDriver, de.replaceStepReason]);
  });

  it("нынешнего водителя выбранной машины получателем выбрать нельзя", async () => {
    view();
    fireEvent.focus(screen.getByPlaceholderText(de.repairVehicleSearch));
    fireEvent.click(await screen.findByText((_, el) => el?.tagName === "BUTTON" && /KW BL 10/.test(el.textContent ?? "")));
    const option = (name: string) =>
      screen.getAllByRole("option").find((o) => o.textContent?.startsWith(name)) as HTMLOptionElement;
    expect(option("Andrian Cealic").disabled).toBe(true);
    expect(option("Ivan Kulaksyz").disabled).toBe(false);
  });

  it("водитель в списке — с госномером, без номера парка и без даты (23.10)", () => {
    view();
    const option = screen.getAllByRole("option").find((o) => o.textContent?.startsWith("Andrian Cealic"))!;
    expect(option.textContent).toBe("Andrian Cealic — KW BL 10");
    expect(option.textContent).not.toContain("№");
  });

  it("машина в списке — госномером и моделью, без номера парка (23.10)", async () => {
    view();
    fireEvent.focus(screen.getByPlaceholderText(de.repairVehicleSearch));
    const row = await screen.findByText((_, el) => el?.tagName === "BUTTON" && /KW BL 11/.test(el.textContent ?? ""));
    expect(row.textContent).toContain("KW BL 11 · Mercedes-Benz Sprinter");
    expect(row.textContent).not.toContain("№");
  });
});
