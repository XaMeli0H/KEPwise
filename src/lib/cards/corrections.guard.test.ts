import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * Перенос карты и отмена передачи (198, решения владельца 28.09). Сторож читает исходники:
 * правила здесь держатся не типами, а тем, что КАЖДЫЙ читатель журнала передач, решающий
 * «у кого карта» или «с какой даты можно писать», пропускает отменённые строки. Забытый
 * фильтр ничего не ломает на экране — он тихо приписывает заправки не тому водителю.
 */
const migration = readFileSync("supabase/migrations/20260928030000_198_fuel_card_move_and_void.sql", "utf8");
const actions = readFileSync("src/lib/actions/cards.ts", "utf8");

function fnBody(src: string, name: string): string {
  const from = src.indexOf(`export async function ${name}`);
  expect(from).toBeGreaterThan(0);
  const next = src.indexOf("\nexport ", from + 1);
  return next > 0 ? src.slice(from, next) : src.slice(from);
}

describe("журнал передач: отменённая строка держателя не определяет", () => {
  it.each([
    ["src/lib/cards/journal-date.ts", '.from("fuel_card_handovers")'],
    ["src/app/(app)/cards/handover/page.tsx", '.from("fuel_card_handovers")'],
  ])("%s фильтрует voided_at", (file, anchor) => {
    const src = readFileSync(file, "utf8");
    const at = src.indexOf(anchor);
    expect(at).toBeGreaterThan(0);
    expect(src.slice(at, at + 400)).toContain('.is("voided_at", null)');
  });

  // С 201 контекст резолвера читает функция компании `fuel_resolve_context`, фильтр — в ней.
  it("контекст резолвера (201) берёт передачи без отменённых", () => {
    const sql = readFileSync("supabase/migrations/20260928060000_201_fuel_company_wide_cards.sql", "utf8");
    const at = sql.indexOf("from public.fuel_card_handovers h");
    expect(at).toBeGreaterThan(0);
    expect(sql.slice(at, at + 200)).toContain("h.voided_at is null");
  });

  it("мастер передачи берёт последнюю дату без отменённых", () => {
    const at = actions.indexOf("async function lastHandoverOn");
    expect(actions.slice(at, at + 900)).toContain('.is("voided_at", null)');
  });

  it("база: порядок дат и замена карты тоже без отменённых", () => {
    const order = migration.slice(migration.indexOf("function public.fuel_card_handover_date_order"));
    expect(order.slice(0, 700)).toContain("h.voided_at is null");
    const replace = migration.slice(migration.indexOf("function public.replace_fuel_card"));
    expect(replace).toContain("h.voided_at is null");
  });
});

describe("отмена передачи: только функцией базы, только последняя, с причиной", () => {
  const fn = migration.slice(migration.indexOf("function public.void_fuel_card_handover"));
  it("definer с правом записи «Топливо» и отказом не последней записи", () => {
    expect(fn).toContain("security definer");
    expect(fn).toContain("edit_org_ids('fuel')");
    expect(fn).toContain("not_latest");
    expect(fn).toContain("void_reason_required");
    // Держатель пересчитывается, а вернуть карту уволенному или «не в работе» нельзя.
    expect(fn).toContain("holder_unavailable");
    expect(fn).toContain("card_not_active");
  });

  it("вставка не несёт отмену; правка строки журнала — только отмена один раз и смена локации", () => {
    const policy = migration.slice(migration.indexOf('create policy "fuel can insert card handovers"'));
    expect(policy.slice(0, 600)).toContain("voided_at is null and voided_by is null and void_reason is null");
    const trgFrom = migration.indexOf("function public.fuel_card_handovers_append_only");
    const trg = migration.slice(trgFrom, migration.indexOf("$$;", trgFrom));
    expect(trg).toContain("fuel_card_handover_immutable");
    expect(trg).not.toContain("new.organization_id, "); // смена организации (перенос) разрешена
    expect(migration).toMatch(/create trigger fuel_card_handovers_append_only\s+before update on public\.fuel_card_handovers/);
  });

  it("замену, половина которой уехала в другую локацию, не отменяем", () => {
    expect(fn).toContain("operation_split");
  });

  it("прямого UPDATE журнала у клиента нет (161) — миграция его не возвращает", () => {
    expect(migration).not.toMatch(/grant\s+update[^;]*fuel_card_handovers/i);
    expect(migration).not.toMatch(/create policy[^;]*on public\.fuel_card_handovers for update/i);
  });

  it("действие — под гардом записи «Топливо» и через функцию базы", () => {
    const body = fnBody(actions, "voidCardHandover");
    // Вся фирма (05.11): запись ищется среди локаций вида, право — в локации карты.
    expect(body).toContain("handoverOrgOf(");
    expect(body).toContain("canEditCardsIn(session, orgId)");
    expect(body).toContain('rpc("void_fuel_card_handover"');
    expect(body).toContain("recordAuditEvent");
    expect(body).toContain("recomputeAfterHandover");
  });
});

