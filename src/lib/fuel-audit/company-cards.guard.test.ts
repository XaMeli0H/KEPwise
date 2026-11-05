import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { resolveTransaction, type ResolveContext, type ResolveInput } from "./resolve";
import { planImport } from "./import-plan";
import { parseCompanyContext } from "./query";

/**
 * Карта узнаётся по всей компании (201, решение владельца 28.09): выписку Hoyer получает
 * фирма, заправки лежат в локации загрузки, а карта могла переехать в депо (198).
 * До 201 перенос карты делал её заправки «карта не в учёте», а в депо у карты были пустые
 * «Заправки» и лимит «0 из 200».
 */
const MAIN = "org-main";
const SUED = "org-sued";

const ctx: ResolveContext = {
  tz: "Europe/Berlin",
  home: MAIN,
  // Карта уже в депо «Süd»: её строка приехала туда вместе с журналом передач.
  cards: [{ id: "c1", organization_id: SUED, provider: "Hoyer", card_number: "700812", status: "active", created_at: "2026-01-01T00:00:00Z" }],
  handovers: [{ card_id: "c1", action: "issued", employee_id: "emp-sued", occurred_on: "2026-08-01", created_at: "2026-08-01T08:00:00Z" }],
  assignments: [{ employee_id: "emp-sued", vehicle_id: "veh-sued", assigned_at: "2026-07-01T00:00:00Z", released_at: null, start_known: true }],
  prices: [],
};
const tx: ResolveInput = {
  provider: "hoyer", card_number_raw: "700812", occurred_at: "2026-08-20T15:16:00Z", occurred_local: "2026-08-20T17:16",
  product: "diesel", station_id: "s1", liters: 40, vehicle_override_id: null,
};

describe("201: перенесённая карта по-прежнему узнаётся", () => {
  it("пересчёт в локации загрузки привязывает заправку к карте депо, её держателю и машине", () => {
    expect(resolveTransaction(tx, ctx)).toMatchObject({
      card_id: "c1", employee_id: "emp-sued", vehicle_id: "veh-sued", resolution: "resolved",
    });
  });

  it("повторный импорт: план считает номер знакомым, а не «карта не в учёте»", () => {
    const plan = planImport(
      {
        provider: "hoyer", customerNo: "1", errors: [],
        rows: [{ row: 2, cardNumber: "700812", cardLabel: "", occurredLocal: "2026-08-20T17:16", liters: 40, product: "diesel", productRaw: "Diesel", pumpAmountGross: 70, stationRaw: "AZS 1" }],
      },
      new Set(),
      [{ provider: "Hoyer", card_number: "700812", status: "active", current_holder_id: "emp-sued" }],
      new Set(["AZS 1"]),
    );
    expect(plan.unknownCards).toEqual([]);
    expect(plan.cardsWithoutHolder).toEqual([]);
  });

  it("две живые карты с одним номером в разных локациях — побеждает карта локации пересчёта (`home`), порядок строк не важен", () => {
    const own = { id: "c-main", organization_id: MAIN, provider: "Hoyer", card_number: "700812", status: "active" as const, created_at: "2025-01-01T00:00:00Z" };
    const other = { ...ctx.cards[0], created_at: "2026-06-01T00:00:00Z" };
    for (const cards of [[own, other], [other, own]]) {
      expect(resolveTransaction(tx, { ...ctx, cards }).card_id).toBe("c-main");
    }
  });

  it("ответ функции не того вида — отказ, а не пустой контекст (пустой переписал бы привязки)", () => {
    expect(() => parseCompanyContext(null)).toThrow();
    expect(() => parseCompanyContext({ cards: [] })).toThrow();
    expect(parseCompanyContext({ cards: [], handovers: [], assignments: [] }).cards).toEqual([]);
  });
});

const query = readFileSync("src/lib/fuel-audit/query.ts", "utf8");
const statements = readFileSync("src/lib/actions/fuel-statements.ts", "utf8");
const recompute = readFileSync("src/lib/fuel-audit/recompute-server.ts", "utf8");
const cards = readFileSync("src/lib/cards/query.ts", "utf8");
const migDir = "supabase/migrations";
const m201 = readdirSync(migDir).find((f) => /_201_/.test(f));
const sql = m201 ? readFileSync(`${migDir}/${m201}`, "utf8") : "";
const fnBody = (name: string) => sql.slice(sql.indexOf(`function public.${name}`), sql.indexOf(`revoke all on function public.${name}`));

