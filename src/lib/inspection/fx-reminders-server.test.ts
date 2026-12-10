// Push о сроке огнетушителя ведёт в карточку обхода ТОЙ локации, где машина
// (/qa 08.10, U1.2). Раньше адрес был голым `/inspection/<машина>`: у человека,
// чья активная локация другая (или кто в «Все локации»), тап открывал «не
// найдено» — sw.js `companyId` не читает. Теперь — `/locations/open` с депо
// прогона: свой путь (sw.js его пропускает), Sec-Fetch-Site у перехода из SW —
// same-origin/none, межсайтовая защита маршрута его не задевает.
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/push/send-server", () => ({ sendPushToUsers: async () => new Set() }));

const { pushPayload, fxRecipients, fxSendOutcome, fxDoneKeys } = await import("./fx-reminders-server");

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

describe("адресаты push — два ответственных за автопарк (271)", () => {
  const m = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    user_id: `u-${id}`,
    is_owner: false,
    is_active: true,
    module_access: { fleet: "view" } as Record<string, string>,
    ...over,
  });
  const owner = m("owner", { is_owner: true, module_access: {} });
  const rows = [
    { category: "fleet" as const, member_id: "A", slot: 1 as const },
    { category: "fleet" as const, member_id: "B", slot: 2 as const },
  ];

  it("оба с правом — оба адресаты, владелец нет", () => {
    expect(fxRecipients([owner, m("A"), m("B")], rows).map((x) => x.user_id)).toEqual(["u-A", "u-B"]);
  });

  it("один ответственный — как было", () => {
    expect(fxRecipients([owner, m("A")], rows.slice(0, 1)).map((x) => x.user_id)).toEqual(["u-A"]);
  });

  it("оба без права — владельцу", () => {
    const list = [owner, m("A", { module_access: {} }), m("B", { is_active: false })];
    expect(fxRecipients(list, rows).map((x) => x.user_id)).toEqual(["u-owner"]);
  });

  it("двое адресатов, доставлено одному — «sent», следующий прогон ключ не шлёт", () => {
    const outcome = fxSendOutcome(["u-A", "u-B"], new Set(["u-B"]));
    expect(outcome).toEqual({ status: "sent", recipients: ["u-B"] });
    expect(fxDoneKeys([{ key: "fx:v1", status: outcome.status }]).has("fx:v1")).toBe(true);
  });

  it("не доставлено никому — «undelivered», ключ повторится", () => {
    const outcome = fxSendOutcome(["u-A", "u-B"], new Set());
    expect(outcome).toEqual({ status: "undelivered", recipients: [] });
    expect(fxDoneKeys([{ key: "fx:v1", status: outcome.status }]).has("fx:v1")).toBe(false);
  });
});

describe("техосмотр (HU/TÜV) в той же рассылке (10.12)", () => {
  it("ключ журнала свой — не сталкивается с огнетушителем той же машины и даты", async () => {
    const { duePushKey } = await import("./fx-reminders-server");
    expect(duePushKey("fx", "v1", "2026-12-31", 30)).toBe("fx:v1:2026-12-31:30");
    expect(duePushKey("hu", "v1", "2026-12-31", 30)).toBe("hu:v1:2026-12-31:30");
  });

  it("одна машина — текст про техосмотр, тап ведёт в карточку машины", () => {
    const p = pushPayload("ru", org, [{ ...item("v1"), due: "2026-12-31", daysLeft: 21 }], "hu");
    expect(p.body).toContain("B-KW 1");
    expect(p.body).toContain("HU/TÜV");
    expect(p.url).toBe(`/locations/open?org=dep-S&to=${encodeURIComponent("/fleet/v1")}`);
  });

  it("истёкший — отдельный текст", () => {
    const p = pushPayload("ru", org, [{ ...item("v1"), step: "expired" as never, daysLeft: -2 }], "hu");
    expect(p.body).toContain("истёк");
  });
});