describe("перенос карты: история едет с картой, счета остаются", () => {
  const fn = migration.slice(migration.indexOf("function public.move_fuel_card_to_location"));
  it("проверки: одна компания, право в обеих локациях, карта не на руках", () => {
    expect(fn).toContain("other_company");
    expect(fn).toContain("p_target in (select public.edit_org_ids('fuel'))");
    expect(fn).toContain("v_card.organization_id in (select public.edit_org_ids('fuel'))");
    expect(fn).toContain("card_held");
  });

  it("с картой едут передачи, PIN, просмотры PIN и прежние переносы; заправки и счета — нет", () => {
    for (const table of ["fuel_card_handovers", "fuel_card_pins", "fuel_card_pin_access", "fuel_card_moves"]) {
      expect(fn).toContain(`update public.${table} set organization_id = p_target`);
    }
    for (const table of ["fuel_transactions", "fuel_invoices", "fuel_statements", "fuel_audit_findings"]) {
      expect(fn).not.toContain(`update public.${table}`);
    }
  });

  it("журнал переносов пишет только функция; таблица под стражем 194", () => {
    expect(migration).toMatch(/revoke insert, update, delete, truncate on public\.fuel_card_moves from authenticated, anon/);
    expect(migration).toMatch(/create trigger zzz_org_change_guard before update on public\.fuel_card_moves/);
  });

  it("действие — под гардом записи «Топливо», след в журнале обеих локаций", () => {
    // Вся фирма (05.11): гард по локации карты, сам перенос — общий `moveCard` (его зовёт и
    // выдача водителю другого депо).
    expect(fnBody(actions, "moveCardToLocation")).toContain("requireCard(cardId)");
    const body = fnBody(actions, "moveCard");
    expect(body).toContain('rpc("move_fuel_card_to_location"');
    expect(body).toContain("[orgId, targetId]");
    expect(body).toContain('action: "moved_location"');
  });
});

describe("QA 28.09 (A2): перенос и отмена — границы, которые держит база", () => {
  it("T2: передача в новой локации не раньше дня переноса — в триггере и в замене", () => {
    const moveDay = migration.slice(migration.indexOf("function public.fuel_card_move_day"));
    expect(moveDay.slice(0, 700)).toContain("m.to_org_id = p_org");
    const order = migration.slice(migration.indexOf("function public.fuel_card_handover_date_order"));
    expect(order.slice(0, 900)).toContain("public.fuel_card_move_day(new.organization_id, new.card_id)");
    expect(order.slice(0, 900)).toContain("handover_before_move");
    const replace = migration.slice(migration.indexOf("function public.replace_fuel_card"), migration.indexOf("revoke all on function public.replace_fuel_card"));
    expect(replace).toContain("public.fuel_card_move_day(p_org, p_old_card)");
    expect(replace).toContain("public.fuel_card_move_day(p_org, p_new_card)");
  });

  it("T2: мастер передачи берёт день переноса в нижнюю границу даты", () => {
    const page = readFileSync("src/app/(app)/cards/handover/page.tsx", "utf8");
    expect(page).toContain('.from("fuel_card_moves")');
    expect(page).toContain("handoverDateFloor(");
  });

  it("R4: запись до переноса база не отменяет; экран знает причину заранее", () => {
    const fn = migration.slice(migration.indexOf("function public.void_fuel_card_handover"));
    expect(fn).toContain("moved_after");
    const query = readFileSync("src/lib/cards/query.ts", "utf8");
    expect(query).toContain("voidBlocker(");
    const page = readFileSync("src/app/(app)/cards/registry/[id]/page.tsx", "utf8");
    expect(page).toContain("!voidable?.blocked");
    expect(page).toContain("VOID_BLOCK_KEY[voidable.blocked]");
  });

  it("U3: форма отмены заранее говорит, что отмена окончательна", () => {
    const form = readFileSync("src/components/cards/card-void-form.tsx", "utf8");
    expect(form).toContain('t("fcVoidFinal")');
  });

  it("U4: метка не снимается молча — подтверждение, плашка реестра, строка истории; возврат — в базе", () => {
    const form = readFileSync("src/components/cards/card-move-form.tsx", "utf8");
    expect(form).toContain("fcMoveLabelWillDrop");
    expect(form).toContain("labelDropped");
    const registry = readFileSync("src/app/(app)/cards/registry/page.tsx", "utf8");
    expect(registry).toContain("fcMoveLabelDropped");
    const list = readFileSync("src/components/cards/card-history-list.tsx", "utf8");
    expect(list).toContain("fcMoveLabelDropped");
    const fn = migration.slice(migration.indexOf("function public.move_fuel_card_to_location"));
    expect(fn).toContain("p_restore_label boolean default false");
    expect(fn).toContain("v_last_move.from_org_id = p_target");
    expect(migration).toContain("drop function if exists public.move_fuel_card_to_location(uuid, uuid);");
    expect(fnBody(actions, "moveCardToLocation")).toContain("p_restore_label");
  });
});
