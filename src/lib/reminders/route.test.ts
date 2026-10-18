import { describe, it, expect } from "vitest";
import { engineFlagArgs } from "./personal";
import { mayReceiveInventoryReminder, mayReceiveVacationReminder, mayReceiveWorktimeReminder, visibleReminders, type Reminder, type RoutingMember } from "./query";
import { inventoryReminders } from "./inventory-block";
import { fuelMonthReminders } from "./fuel-month-block";

const r = (category: Reminder["category"]): Reminder => ({
  key: category,
  category,
  title: "",
  detail: "",
  href: "",
  severity: "yellow",
  actionRequired: false,
});

// «card» (срок топливной карты) идёт ответственному за топливо — на нём и проверяем маршрут.
const resp = [
  { category: "fuel" as const, member_id: "m-fuel", slot: 1 as const },
  { category: "claims" as const, member_id: "m-claims", slot: 1 as const },
];

describe("visibleReminders", () => {
  it("routes a category to its responsible member", () => {
    const out = visibleReminders([r("card"), r("complaint")], {
      responsibilities: resp,
      viewerMemberId: "m-fuel",
      ownerMemberId: "owner",
    });
    expect(out.map((x) => x.category)).toEqual(["card"]);
  });

  it("Warenschaden — ответственному за claims; без права claims — владельцу", () => {
    const members: RoutingMember[] = [
      { id: "owner", is_owner: true, is_active: true, module_access: {} },
      { id: "m-claims", is_owner: false, is_active: true, module_access: { claims: "edit" } },
      { id: "m-fuel", is_owner: false, is_active: true, module_access: { fuel: "edit" } },
    ];
    const opts = { responsibilities: resp, ownerMemberId: "owner", members };
    expect(visibleReminders([r("warenschaden")], { ...opts, viewerMemberId: "m-claims" })).toHaveLength(1);
    expect(visibleReminders([r("warenschaden")], { ...opts, viewerMemberId: "m-fuel" })).toEqual([]);
    expect(visibleReminders([r("warenschaden")], { ...opts, viewerMemberId: "owner" })).toEqual([]);
    const noRight = members.map((m) => (m.id === "m-claims" ? { ...m, module_access: { fuel: "view" } } : m));
    expect(
      visibleReminders([r("warenschaden")], { ...opts, members: noRight, viewerMemberId: "owner" }),
    ).toHaveLength(1);
  });

  it("unassigned categories go to the owner", () => {
    // inspection has no responsible → owner; viewer is owner
    const out = visibleReminders([r("inspection"), r("card")], {
      responsibilities: resp,
      viewerMemberId: "owner",
      ownerMemberId: "owner",
    });
    expect(out.map((x) => x.category)).toEqual(["inspection"]);
  });

  it("shows nothing to a member with no responsibilities and not owner", () => {
    const out = visibleReminders([r("card"), r("inspection")], {
      responsibilities: resp,
      viewerMemberId: "m-nobody",
      ownerMemberId: "owner",
    });
    expect(out).toEqual([]);
  });

  it("personal categories (security) are never routed via responsibilities", () => {
    // даже владельцу — security добавляется адресно на странице, не через фильтр
    const out = visibleReminders([r("security"), r("card")], {
      responsibilities: resp,
      viewerMemberId: "owner",
      ownerMemberId: "owner",
    });
    expect(out).toEqual([]);
  });

  it("дни рождения видит каждый, а не только кадровик", () => {
    // До 16.09 категория birthday маршрутизировалась в «hr»: коллеги о дне
    // рождения не узнавали, он приходил одному человеку.
    const out = visibleReminders([r("birthday"), r("card")], {
      responsibilities: [...resp, { category: "hr" as const, member_id: "m-hr", slot: 1 as const }],
      viewerMemberId: "m-nobody",
      ownerMemberId: "owner",
    });
    expect(out.map((x) => x.category)).toEqual(["birthday"]);
  });

  it("широковещательной становится только новость о коллеге, но не задача", () => {
    const out = visibleReminders([r("service"), r("insurance"), r("uvv")], {
      responsibilities: resp,
      viewerMemberId: "m-nobody",
      ownerMemberId: "owner",
    });
    expect(out).toEqual([]);
  });

  it("поимённый адресат сильнее широковещательной категории", () => {
    const personal: Reminder = { ...r("birthday"), memberId: "m-hr" };
    const out = visibleReminders([personal], {
      responsibilities: resp,
      viewerMemberId: "m-nobody",
      ownerMemberId: "owner",
    });
    expect(out).toEqual([]);
  });

  it("returns empty when viewer has no member id", () => {
    expect(visibleReminders([r("card")], { responsibilities: resp, viewerMemberId: null, ownerMemberId: "owner" })).toEqual([]);
  });
});

