import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import {
  awaitingMyConfirmation,
  blockerKey,
  historySegments,
  KNOWN_TRANSFER_CODES,
  linkSideFor,
  membershipOpens,
  otherCompanyAt,
  parseBlocker,
  transferErrorCode,
  transferEventText,
  transferredAway,
  withOpenRights,
  type OwnMembership,
} from "./logic";
import type { CompanyLinkSides, HistorySegment, TransferJournalRow } from "./types";
import { lockedRecordCode } from "./locked";

const A = "00000000-0000-0000-0000-00000000000a";
const B = "00000000-0000-0000-0000-00000000000b";
const C = "00000000-0000-0000-0000-00000000000c";

const link = (over: Partial<CompanyLinkSides> = {}): CompanyLinkSides => ({
  company_a: A,
  company_b: B,
  status: "proposed",
  a_confirmed_at: null,
  b_confirmed_at: null,
  ...over,
});

describe("blockerKey", () => {
  it("ключ словаря = lnkBlock_ + код", () => {
    expect(blockerKey("handed_out")).toBe("lnkBlock_handed_out");
    expect(blockerKey("tracker_check_failed")).toBe("lnkBlock_tracker_check_failed");
  });
});

describe("transferErrorCode: отказы передачи", () => {
  it("номер в тексте переживает разбор (решение A)", () => {
    expect(transferErrorCode("… plate_taken:KW-BL 21")).toBe("lnkBlock_plate_taken:KW-BL 21");
    expect(transferErrorCode("vin_taken:WDB9066331S123456")).toBe("lnkBlock_vin_taken:WDB9066331S123456");
    expect(transferErrorCode("inventory_number_taken:INV-00042")).toBe("lnkBlock_inventory_number_taken:INV-00042");
  });

  it("каждый блокер превью отдаёт ключ lnkBlock_<код>", () => {
    for (const code of [
      "link_inactive", "forbidden", "handed_out", "open_repairs", "unsigned_damage", "open_tasks",
      "count_open", "qty_invalid", "place_other_org", "item_missing", "place_required",
      "target_item_invalid", "place_archived",
    ]) {
      expect(transferErrorCode(code)).toBe(`lnkBlock_${code}`);
    }
  });

  it("не путает код с похожим подстрочным: transfer_origin_forbidden ≠ forbidden", () => {
    expect(transferErrorCode("transfer_origin_forbidden")).toBe("lnkErr_transfer_origin_forbidden");
  });

  it("распознаёт код, обёрнутый текстом", () => {
    expect(transferErrorCode("Error: open_repairs (P0001)")).toBe("lnkBlock_open_repairs");
  });

  it("неизвестное уходит в общий разбор базы, а не в сырой текст", () => {
    expect(transferErrorCode("something odd")).toBe("errSaveFailed");
    // Нарушение политики — тот же отказ, что у остальных действий.
    expect(transferErrorCode("new row violates row-level security policy")).toBe("errNoRightsHere");
  });
});

describe("transferErrorCode: значения нового вида (финальное ревью 08.10)", () => {
  it("неподписанный акт приходит с днём — день сохраняется", () => {
    expect(transferErrorCode("unsigned_damage:2026-09-30")).toBe("lnkBlock_unsigned_damage:2026-09-30");
    expect(parseBlocker("unsigned_damage:2026-09-30")).toEqual({ code: "unsigned_damage", value: "2026-09-30" });
  });

  it("страж «как мяч» — отказ с названием фирмы, а не блокер", () => {
    expect(transferErrorCode("transferred_record_locked:Beta GmbH")).toBe("lnkErr_transferred_record_locked:Beta GmbH");
  });
});

describe("lockedRecordCode", () => {
  it("машина и вещь — свои тексты, фирма в {n}, регистр сохранён", () => {
    expect(lockedRecordCode("transferred_record_locked:Beta GmbH")).toBe("lnkErr_transferred_record_locked:Beta GmbH");
    expect(lockedRecordCode("ERROR: transferred_record_locked:Beta GmbH", "inventory_item")).toBe(
      "lnkErr_transferred_item_locked:Beta GmbH",
    );
  });
  it("чужой отказ — null", () => {
    expect(lockedRecordCode("item_has_history")).toBeNull();
    expect(lockedRecordCode(null)).toBeNull();
    expect(lockedRecordCode("not_transferred_record_locked_x")).toBeNull();
  });
});

