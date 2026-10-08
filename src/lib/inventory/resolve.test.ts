import { describe, expect, it } from "vitest";
import { resolveDecision, type ResolveResult } from "./resolve";

const ITEM = "8d1c9a52-7a5d-4f0e-9a39-2f4a1b0c6e11";
const HERE = "org-here";
const OTHER = "org-other";

describe("resolveDecision", () => {
  it("нет ответа базы — вещи нет или она чужой фирмы: not_found", () => {
    expect(resolveDecision(null, HERE, ITEM)).toEqual({ kind: "not_found" });
  });

  it("человек в фирме, но без права — no_right, без данных вещи", () => {
    expect(resolveDecision({ no_right: true }, HERE, ITEM)).toEqual({ kind: "no_right" });
  });

  it("вещь той же локации — открыть карточку", () => {
    const r: ResolveResult = { organization_id: HERE, location_label: "Hamburg", can_open: true };
    expect(resolveDecision(r, HERE, ITEM)).toEqual({ kind: "open", href: `/inventory/${ITEM}` });
  });

  it("вещь другой локации с правом — предложить переключиться, с названием локации", () => {
    const r: ResolveResult = { organization_id: OTHER, location_label: "Bremen", can_open: true };
    expect(resolveDecision(r, HERE, ITEM)).toEqual({ kind: "switch", orgId: OTHER, label: "Bremen" });
  });

  it("другая локация, но can_open не true — не открываем и не переключаем", () => {
    const r = { organization_id: OTHER, location_label: "Bremen", can_open: false } as unknown as ResolveResult;
    expect(resolveDecision(r, HERE, ITEM)).toEqual({ kind: "no_right" });
  });

  it("мусор вместо ответа не открывает ничего", () => {
    expect(resolveDecision({} as unknown as ResolveResult, HERE, ITEM)).toEqual({ kind: "not_found" });
  });

  // Короткий код наклейки (235): `inventory_resolve_code` отдаёт тот же ответ плюс
  // `item_id`, и страница передаёт третьим аргументом этот uuid, а не код из пути.
  it("ответ по коду с item_id — карточка открывается по uuid из ответа", () => {
    const r: ResolveResult = { organization_id: HERE, location_label: "Hamburg", can_open: true, item_id: ITEM };
    expect(resolveDecision(r, HERE, r.item_id!)).toEqual({ kind: "open", href: `/inventory/${ITEM}` });
  });

  it("ответ по коду другой локации — переключение в локацию вещи", () => {
    const r: ResolveResult = { organization_id: OTHER, location_label: "Bremen", can_open: true, item_id: ITEM };
    expect(resolveDecision(r, HERE, r.item_id!)).toEqual({ kind: "switch", orgId: OTHER, label: "Bremen" });
  });

  // 238: вещь передана в связанную фирму. Живую запись человеку не открыть — база
  // называет только фирму, куда вещь уехала.
  it("переданная вещь без доступа к живой записи — вид transferred с названием фирмы", () => {
    const r: ResolveResult = { transferred: true, company_name: "Beta GmbH" };
    expect(resolveDecision(r, HERE, ITEM)).toEqual({ kind: "transferred", companyName: "Beta GmbH" });
  });

  it("transferred без названия (фирму удалили) — всё равно transferred, имя пустое", () => {
    const r = { transferred: true } as unknown as ResolveResult;
    expect(resolveDecision(r, HERE, ITEM)).toEqual({ kind: "transferred", companyName: "" });
  });

  it("переданная вещь с доступом к живой записи — переключение по ответу базы (switch)", () => {
    const LIVE = "11111111-2222-4333-8444-555555555555";
    const r: ResolveResult = {
      organization_id: OTHER, location_label: "Beta", can_open: true, switch: true, item_id: LIVE, company_name: "Beta GmbH",
    };
    expect(resolveDecision(r, HERE, r.item_id!)).toEqual({
      kind: "switch", orgId: OTHER, label: "Beta", companyName: "Beta GmbH",
    });
    // Живая запись в активной локации — сразу её карточка, а не старой вещи.
    expect(resolveDecision(r, OTHER, r.item_id!)).toEqual({ kind: "open", href: `/inventory/${LIVE}` });
  });
});
