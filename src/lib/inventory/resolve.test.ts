import { describe, expect, it } from "vitest";
import { resolveDecision, type ResolveResult } from "./resolve";

const ITEM = "8d1c9a52-7a5d-4f0e-9a39-2f4a1b0c6e11";
/** Головная организация фирмы сессии — инвентарь общий на фирму (240). */
const HEAD = "org-head";
const OTHER = "org-other-company";

describe("resolveDecision", () => {
  it("нет ответа базы — вещи нет или она чужой фирмы: not_found", () => {
    expect(resolveDecision(null, HEAD, ITEM)).toEqual({ kind: "not_found" });
  });

  it("человек в фирме, но без права — no_right, без данных вещи", () => {
    expect(resolveDecision({ no_right: true }, HEAD, ITEM)).toEqual({ kind: "no_right" });
  });

  it("вещь своей фирмы, место видно — открыть карточку (из любой локации)", () => {
    const r: ResolveResult = { organization_id: HEAD, location_label: null, can_open: true };
    expect(resolveDecision(r, HEAD, ITEM)).toEqual({ kind: "open", href: `/inventory/${ITEM}` });
  });

  it("hidden item gives location label, no switch", () => {
    const r: ResolveResult = { organization_id: HEAD, location_label: "Berlin", can_open: false };
    const d = resolveDecision(r, HEAD, ITEM);
    expect(d).toEqual({ kind: "hidden", label: "Berlin" });
    expect(d.kind).not.toBe("switch");
  });

  it("невидимая вещь без подписи — hidden с пустой подписью", () => {
    const r: ResolveResult = { organization_id: HEAD, location_label: null, can_open: false };
    expect(resolveDecision(r, HEAD, ITEM)).toEqual({ kind: "hidden", label: null });
  });

  it("can_open не булево — ничего не открываем", () => {
    const r = { organization_id: HEAD, location_label: "Berlin", can_open: "yes" } as unknown as ResolveResult;
    expect(resolveDecision(r, HEAD, ITEM)).toEqual({ kind: "not_found" });
  });

  it("мусор вместо ответа не открывает ничего", () => {
    expect(resolveDecision({} as unknown as ResolveResult, HEAD, ITEM)).toEqual({ kind: "not_found" });
  });

  // Короткий код наклейки (235): `inventory_resolve_code` отдаёт тот же ответ плюс
  // `item_id`, и страница передаёт третьим аргументом этот uuid, а не код из пути.
  it("ответ по коду с item_id — карточка открывается по uuid из ответа", () => {
    const r: ResolveResult = { organization_id: HEAD, location_label: null, can_open: true, item_id: ITEM };
    expect(resolveDecision(r, HEAD, r.item_id!)).toEqual({ kind: "open", href: `/inventory/${ITEM}` });
  });

  it("вещь другой фирмы человека (видна) — foreign, а не переключение локации", () => {
    const r: ResolveResult = { organization_id: OTHER, location_label: null, can_open: true };
    expect(resolveDecision(r, HEAD, ITEM)).toEqual({ kind: "foreign", orgId: OTHER, companyName: "" });
  });

  // 238: вещь передана в связанную фирму. Живую запись человеку не открыть — база
  // называет только фирму, куда вещь уехала.
  it("переданная вещь без доступа к живой записи — вид transferred с названием фирмы", () => {
    const r: ResolveResult = { transferred: true, company_name: "Beta GmbH" };
    expect(resolveDecision(r, HEAD, ITEM)).toEqual({ kind: "transferred", companyName: "Beta GmbH" });
  });

  it("transferred без названия (фирму удалили) — всё равно transferred, имя пустое", () => {
    const r = { transferred: true } as unknown as ResolveResult;
    expect(resolveDecision(r, HEAD, ITEM)).toEqual({ kind: "transferred", companyName: "" });
  });

  it("переданная вещь с доступом к живой записи в другой фирме — foreign с названием", () => {
    const LIVE = "11111111-2222-4333-8444-555555555555";
    const r: ResolveResult = {
      organization_id: OTHER, location_label: "Beta", can_open: true, switch: true, item_id: LIVE, company_name: "Beta GmbH",
    };
    expect(resolveDecision(r, HEAD, r.item_id!)).toEqual({ kind: "foreign", orgId: OTHER, companyName: "Beta GmbH" });
    // Живая запись в своей фирме — сразу её карточка, а не старой вещи.
    expect(resolveDecision(r, OTHER, r.item_id!)).toEqual({ kind: "open", href: `/inventory/${LIVE}` });
  });
});