describe("transferredAway: пометка архивной карточки отдавшей фирмы", () => {
  const seg = (over: Partial<HistorySegment>): HistorySegment => ({
    companyName: "Фирма А", from: null, to: "2026-10-07", orgId: A, recordId: "card-a", ongoing: false, ...over,
  });
  it("А→Б: карточка А — «передана в Б» в день передачи", () => {
    const segments = [seg({}), seg({ companyName: "Фирма Б", from: "2026-10-07", to: "2026-10-25", orgId: B, recordId: "card-b", ongoing: true })];
    expect(transferredAway(segments, "card-a")).toEqual({ companyName: "Фирма Б", on: "2026-10-07" });
  });
  it("А→Б→В на карточке А — ушла в Б (а не туда, где объект сейчас)", () => {
    const segments = [
      seg({}),
      seg({ companyName: "Фирма Б", from: "2026-10-07", to: "2026-10-12", orgId: B, recordId: "card-b" }),
      seg({ companyName: "Фирма В", from: "2026-10-12", to: "2026-10-25", orgId: C, recordId: "card-c", ongoing: true }),
    ];
    expect(transferredAway(segments, "card-a")).toEqual({ companyName: "Фирма Б", on: "2026-10-07" });
  });
  it("вернули «как мяч» (хвоста нет) или истории нет — null", () => {
    const back = [seg({}), seg({ companyName: "Фирма Б", from: "2026-10-07", to: "2026-10-20", orgId: B, recordId: "card-b" })];
    expect(transferredAway(back, "card-a")).toBeNull();
    expect(transferredAway([], "card-a")).toBeNull();
  });
});

describe("transferEventText: события статуса при передаче", () => {
  const tf = (k: string, p: Record<string, string>) => `${k}(${p.name})`;
  it("три события — свои ключи, фирма из comment", () => {
    expect(transferEventText("transferred_out", "Beta GmbH", tf)).toBe("lnkTransferredTo(Beta GmbH)");
    expect(transferEventText("transferred_in", "Alpha GmbH", tf)).toBe("lnkEvTransferredIn(Alpha GmbH)");
    expect(transferEventText("returned_in", " Beta GmbH ", tf)).toBe("lnkEvReturnedIn(Beta GmbH)");
  });
  it("пустой comment — прочерк; чужое событие — null", () => {
    expect(transferEventText("transferred_out", "", tf)).toBe("lnkTransferredTo(—)");
    expect(transferEventText("breakdown", "x", tf)).toBeNull();
  });
});

describe("transferErrorCode: SQLSTATE", () => {
  it("неизвестный текст + 42501 -> отказ прав, а не общее «не сохранилось»", () => {
    expect(transferErrorCode("odd", undefined, "42501")).toBe("errNoRightsHere");
    expect(transferErrorCode("odd", "link", "23505")).toBe("errAlreadyExists");
  });

  it("известный код SQLSTATE не перебивает", () => {
    expect(transferErrorCode("open_repairs", undefined, "P0001")).toBe("lnkBlock_open_repairs");
  });
});

describe("parseBlocker", () => {
  it("код со значением", () => {
    expect(parseBlocker("plate_taken:KW-BL 21")).toEqual({ code: "plate_taken", value: "KW-BL 21" });
    expect(parseBlocker("inventory_number_taken:INV-00042")).toEqual({
      code: "inventory_number_taken",
      value: "INV-00042",
    });
  });

  it("значение с двоеточием сохраняется целиком", () => {
    expect(parseBlocker("vin_taken:A:B")).toEqual({ code: "vin_taken", value: "A:B" });
  });

  it("код без значения", () => {
    expect(parseBlocker("handed_out")).toEqual({ code: "handed_out", value: null });
    expect(parseBlocker("plate_taken:")).toEqual({ code: "plate_taken", value: null });
  });
});