describe("201: импорт и «Пересчитать» берут карты всей компании", () => {
  it("контекст резолвера — функцией компании, а не таблицами одной локации", () => {
    const load = query.slice(query.indexOf("export async function loadResolveContext"));
    expect(load).toContain('rpc("fuel_resolve_context"');
    expect(load.slice(0, load.indexOf("export function parseCompanyContext"))).not.toContain('from("fuel_cards")');
    expect(load).toContain("home: orgId");
  });

  it("план импорта знает те же карты, что резолвер", () => {
    const plan = statements.slice(statements.indexOf("async function buildPlan"), statements.indexOf("export type PreviewPlan"));
    expect(plan).toContain("loadCompanyCards(fuelOrg)");
    expect(plan).not.toContain('from("fuel_cards")');
  });

  it("передача и закрепление в депо перепривязывают заправки фирмы — одним проходом по голове (230)", () => {
    // До 230 заправки лежали в локации загрузки, и область пересчитывалась ещё и в каждой
    // соседней локации (`recomputeSiblings`). С 230 все заправки фирмы в голове: область
    // ищется там, второй проход по депо искал бы заправки, которых там нет.
    expect(recompute).not.toContain("recomputeSiblings");
    const scoped = recompute.slice(recompute.indexOf("async function scopedRows"), recompute.indexOf("export async function recomputeQuietly"));
    expect(scoped).toContain("const head = await fuelHeadOf(orgId)");
    expect(scoped).toContain('.eq("organization_id", head)');
    const tx = recompute.slice(recompute.indexOf("export async function recomputeTransactions"), recompute.indexOf("export type RecomputeScope"));
    expect(tx).toContain("const head = await fuelHeadOf(orgId)");
    expect(tx).not.toMatch(/\.eq\("organization_id", orgId\)/);
  });
});

describe("201: карточка карты в депо видит заправки выписки фирмы — и только с правом", () => {
  it("миграция есть", () => {
    expect(m201).toBeTruthy();
  });

  it("контекст резолвера: только право записи «Топливо» (или админ) в локации загрузки либо сервисный ключ", () => {
    const fn = fnBody("fuel_resolve_context");
    expect(fn).toMatch(/security definer/);
    expect(fn).toContain("p_org in (select public.edit_org_ids('fuel'))");
    expect(fn).toContain("'service_role'");
    // Компания — от локации вызова, а не из аргумента.
    expect(fn).toContain("coalesce(o.parent_id, o.id)");
    expect(sql).toMatch(/revoke all on function public\.fuel_resolve_context\(uuid\) from public, anon;/);
  });

  it("заправки карт: право чтения «Топливо» в локации КАРТЫ, строки только её карт", () => {
    const fn = fnBody("fuel_card_refuels");
    expect(fn).toMatch(/security definer/);
    // Нет права в локации карты — отказ, а не чужие строки.
    expect(fn).toMatch(/p_org in \(select public\.member_org_ids\(\)\)\s+and \(p_org in \(select public\.admin_org_ids\(\)\) or p_org in \(select public\.module_org_ids\('fuel'\)\)\)/);
    expect(fn).toContain("raise exception 'forbidden'");
    // Только карты, которые СЕЙЧАС в p_org, и только локации той же компании.
    expect(fn).toContain("where c.organization_id = p_org");
    expect(fn).toContain("o.id = v_company or o.parent_id = v_company");
    expect(sql).toMatch(/revoke all on function public\.fuel_card_refuels\([^)]*\) from public, anon;/);
  });

  it("счётчик лимита и «Заправки» карточки идут через функцию компании, аннулированные вне суммы", () => {
    const getCard = cards.slice(cards.indexOf("export async function getCard("), cards.indexOf("/** Автор строки журнала"));
    expect(getCard).not.toContain('from("fuel_transactions")');
    expect(getCard).toMatch(/companyCardRefuels\(supabase, orgId, \{ cardId, from: month\.from, to: month\.toExclusive, liveOnly: true \}\)/);
    const getCards = cards.slice(cards.indexOf("export async function getCards("), cards.indexOf("export async function getCard("));
    // Счётчик лимита реестра — тоже через функцию компании. Прямое чтение `fuel_transactions`
    // в реестре одно: заправки МАШИН для расхода за месяц (спек 2026-10-11, § 5) — по голове
    // компании и без аннулированных.
    // Вся фирма (05.11): реестр «Hauptstandort» — по каждой локации вида той же функцией компании.
    expect(getCards).toMatch(/cardRefuelsOf\(supabase, orgIds, \{ from: bounds\.from, to: bounds\.toExclusive, liveOnly: true \}\)/);
    expect(cards).toMatch(/orgIds\.map\(\(id\) => companyCardRefuels\(supabase, id, opts\)\)/);
    expect(getCards.split('from("fuel_transactions")')).toHaveLength(2);
    const direct = getCards.slice(getCards.indexOf('from("fuel_transactions")'), getCards.indexOf(".range(from, to)", getCards.indexOf('from("fuel_transactions")')));
    expect(direct).toContain('.eq("organization_id", head)');
    expect(direct).toContain('.is("voided_at", null)');
    expect(direct).toContain('.not("vehicle_id", "is", null)');
  });
});