describe("visibleReminders — адресное напоминание", () => {
  const addressed = (memberId: string | null): Reminder => ({
    ...r("onboarding"),
    key: `onboarding-${memberId}`,
    memberId,
  });

  it("напоминание с адресатом идёт ему, а не ответственному за категорию", () => {
    // Пункты приёма назначают поимённо: одежду выдаёт кладовщик, сканер —
    // мастер. Слать оба кадровику значит слать их в никуда.
    const out = visibleReminders([addressed("m-store")], {
      responsibilities: [{ category: "hr" as const, member_id: "m-hr", slot: 1 as const }],
      viewerMemberId: "m-store",
      ownerMemberId: "owner",
    });
    expect(out).toHaveLength(1);
  });

  it("чужому адресату не показывается, даже если он ответственный за категорию", () => {
    const out = visibleReminders([addressed("m-store")], {
      responsibilities: [{ category: "hr" as const, member_id: "m-hr", slot: 1 as const }],
      viewerMemberId: "m-hr",
      ownerMemberId: "owner",
    });
    expect(out).toHaveLength(0);
  });

  it("без адресата работает прежняя маршрутизация по категории", () => {
    const out = visibleReminders([addressed(null)], {
      responsibilities: [{ category: "hr" as const, member_id: "m-hr", slot: 1 as const }],
      viewerMemberId: "m-hr",
      ownerMemberId: "owner",
    });
    expect(out).toHaveLength(1);
  });
});

describe("visibleReminders — ответственный без права на модуль", () => {
  // Прогон QA 14.09: назначили ответственным за область человека, у которого нет
  // права на её модуль. Строк он не видит — база их не отдаёт, — а владельцу
  // напоминание уже не адресовано, потому что ответственный назначен. Итог:
  // сроки полисов и UVV не видел никто. Теперь такое напоминание идёт владельцу.
  const owner = { id: "owner", is_owner: true, is_active: true, module_access: {} };
  const withRight = { id: "m-ins", is_owner: false, is_active: true, module_access: { insurance: "edit" } };
  const withoutRight = { id: "m-ins", is_owner: false, is_active: true, module_access: { hr: "edit" } };
  const admin = { id: "m-ins", is_owner: false, is_active: true, module_access: { admin: "edit" } };
  const responsibilities = [{ category: "insurance" as const, member_id: "m-ins", slot: 1 as const }];

  it("напоминание возвращается владельцу", () => {
    const out = visibleReminders([r("insurance")], {
      responsibilities,
      viewerMemberId: "owner",
      ownerMemberId: "owner",
      members: [owner, withoutRight],
    });
    expect(out).toHaveLength(1);
  });

  it("и не показывается самому ответственному, который всё равно его не прочитает", () => {
    const out = visibleReminders([r("insurance")], {
      responsibilities,
      viewerMemberId: "m-ins",
      ownerMemberId: "owner",
      members: [owner, withoutRight],
    });
    expect(out).toHaveLength(0);
  });

  it("с правом на модуль всё по-прежнему: видит ответственный, а не владелец", () => {
    const opts = { responsibilities, ownerMemberId: "owner", members: [owner, withRight] };
    expect(visibleReminders([r("insurance")], { ...opts, viewerMemberId: "m-ins" })).toHaveLength(1);
    expect(visibleReminders([r("insurance")], { ...opts, viewerMemberId: "owner" })).toHaveLength(0);
  });

  it("админ компании считается имеющим доступ ко всем областям", () => {
    const out = visibleReminders([r("insurance")], {
      responsibilities,
      viewerMemberId: "m-ins",
      ownerMemberId: "owner",
      members: [owner, admin],
    });
    expect(out).toHaveLength(1);
  });

  it("отключённого ответственного обходим: напоминание идёт владельцу", () => {
    // Права в строке остаются, а RLS ему уже ничего не отдаёт: категория
    // молча выпадала из ленты у всех (разбор безопасности 14.09).
    const off = { id: "m-ins", is_owner: false, is_active: false, module_access: { insurance: "edit" } };
    const opts = { responsibilities, ownerMemberId: "owner", members: [owner, off] };
    expect(visibleReminders([r("insurance")], { ...opts, viewerMemberId: "owner" })).toHaveLength(1);
    expect(visibleReminders([r("insurance")], { ...opts, viewerMemberId: "m-ins" })).toHaveLength(0);
  });

  it("без списка участников поведение прежнее — права не проверяются", () => {
    const out = visibleReminders([r("insurance")], {
      responsibilities,
      viewerMemberId: "m-ins",
      ownerMemberId: "owner",
    });
    expect(out).toHaveLength(1);
  });
});

