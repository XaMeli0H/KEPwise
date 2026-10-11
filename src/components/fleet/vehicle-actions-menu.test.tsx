// Меню «⋯» карточки машины: пункты ремонта рисуются строго по флагам прав.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import { VehicleActionsMenu } from "./vehicle-actions-menu";

const ru = messagesFor("ru");

function open(props: Partial<React.ComponentProps<typeof VehicleActionsMenu>>) {
  render(
    <I18nProvider locale="ru" messages={ru}>
      <VehicleActionsMenu vehicleId="v1" canEditFleet={false} canEditDocs={false} {...props} />
    </I18nProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: ru.more }));
}

afterEach(cleanup);

describe("VehicleActionsMenu: ремонт", () => {
  it("добавить ремонт — ссылка ?repair=1, записать работу — ?recorded=1", () => {
    open({ canAddRepair: true, canRecordWork: true });
    expect(screen.getByRole("link", { name: ru.repairAdd }).getAttribute("href")).toBe("/fleet/v1?repair=1");
    expect(screen.getByRole("link", { name: ru.repairRecordDone }).getAttribute("href")).toBe("/fleet/v1?recorded=1");
  });

  it("только «Добавить ремонт» — записи выполненной работы нет", () => {
    open({ canAddRepair: true, canRecordWork: false });
    expect(screen.getByRole("link", { name: ru.repairAdd })).toBeTruthy();
    expect(screen.queryByRole("link", { name: ru.repairRecordDone })).toBeNull();
  });

  it("без прав — ни одного пункта ремонта", () => {
    open({ canEditFleet: true });
    expect(screen.queryByRole("link", { name: ru.repairAdd })).toBeNull();
    expect(screen.queryByRole("link", { name: ru.repairRecordDone })).toBeNull();
  });
});