describe("transferErrorCode: шаги связки", () => {
  it("коды связки — lnkErr_<код>", () => {
    for (const code of [
      "not_found", "invalid_argument", "accept_required", "same_company", "not_a_company",
      "link_exists", "link_closed", "already_confirmed",
    ]) {
      expect(transferErrorCode(code)).toBe(`lnkErr_${code}`);
    }
  });

  it("forbidden: у передачи — блокер, у связки — свой отказ", () => {
    expect(transferErrorCode("forbidden")).toBe("lnkBlock_forbidden");
    expect(transferErrorCode("forbidden", "link")).toBe("lnkErr_forbidden");
    expect(transferErrorCode("link_inactive", "link")).toBe("lnkBlock_link_inactive");
  });
});

describe("linkSideFor / awaitingMyConfirmation", () => {
  it("сторона определяется по id фирмы", () => {
    expect(linkSideFor(link(), A)).toBe("a");
    expect(linkSideFor(link(), B)).toBe("b");
    expect(linkSideFor(link(), C)).toBeNull();
  });

  it("ждёт ответа только сторона без отметки при proposed", () => {
    const l = link({ a_confirmed_at: "2026-10-07T10:00:00Z" });
    expect(awaitingMyConfirmation(l, A)).toBe(false);
    expect(awaitingMyConfirmation(l, B)).toBe(true);
    expect(awaitingMyConfirmation(l, C)).toBe(false);
    expect(awaitingMyConfirmation(link(), A)).toBe(true);
    expect(awaitingMyConfirmation(link(), B)).toBe(true);
  });

  it("закрытая или действующая связка ответа не ждёт", () => {
    for (const status of ["active", "declined", "dissolved"] as const) {
      expect(awaitingMyConfirmation(link({ status }), A)).toBe(false);
      expect(awaitingMyConfirmation(link({ status }), B)).toBe(false);
    }
  });
});