describe("маршруты напоминаний после разбора QA 14.09", () => {
  // Склад, гарантия и UVV читаются правом «мастерская», а уходили «Автопарку»;
  // повреждения и проверки машин стояли наоборот относительно подписей категорий.
  const to = (category: Reminder["category"], respCategory: string) =>
    visibleReminders([r(category)], {
      responsibilities: [{ category: respCategory as "fleet", member_id: "m", slot: 1 as const }],
      viewerMemberId: "m",
      ownerMemberId: "owner",
      members: [{ id: "m", is_owner: false, is_active: true, module_access: { [respCategory]: "edit" } }],
    }).length;

  it("склад, гарантия и UVV — ответственному за мастерскую", () => {
    expect(to("stock", "maintenance")).toBe(1);
    expect(to("warranty", "maintenance")).toBe(1);
    expect(to("uvv", "maintenance")).toBe(1);
  });

  it("полисы — ответственному за страховки", () => {
    expect(to("insurance", "insurance")).toBe(1);
  });

  it("повреждения — за повреждения, срок проверки машины — за парк", () => {
    expect(to("damage", "inspection")).toBe(1);
    expect(to("inspection", "fleet")).toBe(1);
  });
});

describe("больничный без скана (186): заведший + ответственный за кадры", () => {
  const sick: Reminder = { ...r("sick_note"), key: "sick-note-1", actionRequired: true, alsoUserIds: ["u-creator"] };
  const members: RoutingMember[] = [
    { id: "m-hr", is_owner: false, is_active: true, module_access: { hr: "edit" } },
    { id: "m-disp", is_owner: false, is_active: true, module_access: { scheduling: "edit" } },
    { id: "owner", is_owner: true, is_active: true, module_access: {} },
  ];
  const see = (viewerMemberId: string, viewerUserId: string, viewerCanSeeHealth: boolean) =>
    visibleReminders([sick], {
      responsibilities: [{ category: "hr", member_id: "m-hr", slot: 1 as const }],
      viewerMemberId,
      ownerMemberId: "owner",
      members,
      viewerUserId,
      viewerCanSeeHealth,
    }).length;

  it("видят оба: ответственный за кадры и диспетчер, который завёл", () => {
    expect(see("m-hr", "u-hr", true)).toBe(1);
    expect(see("m-disp", "u-creator", true)).toBe(1);
  });

  it("один человек в обеих ролях видит строку один раз", () => {
    const out = visibleReminders([sick], {
      responsibilities: [{ category: "hr", member_id: "m-hr", slot: 1 as const }],
      viewerMemberId: "m-hr",
      ownerMemberId: "owner",
      members,
      viewerUserId: "u-creator",
      viewerCanSeeHealth: true,
    });
    expect(out).toHaveLength(1);
  });

  it("посторонний и владелец при назначенном кадровике — не видят", () => {
    expect(see("m-disp", "u-other", true)).toBe(0);
    expect(see("owner", "u-owner", true)).toBe(0);
  });

  it("без права на больничные не видит даже заведший (право отозвали)", () => {
    expect(see("m-disp", "u-creator", false)).toBe(0);
    expect(see("m-hr", "u-hr", false)).toBe(0);
  });
});

