// Push о сроке огнетушителя ведёт в карточку обхода ТОЙ локации, где машина
// (/qa 08.10, U1.2). Раньше адрес был голым `/inspection/<машина>`: у человека,
// чья активная локация другая (или кто в «Все локации»), тап открывал «не
// найдено» — sw.js `companyId` не читает. Теперь — `/locations/open` с депо
// прогона: свой путь (sw.js его пропускает), Sec-Fetch-Site у перехода из SW —
// same-origin/none, межсайтовая защита маршрута его не задевает.
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/push/send-server", () => ({ sendPushToUsers: async () => new Set() }));

const { pushPayload } = await import("./fx-reminders-server");

const org = { id: "dep-S", name: "Süd" };
const item = (vehicleId: string) => ({
  key: `fx:${vehicleId}`,
  vehicleId,
  plate: "B-KW 1",
  due: "2026-11-01",
  step: "d30" as never,
  daysLeft: 24,
});

describe("pushPayload — куда ведёт тап", () => {
  it("одна машина — вход в локацию прогона и карточка обхода машины", () => {
    const p = pushPayload("ru", org, [item("v1")]);
    expect(p.url).toBe(`/locations/open?org=dep-S&to=${encodeURIComponent("/inspection/v1")}`);
    expect(p.companyId).toBe("dep-S");
  });

  it("адрес проходит фильтр sw.js: свой путь, не «//» и не «/\\\\»", () => {
    const url = pushPayload("ru", org, [item("v1")]).url;
    expect(url.startsWith("/") && !url.startsWith("//") && !url.startsWith("/\\\\")).toBe(true);
  });

  it("несколько машин — по-прежнему лента напоминаний", () => {
    expect(pushPayload("ru", org, [item("v1"), item("v2")]).url).toBe("/reminders");
  });
});