describe("historySegments", () => {
  // Пустой `id` по умолчанию различается по номеру, чтобы строки не слипались.
  let n = 0;
  const row = (over: Partial<TransferJournalRow>): TransferJournalRow => ({
    id: `t${++n}`,
    source_org: A,
    source_id: "card-a",
    target_org: B,
    target_id: "card-b",
    source_name: "Фирма А",
    target_name: "Фирма Б",
    transferred_at: "2026-10-07T09:00:00Z",
    object_key: "k",
    ...over,
  });
  const back = (over: Partial<TransferJournalRow> = {}) =>
    row({
      source_org: B, source_id: "card-b", source_name: "Фирма Б",
      target_org: A, target_id: "card-a", target_name: "Фирма А",
      transferred_at: "2026-10-20T08:00:00Z",
      ...over,
    });

  it("А→Б→А на оживлённой карточке А: «А до 07.10» и «Б 07.10–20.10», хвоста нет", () => {
    expect(historySegments([back(), row({})], "card-a", "2026-10-25")).toEqual([
      { companyName: "Фирма А", from: null, to: "2026-10-07", orgId: A, recordId: "card-a", ongoing: false },
      { companyName: "Фирма Б", from: "2026-10-07", to: "2026-10-20", orgId: B, recordId: "card-b", ongoing: false },
    ]);
  });

  it("одна передача, карточка получателя: один отрезок прежней фирмы", () => {
    expect(historySegments([row({})], "card-b", "2026-10-25")).toEqual([
      { companyName: "Фирма А", from: null, to: "2026-10-07", orgId: A, recordId: "card-a", ongoing: false },
    ]);
  });

  it("цепочка А→Б→В: два отрезка по порядку", () => {
    const rows = [
      row({}),
      row({
        source_org: B, source_id: "card-b", target_org: C, target_id: "card-c",
        source_name: "Фирма Б", target_name: "Фирма В", transferred_at: "2026-10-12T08:00:00Z",
      }),
    ];
    expect(historySegments(rows, "card-c", "2026-10-25").map((s) => [s.companyName, s.from, s.to])).toEqual([
      ["Фирма А", null, "2026-10-07"],
      ["Фирма Б", "2026-10-07", "2026-10-12"],
    ]);
  });

  it("архивная карточка отправителя: хвост «куда уехала» до сегодня", () => {
    expect(historySegments([row({})], "card-a", "2026-10-25")).toEqual([
      { companyName: "Фирма А", from: null, to: "2026-10-07", orgId: A, recordId: "card-a", ongoing: false },
      // Хвост ведёт на живую карточку получателя.
      { companyName: "Фирма Б", from: "2026-10-07", to: "2026-10-25", orgId: B, recordId: "card-b", ongoing: true },
    ]);
  });

  it("переименование: сегодняшнее имя фирмы не важно — решает id записи, ложного хвоста нет", () => {
    // Снимок в журнале — «Фирма Б», сегодня она «Б GmbH»; вызывающему имя не нужно вовсе.
    const s = historySegments([row({ target_name: "Фирма Б" })], "card-b", "2026-10-25");
    expect(s).toHaveLength(1);
  });

  it("локация: target_org — локация фирмы, снимок хранит название головной; хвоста нет", () => {
    const LOC = "00000000-0000-0000-0000-0000000000d1";
    const s = historySegments([row({ target_org: LOC, target_name: "Фирма Б" })], "card-b", "2026-10-25");
    expect(s).toHaveLength(1);
    // А из архива отправителя хвост ведёт в локацию получателя: orgId — как в журнале.
    const tail = historySegments([row({ target_org: LOC })], "card-a", "2026-10-25")[1];
    expect(tail).toEqual({ companyName: "Фирма Б", from: "2026-10-07", to: "2026-10-25", orgId: LOC, recordId: "card-b", ongoing: true });
  });

  it("архив А после А→Б→В (цепочка из transfer_chain): «Б 07.10–12.10» и хвост «В», а не ложное «сейчас в Б»", () => {
    // Человек — член только А: стороны Б и В приходят без id (решение W).
    const rows = [
      row({ target_org: null, target_id: null }),
      row({
        source_org: null, source_id: null, target_org: null, target_id: null,
        source_name: "Фирма Б", target_name: "Фирма В", transferred_at: "2026-10-12T08:00:00Z",
      }),
    ];
    const s = historySegments(rows, "card-a", "2026-10-25");
    expect(s.map((x) => [x.companyName, x.from, x.to, x.ongoing, x.recordId])).toEqual([
      ["Фирма А", null, "2026-10-07", false, "card-a"],
      ["Фирма Б", "2026-10-07", "2026-10-12", false, null],
      ["Фирма В", "2026-10-12", "2026-10-25", true, null],
    ]);
    // Без id стороны кнопки нет, даже если членство в той организации вдруг есть.
    const own = { organization_id: B, is_owner: true, module_access: null };
    expect(withOpenRights(s, "card-a", "vehicle", [own]).map((x) => x.canOpen)).toEqual([false, false, false]);
  });

  it("вещь (243): кнопка — по видимости вещи стороны (id из цепочки), а не по членству в организации стороны", () => {
    // Член только локации фирмы Б: сторона Б пришла из transfer_chain с id — её вещь он
    // видит; членства в головной Б (orgId строки журнала) у него нет.
    const s = historySegments([row({})], "card-a", "2026-10-25");
    const depotOnly = { organization_id: "depot-b2", is_owner: false, module_access: { inventory: "edit" } };
    expect(withOpenRights(s, "card-a", "inventory_item", [depotOnly]).map((x) => x.canOpen)).toEqual([false, true]);
    // Без членства с «Инвентарём» хоть где-то — кнопки нет (платформа без членства — тоже).
    const fleetOnly = { ...depotOnly, module_access: { fleet: "edit" } };
    expect(withOpenRights(s, "card-a", "inventory_item", [fleetOnly]).map((x) => x.canOpen)).toEqual([false, false]);
    // Сторона без id (вещь не видна) — кнопки нет.
    const hidden = historySegments([row({ target_org: null, target_id: null })], "card-a", "2026-10-25");
    expect(withOpenRights(hidden, "card-a", "inventory_item", [depotOnly]).map((x) => x.canOpen)).toEqual([false, false]);
  });

  it("две фирмы с одним названием: различает id записи, а не имя", () => {
    const rows = [row({ source_name: "Альфа", target_name: "Альфа" })];
    expect(historySegments(rows, "card-b", "2026-10-25")).toHaveLength(1);
    expect(historySegments(rows, "card-a", "2026-10-25")).toHaveLength(2);
  });

  it("одно и то же время: порядок задаёт id, а не порядок входа", () => {
    const x = row({ id: "a-first", transferred_at: "2026-10-07T09:00:00Z" });
    const y = row({
      id: "b-second", transferred_at: "2026-10-07T09:00:00Z",
      source_org: B, source_id: "card-b", source_name: "Фирма Б", target_org: C, target_id: "card-c", target_name: "Фирма В",
    });
    const forward = historySegments([x, y], "card-c", "2026-10-25");
    const reversed = historySegments([y, x], "card-c", "2026-10-25");
    expect(reversed).toEqual(forward);
    expect(forward.map((s) => s.companyName)).toEqual(["Фирма А", "Фирма Б"]);
  });

  it("смесь Z и +00:00 сортируется как моменты, а не как строки", () => {
    // Строкой «2026-10-07T09:00:00+00:00» < «2026-10-07T09:00:00Z» и порядок бы поплыл.
    const first = row({ id: "z", transferred_at: "2026-10-07T09:00:00.500000+00:00" });
    const second = back({ id: "a", transferred_at: "2026-10-07T09:00:01Z" });
    const s = historySegments([second, first], "card-a", "2026-10-25");
    expect(s.map((x) => x.companyName)).toEqual(["Фирма А", "Фирма Б"]);
  });

  it("дата — по Берлину, а не по UTC: в 23:30 UTC уже следующий день", () => {
    const s = historySegments([row({ transferred_at: "2026-10-06T23:30:00Z" })], "card-b", "2026-10-25");
    expect(s[0].to).toBe("2026-10-07");
  });

  it("удалённая фирма: orgId пуст, имя остаётся из снимка", () => {
    const s = historySegments([row({ source_org: null })], "card-b", "2026-10-25");
    expect(s[0]).toEqual({ companyName: "Фирма А", from: null, to: "2026-10-07", orgId: null, recordId: "card-a", ongoing: false });
  });

  it("пустой журнал — пустой список", () => {
    expect(historySegments([], "card-a", "2026-10-25")).toEqual([]);
  });
});