describe("visibleReminders — невписанный остаток отпуска (только право на запись)", () => {
  // Строку «перенос неизвестен» видит тот, кто может вписать: остаток пишет
  // `hr` или `fleet` на запись (RLS 214, requireEmployeeAccess). Ответственный за кадры с правом «смотреть»
  // её не исправит, поэтому она уходит владельцу, а не пропадает.
  const owner = { id: "owner", is_owner: true, is_active: true, module_access: {} };
  const responsibilities = [{ category: "hr" as const, member_id: "m-hr", slot: 1 as const }];
  const opts = (hr: RoutingMember) => ({ responsibilities, ownerMemberId: "owner", members: [owner, hr] });

  it("кадровик с правом на запись видит строку", () => {
    const hr = { id: "m-hr", is_owner: false, is_active: true, module_access: { hr: "edit" } };
    expect(visibleReminders([r("vacation")], { ...opts(hr), viewerMemberId: "m-hr" })).toHaveLength(1);
    expect(visibleReminders([r("vacation")], { ...opts(hr), viewerMemberId: "owner" })).toHaveLength(0);
  });

  it("автопарк на запись тоже годится — карточку сотрудника правит fleet|hr", () => {
    const hr = { id: "m-hr", is_owner: false, is_active: true, module_access: { hr: "view", fleet: "edit" } };
    expect(visibleReminders([r("vacation")], { ...opts(hr), viewerMemberId: "m-hr" })).toHaveLength(1);
  });

  it("только «Планирование» на запись остаток не впишет — строка у владельца", () => {
    const hr = { id: "m-hr", is_owner: false, is_active: true, module_access: { hr: "view", scheduling: "edit" } };
    expect(visibleReminders([r("vacation")], { ...opts(hr), viewerMemberId: "m-hr" })).toHaveLength(0);
    expect(visibleReminders([r("vacation")], { ...opts(hr), viewerMemberId: "owner" })).toHaveLength(1);
  });

  it("ответственный только с просмотром — строка у владельца", () => {
    const hr = { id: "m-hr", is_owner: false, is_active: true, module_access: { hr: "view" } };
    expect(visibleReminders([r("vacation")], { ...opts(hr), viewerMemberId: "m-hr" })).toHaveLength(0);
    expect(visibleReminders([r("vacation")], { ...opts(hr), viewerMemberId: "owner" })).toHaveLength(1);
  });
});

describe("visibleReminders — «Инвентарь» (ответственный с правом на запись)", () => {
  const owner = { id: "owner", is_owner: true, is_active: true, module_access: {} };
  const row = { key: "inventory-min", category: "inventory", title: "", detail: "", href: "/inventory?low=1", severity: "yellow", actionRequired: true } as Reminder;
  const opts = (m: RoutingMember) => ({
    responsibilities: [{ category: "inventory" as const, member_id: "m-inv", slot: 1 as const }],
    ownerMemberId: "owner",
    members: [owner, m],
  });

  it("ответственный с «Инвентарём» на запись получает строку", () => {
    const inv = { id: "m-inv", is_owner: false, is_active: true, module_access: { inventory: "edit" } };
    expect(visibleReminders([row], { ...opts(inv), viewerMemberId: "m-inv" })).toHaveLength(1);
    expect(visibleReminders([row], { ...opts(inv), viewerMemberId: "owner" })).toHaveLength(0);
  });

  it("ответственный только с просмотром не закроет пересчёт — строка у владельца", () => {
    const inv = { id: "m-inv", is_owner: false, is_active: true, module_access: { inventory: "view" } };
    expect(visibleReminders([row], { ...opts(inv), viewerMemberId: "m-inv" })).toHaveLength(0);
    expect(visibleReminders([row], { ...opts(inv), viewerMemberId: "owner" })).toHaveLength(1);
  });
});

