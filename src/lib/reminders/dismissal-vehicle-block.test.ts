import { describe, expect, it } from "vitest";
import { dismissalVehicleReminders, mayReceiveDismissalVehicleReminder } from "./dismissal-vehicle-block";
import { assembleReminders } from "./assemble";
import { reminderDetail } from "./detail";

describe("«увольнение ждёт возврата машины» (17.10)", () => {
  const rows = [
    { plate_number: "B-KW 101", fleet_number: 1, employees: { id: "e1", full_name: "Anna Muster" } },
    { plate_number: "B-KW 102", fleet_number: 2, employees: [{ id: "e1", full_name: "Anna Muster" }] },
    { plate_number: " ", fleet_number: 7, employees: { id: "e2", full_name: "Ion Pop" } },
    { plate_number: "B-KW 103", fleet_number: 3, employees: null },
  ];

  it("одна красная строка на человека, со всеми его машинами и ссылкой в карточку", () => {
    const out = dismissalVehicleReminders(rows);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({
      key: "dismissal-vehicle-e1",
      category: "dismissal",
      title: "Anna Muster",
      detailKey: "remDismissalWaitsVehicle",
      detailParams: { plate: "B-KW 101, B-KW 102" },
      href: "/employees/e1",
      severity: "red",
      actionRequired: true,
    });
    // Госномера нет — номер парка, а не пустота.
    expect(out[1].detailParams).toEqual({ plate: "7" });
  });

  it("подпись переводится по языку зрителя", () => {
    const [r] = dismissalVehicleReminders(rows);
    expect(reminderDetail(r, "de")).toContain("B-KW 101, B-KW 102");
    expect(reminderDetail(r, "ru")).toContain("возврата машины");
  });

  it("крестиком не прячется: пока машина не принята, уволенный — её водитель", () => {
    const list = dismissalVehicleReminders(rows);
    const out = assembleReminders({
      dismissedAccess: list,
      links: [],
      routed: [],
      hidden: [{ reminder_key: "dismissal-vehicle-e1", expires_on: "2026-12-31" }],
      today: "2026-10-17",
    });
    expect(out.map((r) => r.key)).toContain("dismissal-vehicle-e1");
  });

  it("пусто — пусто", () => {
    expect(dismissalVehicleReminders([])).toEqual([]);
  });
});

describe("кому строка «увольнение ждёт возврата машины» (17.10)", () => {
  const viewer = (module_access: Record<string, string> | null, extra: Record<string, unknown> = {}) => ({
    membership: { is_owner: false, module_access },
    isPlatformAdmin: false,
    billing: { accessLevel: "full" },
    ...extra,
  });

  it("админ и владелец — как раньше, даже при подписке «только чтение»", () => {
    expect(mayReceiveDismissalVehicleReminder(viewer({ admin: "edit" }))).toBe(true);
    expect(
      mayReceiveDismissalVehicleReminder({ membership: { is_owner: true }, isPlatformAdmin: false, billing: { accessLevel: "read_only" } }),
    ).toBe(true);
  });

  it("«Автопарк: изменять» — он и оформляет акт возврата", () => {
    expect(mayReceiveDismissalVehicleReminder(viewer({ fleet: "edit" }))).toBe(true);
    // Без контекста подписки запись открыта — как canWrite сессии.
    expect(mayReceiveDismissalVehicleReminder(viewer({ fleet: "edit" }, { billing: null }))).toBe(true);
  });

  it("акт провести не может — строки нет", () => {
    expect(mayReceiveDismissalVehicleReminder(viewer({ fleet: "view" }))).toBe(false);
    expect(mayReceiveDismissalVehicleReminder(viewer({ hr: "edit" }))).toBe(false);
    expect(mayReceiveDismissalVehicleReminder(viewer(null))).toBe(false);
    expect(mayReceiveDismissalVehicleReminder(viewer({ fleet: "edit" }, { billing: { accessLevel: "read_only" } }))).toBe(false);
    expect(mayReceiveDismissalVehicleReminder(viewer({ fleet: "edit" }, { billing: { accessLevel: "blocked" } }))).toBe(false);
  });

  it("провайдер в чужой фирме (членства нет) — не адресат", () => {
    expect(mayReceiveDismissalVehicleReminder({ membership: null, isPlatformAdmin: true })).toBe(false);
  });
});