// Сторож расхождения с SQL. Коды отказов живут в трёх миграциях, а карта — здесь; новый
// `raise exception '<код>'` или блокер без записи в карте молча уйдёт в общее «не
// сохранилось». Тест читает сами миграции 236–238 и 243 (передача вещи по местам) и
// требует: каждый код либо в карте, либо в явном списке «разбирает explainDbError».
describe("карта кодов не расходится с миграциями 236–238, 243", () => {
  // Отдаём общему разбору намеренно: внутренние стражи и коды уже существующих функций
  // инвентаря (inventory_dispose/restore), у которых есть свои ключи в RAISED.
  const DELEGATED = [
    "company_transfers_append_only", "org_change_forbidden",
    "inspection_immutable", "inspection_void_cannot_be_undone", "inspection_void_fields_need_void",
    "item_disposed", "reason_missing", "quantity_invalid", "quantity_negative", "occurred_on_future",
    "dispose_before_count", "place_other_location",
  ];

  const dir = "supabase/migrations";
  const sql = readdirSync(dir)
    .filter((f) => /_(23[678]|243)_.*\.sql$/.test(f))
    .map((f) => readFileSync(`${dir}/${f}`, "utf8").replace(/--[^\n]*/g, ""))
    .join("\n");

  const raised = new Set<string>();
  for (const m of sql.matchAll(/raise exception\s+'([a-z_]+)'/g)) raised.add(m[1]);
  // raise exception '%', 'код:' || значение
  for (const m of sql.matchAll(/raise exception\s+'%',\s*'([a-z_]+):'/g)) raised.add(m[1]);
  // v_blockers := v_blockers || 'код'::text   и   || ('код:' || значение)
  for (const m of sql.matchAll(/v_blockers\s*\|\|\s*\(?'([a-z_]+)(?::)?'/g)) raised.add(m[1]);

  it("сторож что-то нашёл (иначе регулярка сломана и тест вечно зелёный)", () => {
    expect(raised.size).toBeGreaterThan(25);
    expect(raised.has("plate_taken") && raised.has("link_exists") && raised.has("item_missing")).toBe(true);
  });

  it("каждый код SQL либо в карте, либо назван делегированным", () => {
    const missing = [...raised].filter((c) => !KNOWN_TRANSFER_CODES.includes(c) && !DELEGATED.includes(c));
    expect(missing, `коды без карты — добавь в logic.ts или в DELEGATED с причиной:\n${missing.join("\n")}`).toEqual([]);
  });

  it("делегированное не дублирует карту и ещё существует в SQL", () => {
    expect(DELEGATED.filter((c) => KNOWN_TRANSFER_CODES.includes(c))).toEqual([]);
    expect(DELEGATED.filter((c) => !raised.has(c))).toEqual([]);
  });

  it("всё, что в карте, действительно приходит из SQL или добавлено приложением", () => {
    // tracker_* считает приложение (превью их не отдаёт); остальное обязано быть в SQL.
    const APP_SIDE = ["tracker_lock_schedule", "tracker_live_link", "tracker_check_failed"];
    const dead = KNOWN_TRANSFER_CODES.filter((c) => !raised.has(c) && !APP_SIDE.includes(c));
    expect(dead, `в карте есть код, которого нет ни в одной миграции:\n${dead.join("\n")}`).toEqual([]);
  });
});

describe("membershipOpens", () => {
  const m = (module_access: Record<string, string> | null, is_owner = false): OwnMembership => ({
    organization_id: A, is_owner, module_access,
  });
  it("машина: «Автопарк» или «Мастерская» на просмотр открывают, «Топливо» — нет", () => {
    expect(membershipOpens("vehicle", m({ fleet: "view" }))).toBe(true);
    expect(membershipOpens("vehicle", m({ maintenance: "edit" }))).toBe(true);
    expect(membershipOpens("vehicle", m({ fuel: "edit" }))).toBe(false);
    expect(membershipOpens("vehicle", m({ fleet: "none" }))).toBe(false);
  });
  it("вещь: только «Инвентарь»", () => {
    expect(membershipOpens("inventory_item", m({ inventory: "view" }))).toBe(true);
    expect(membershipOpens("inventory_item", m({ fleet: "edit" }))).toBe(false);
  });
  it("владелец и admin=edit — всегда", () => {
    expect(membershipOpens("inventory_item", m(null, true))).toBe(true);
    expect(membershipOpens("vehicle", m({ admin: "edit" }))).toBe(true);
  });
});

describe("withOpenRights", () => {
  const seg = (orgId: string | null, recordId: string, companyName = "Фирма") => ({
    companyName, from: null, to: "2026-10-07", orgId, recordId, ongoing: false,
  });
  const own = (organization_id: string, module_access: Record<string, string> = { fleet: "view" }): OwnMembership => ({
    organization_id, is_owner: false, module_access,
  });

  it("кнопка — только при собственном членстве с правом в организации отрезка", () => {
    const out = withOpenRights([seg(A, "card-a"), seg(C, "card-c")], "card-b", "vehicle", [own(A)]);
    expect(out.map((s) => s.canOpen)).toEqual([true, false]);
  });

  it("членство без права на вид — текст без кнопки", () => {
    const out = withOpenRights([seg(A, "card-a")], "card-b", "vehicle", [own(A, { fuel: "edit" })]);
    expect(out[0].canOpen).toBe(false);
  });

  it("отрезок, ведущий на открытую запись (оживлённая карточка А), — без кнопки", () => {
    const out = withOpenRights([seg(A, "card-a")], "card-a", "vehicle", [own(A)]);
    expect(out[0].canOpen).toBe(false);
  });

  it("удалённая фирма (orgId пуст) — без кнопки", () => {
    expect(withOpenRights([seg(null, "card-a")], "card-b", "vehicle", [own(A)])[0].canOpen).toBe(false);
  });
});

describe("otherCompanyAt: где была машина в момент нарушения", () => {
  // А→Б 07.10 в 12:00 по Берлину (10:00 UTC); Б→А (возврат) 20.10.
  const AR = "aaaaaaaa-0000-4000-8000-0000000000a1"; // карточка в А
  const BR = "bbbbbbbb-0000-4000-8000-0000000000b1"; // карточка в Б
  const CR = "cccccccc-0000-4000-8000-0000000000c1";
  const row = (id: string, s: string | null, t: string | null, sn: string, tn: string, at: string) =>
    ({ id, source_id: s, target_id: t, source_name: sn, target_name: tn, transferred_at: at });
  const ab = row("1", AR, BR, "Firma A", "Firma B", "2026-10-07T10:00:00Z");
  const TZ = "Europe/Berlin";

  it("нет журнала — null (обычная подсказка)", () => {
    expect(otherCompanyAt([], AR, "2026-10-01T10:00:00Z", TZ)).toBeNull();
  });

  it("у получателя Б: до передачи — машина была в А, дата передачи", () => {
    expect(otherCompanyAt([ab], BR, "2026-10-01T08:00:00Z", TZ)).toEqual({
      kind: "other_company",
      companyName: "Firma A",
      since: "2026-10-07",
      phase: "before",
    });
  });

  it("у получателя Б: после передачи — прежняя логика", () => {
    expect(otherCompanyAt([ab], BR, "2026-10-08T08:00:00Z", TZ)).toBeNull();
  });

  it("у отправителя А: до передачи — прежняя логика", () => {
    expect(otherCompanyAt([ab], AR, "2026-10-06T08:00:00Z", TZ)).toBeNull();
  });

  it("у отправителя А: после передачи — машина в Б с даты", () => {
    expect(otherCompanyAt([ab], AR, "2026-10-09T08:00:00Z", TZ)).toEqual({
      kind: "other_company",
      companyName: "Firma B",
      since: "2026-10-07",
      phase: "after",
    });
  });

  it("граница — момент, а не дата: в день передачи утром ещё у отправителя, вечером уже у получателя", () => {
    expect(otherCompanyAt([ab], AR, "2026-10-07T09:59:00Z", TZ)).toBeNull();
    expect(otherCompanyAt([ab], AR, "2026-10-07T10:01:00Z", TZ)?.phase).toBe("after");
    expect(otherCompanyAt([ab], BR, "2026-10-07T09:59:00Z", TZ)?.phase).toBe("before");
    expect(otherCompanyAt([ab], BR, "2026-10-07T10:01:00Z", TZ)).toBeNull();
  });

  it("ровно в момент передачи — уже у получателя", () => {
    expect(otherCompanyAt([ab], AR, "2026-10-07T10:00:00Z", TZ)?.phase).toBe("after");
    expect(otherCompanyAt([ab], BR, "2026-10-07T10:00:00Z", TZ)).toBeNull();
  });

  it("«since» — день передачи по поясу фирмы, не по UTC", () => {
    const late = row("1", AR, BR, "Firma A", "Firma B", "2026-10-07T22:30:00Z"); // 08.10 00:30 Берлин
    expect(otherCompanyAt([late], AR, "2026-10-09T08:00:00Z", TZ)?.since).toBe("2026-10-08");
  });

  it("возврат А→Б→А: пока машина в Б — у А «в Б», после возврата — null", () => {
    const ba = row("2", BR, AR, "Firma B", "Firma A", "2026-10-20T10:00:00Z");
    expect(otherCompanyAt([ab, ba], AR, "2026-10-10T08:00:00Z", TZ)?.companyName).toBe("Firma B");
    expect(otherCompanyAt([ab, ba], AR, "2026-10-21T08:00:00Z", TZ)).toBeNull();
    // у Б после возврата: машина в А с даты возврата
    expect(otherCompanyAt([ab, ba], BR, "2026-10-21T08:00:00Z", TZ)).toEqual({
      kind: "other_company",
      companyName: "Firma A",
      since: "2026-10-20",
      phase: "after",
    });
  });

  it("цепочка А→Б→В: у А машина «в В», а не «в Б»; строки приходят в любом порядке", () => {
    const bc = row("2", BR, CR, "Firma B", "Firma C", "2026-10-15T10:00:00Z");
    expect(otherCompanyAt([bc, ab], AR, "2026-10-16T08:00:00Z", TZ)).toMatchObject({ companyName: "Firma C", since: "2026-10-15" });
    expect(otherCompanyAt([bc, ab], AR, "2026-10-10T08:00:00Z", TZ)).toMatchObject({ companyName: "Firma B" });
  });

  it("битый момент — null, а не исключение", () => {
    expect(otherCompanyAt([ab], AR, "не дата", TZ)).toBeNull();
  });
});