describe("visibleReminders — «пересчёт открыт дольше 7 дней» (уже отобран по руководителю)", () => {
  // Движок оставляет строку только руководителю пересчёта (inventory_count_leader).
  // Маршрут по ответственному поверх этого отдавал её лишь ответственному-руководителю:
  // руководитель не ответственный — не видит, ответственный не руководитель — строки
  // у него нет вовсе. Итог — строку не получал никто.
  const owner = { id: "owner", is_owner: true, is_active: true, module_access: {} };
  const resp = { id: "m-resp", is_owner: false, is_active: true, module_access: { inventory: "edit" } };
  const leader = { id: "m-lead", is_owner: false, is_active: true, module_access: { inventory: "edit" } };
  const opts = {
    responsibilities: [{ category: "inventory" as const, member_id: "m-resp", slot: 1 as const }],
    ownerMemberId: "owner",
    members: [owner, resp, leader],
  };
  const stale = (forLeader: boolean): Reminder[] =>
    inventoryReminders({
      openCounts: [{ id: "c1", title: "Inventur", started_at: "2026-09-01T08:00:00Z", leader: forLeader }],
      belowMin: null,
      today: "2026-10-08",
      canWrite: true,
      timezone: "Europe/Berlin",
    });

  it("руководитель, не ответственный, получает строку", () => {
    expect(visibleReminders(stale(true), { ...opts, viewerMemberId: "m-lead" })).toHaveLength(1);
  });

  it("ответственный, не руководитель, строки не получает (движок её не родил)", () => {
    expect(visibleReminders(stale(false), { ...opts, viewerMemberId: "m-resp" })).toHaveLength(0);
  });
});

describe("mayReceiveVacationReminder — считать ли гроссбух отпуска для зрителя", () => {
  // Гроссбух отпуска — самый дорогой блок декабрьской ленты (все отпуска и строки
  // годов). Тому, до кого строка не дойдёт ни при каком маршруте, его не считаем.
  const m = (module_access: Record<string, string>, is_owner = false) => ({ is_owner, module_access });

  it("водитель / только просмотр / только планирование — никогда", () => {
    expect(mayReceiveVacationReminder({ isPlatformAdmin: false, membership: m({ fleet: "view" }) })).toBe(false);
    expect(mayReceiveVacationReminder({ isPlatformAdmin: false, membership: m({ hr: "view", scheduling: "edit" }) })).toBe(false);
    expect(mayReceiveVacationReminder({ isPlatformAdmin: false, membership: m({}) })).toBe(false);
    expect(mayReceiveVacationReminder({ isPlatformAdmin: false, membership: null })).toBe(false);
  });

  it("владелец, админ, hr|fleet на запись, платформа — да", () => {
    expect(mayReceiveVacationReminder({ isPlatformAdmin: false, membership: m({}, true) })).toBe(true);
    expect(mayReceiveVacationReminder({ isPlatformAdmin: false, membership: m({ admin: "edit" }) })).toBe(true);
    expect(mayReceiveVacationReminder({ isPlatformAdmin: false, membership: m({ hr: "edit" }) })).toBe(true);
    expect(mayReceiveVacationReminder({ isPlatformAdmin: false, membership: m({ fleet: "edit" }) })).toBe(true);
    expect(mayReceiveVacationReminder({ isPlatformAdmin: true, membership: null })).toBe(true);
  });
});

