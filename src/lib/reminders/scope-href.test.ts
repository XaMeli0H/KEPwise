import { describe, expect, it } from "vitest";
import { reminderScopeHref } from "./scope-href";

describe("reminderScopeHref — ссылки «Уведомлений» в общем режиме", () => {
  it("обычный режим — адрес как есть", () => {
    expect(reminderScopeHref("/fleet/v1", false, "H")).toBe("/fleet/v1");
    expect(reminderScopeHref("/inspection/v1?x=1", false, "H")).toBe("/inspection/v1?x=1");
  });

  it("общий режим: карточка записи — вход в активную локацию, а не «Выбери локацию»", () => {
    expect(reminderScopeHref("/fleet/v1", true, "S")).toBe("/locations/open?org=S&to=%2Ffleet%2Fv1");
    expect(reminderScopeHref("/employees/e1?tab=sick", true, "S")).toBe(
      "/locations/open?org=S&to=%2Femployees%2Fe1%3Ftab%3Dsick",
    );
    expect(reminderScopeHref("/marktzugang", true, "H")).toBe("/locations/open?org=H&to=%2Fmarktzugang");
  });

  it("общий режим: адрес, открытый в нём, — как есть", () => {
    expect(reminderScopeHref("/settings/profile#security", true, "S")).toBe("/settings/profile#security");
    expect(reminderScopeHref("/employees", true, "S")).toBe("/employees");
    expect(reminderScopeHref("/fleet?stage=service", true, "S")).toBe("/fleet?stage=service");
  });
});