describe("mayReceiveInventoryReminder — читать ли «Инвентарь» для зрителя", () => {
  const m = (module_access: Record<string, string>, is_owner = false) => ({ is_owner, module_access });

  it("водитель, диспетчер, без членства — нет", () => {
    expect(mayReceiveInventoryReminder({ isPlatformAdmin: false, membership: m({ fleet: "edit" }) })).toBe(false);
    expect(mayReceiveInventoryReminder({ isPlatformAdmin: false, membership: m({}) })).toBe(false);
    expect(mayReceiveInventoryReminder({ isPlatformAdmin: false, membership: null })).toBe(false);
  });

  it("владелец, админ, «Инвентарь» view|edit, платформа — да", () => {
    expect(mayReceiveInventoryReminder({ isPlatformAdmin: false, membership: m({}, true) })).toBe(true);
    expect(mayReceiveInventoryReminder({ isPlatformAdmin: false, membership: m({ admin: "edit" }) })).toBe(true);
    expect(mayReceiveInventoryReminder({ isPlatformAdmin: false, membership: m({ inventory: "view" }) })).toBe(true);
    expect(mayReceiveInventoryReminder({ isPlatformAdmin: false, membership: m({ inventory: "edit" }) })).toBe(true);
    expect(mayReceiveInventoryReminder({ isPlatformAdmin: true, membership: null })).toBe(true);
  });
});

describe("visibleReminders — срок хранения учёта рабочего времени (право worktime)", () => {
  const owner = { id: "owner", is_owner: true, is_active: true, module_access: {} };
  const row = { key: "worktime-retention-2026-02", category: "worktime", title: "", detail: "", href: "/worktime", severity: "yellow", actionRequired: true } as Reminder;
  const opts = (m: RoutingMember) => ({
    responsibilities: [{ category: "hr" as const, member_id: "m-hr", slot: 1 as const }],
    ownerMemberId: "owner",
    members: [owner, m],
  });

  it("ответственный за кадры с правом worktime получает строку", () => {
    const hr = { id: "m-hr", is_owner: false, is_active: true, module_access: { hr: "edit", worktime: "view" } };
    expect(visibleReminders([row], { ...opts(hr), viewerMemberId: "m-hr" })).toHaveLength(1);
    expect(visibleReminders([row], { ...opts(hr), viewerMemberId: "owner" })).toHaveLength(0);
  });

  it("ответственный за кадры без права worktime строку не прочтёт — она у владельца", () => {
    const hr = { id: "m-hr", is_owner: false, is_active: true, module_access: { hr: "edit" } };
    expect(visibleReminders([row], { ...opts(hr), viewerMemberId: "m-hr" })).toHaveLength(0);
    expect(visibleReminders([row], { ...opts(hr), viewerMemberId: "owner" })).toHaveLength(1);
  });
});

describe("mayReceiveWorktimeReminder — читать ли учёт времени для зрителя", () => {
  const m = (module_access: Record<string, string>, is_owner = false) => ({ is_owner, module_access });

  it("водитель, кадровик без worktime, без членства, платформа — нет", () => {
    expect(mayReceiveWorktimeReminder({ isPlatformAdmin: false, membership: m({ fleet: "edit" }) })).toBe(false);
    expect(mayReceiveWorktimeReminder({ isPlatformAdmin: false, membership: m({ hr: "edit" }) })).toBe(false);
    expect(mayReceiveWorktimeReminder({ isPlatformAdmin: false, membership: null })).toBe(false);
    // Политики учёта без платформенного обхода (232): чтение вернуло бы пусто.
    expect(mayReceiveWorktimeReminder({ isPlatformAdmin: true, membership: null })).toBe(false);
  });

  it("владелец, админ, worktime view|edit — да", () => {
    expect(mayReceiveWorktimeReminder({ isPlatformAdmin: false, membership: m({}, true) })).toBe(true);
    expect(mayReceiveWorktimeReminder({ isPlatformAdmin: false, membership: m({ admin: "edit" }) })).toBe(true);
    expect(mayReceiveWorktimeReminder({ isPlatformAdmin: false, membership: m({ worktime: "view" }) })).toBe(true);
    expect(mayReceiveWorktimeReminder({ isPlatformAdmin: false, membership: m({ worktime: "edit" }) })).toBe(true);
  });
});

describe("engineFlagArgs — одни аргументы движка для колокольчика и «Внимания»", () => {
  const viewer = (module_access: Record<string, string>, billing?: { accessLevel: string }) => ({
    organization: { id: "org" },
    membership: { id: "m1", is_owner: false, module_access },
    isPlatformAdmin: false,
    billing,
  });

  it("водитель: ни отпуска, ни «Инвентаря»; запись открыта, пока нет billing", () => {
    expect(engineFlagArgs(viewer({ fleet: "view" }))).toEqual([false, true, false, false, false]);
  });

  it("кладовщик на подписке «только чтение»", () => {
    expect(engineFlagArgs(viewer({ inventory: "edit" }, { accessLevel: "read_only" }))).toEqual([false, false, true, false, false]);
  });
});

describe("строка про незакрытые месяцы топлива — всем, у кого «Топливо: запись» (спек § 6)", () => {
  const line = fuelMonthReminders(
    { months: [{ month: "2026-09", closed: false, hasBothInvoices: true, deadline: null, hasData: true }], reconcile: true },
    "2026-10-20",
  );

  it("обычный сотрудник с правом записи видит строку, хотя ответственный за топливо — другой", () => {
    // Движок считает строку только для того, кто может закрыть месяц
    // (`mayReceiveFuelAuditReminder`), — маршрут по ответственному её больше не режет.
    const out = visibleReminders(line, { responsibilities: resp, viewerMemberId: "m-editor", ownerMemberId: "owner" });
    expect(out.map((x) => x.category)).toEqual(["fuel_audit"]);
  });

  it("ответственный и владелец видят её по-прежнему", () => {
    for (const viewer of ["m-fuel", "owner"]) {
      expect(visibleReminders(line, { responsibilities: resp, viewerMemberId: viewer, ownerMemberId: "owner" })).toHaveLength(1);
    }
  });
});

describe("visibleReminders — два ответственных на раздел (271)", () => {
  const owner: RoutingMember = { id: "owner", is_owner: true, is_active: true, module_access: {} };
  const a: RoutingMember = { id: "m-a", is_owner: false, is_active: true, module_access: { insurance: "edit" } };
  const b: RoutingMember = { id: "m-b", is_owner: false, is_active: true, module_access: { insurance: "view" } };
  const responsibilities = [
    { category: "insurance" as const, member_id: "m-a", slot: 1 as const },
    { category: "insurance" as const, member_id: "m-b", slot: 2 as const },
  ];
  const opts = { responsibilities, ownerMemberId: "owner", members: [owner, a, b] };

  it("второй ответственный с правом видит строку раздела — одну", () => {
    const out = visibleReminders([r("insurance")], { ...opts, viewerMemberId: "m-b" });
    expect(out).toHaveLength(1);
    expect(visibleReminders([r("insurance")], { ...opts, viewerMemberId: "m-a" })).toHaveLength(1);
  });

  it("владелец не видит, если у обоих есть право", () => {
    expect(visibleReminders([r("insurance")], { ...opts, viewerMemberId: "owner" })).toHaveLength(0);
  });

  it("второй без права выпадает, первый видит, владелец — нет", () => {
    const noRight = { ...b, module_access: { hr: "edit" } };
    const o = { ...opts, members: [owner, a, noRight] };
    expect(visibleReminders([r("insurance")], { ...o, viewerMemberId: "m-b" })).toHaveLength(0);
    expect(visibleReminders([r("insurance")], { ...o, viewerMemberId: "m-a" })).toHaveLength(1);
    expect(visibleReminders([r("insurance")], { ...o, viewerMemberId: "owner" })).toHaveLength(0);
  });

  it("оба отключены — владельцу", () => {
    const o = { ...opts, members: [owner, { ...a, is_active: false }, { ...b, is_active: false }] };
    expect(visibleReminders([r("insurance")], { ...o, viewerMemberId: "owner" })).toHaveLength(1);
    expect(visibleReminders([r("insurance")], { ...o, viewerMemberId: "m-a" })).toHaveLength(0);
  });

  it("без списка участников — оба видят, права не проверяются (как было)", () => {
    const o = { responsibilities, ownerMemberId: "owner" };
    expect(visibleReminders([r("insurance")], { ...o, viewerMemberId: "m-b" })).toHaveLength(1);
    expect(visibleReminders([r("insurance")], { ...o, viewerMemberId: "owner" })).toHaveLength(0);
  });
});
