import { describe, it, expect, vi } from "vitest";
vi.mock("server-only", () => ({}));
import type { SessionContext } from "@/types/database";
import { hiddenAttention, rightsOf } from "./attention-server";

// Сессия нужна только полями прав — остальное хелперы не читают.
const session = (o: {
  platform?: boolean;
  owner?: boolean;
  access?: Record<string, string>;
}) =>
  ({
    isPlatformAdmin: Boolean(o.platform),
    membership: o.platform ? null : { is_owner: Boolean(o.owner), module_access: o.access ?? {} },
  }) as unknown as SessionContext;

describe("rightsOf", () => {
  it("провайдер: больничных нет никогда, остальное — по байпасу модулей", () => {
    const r = rightsOf(session({ platform: true }));
    expect(r.health).toBe(false);
    expect(r).toMatchObject({ compliance: true, fleet: true, inspection: true, insurance: true });
  });

  it("только автопарк: ни больничных, ни инструктажей, ни полисов", () => {
    const r = rightsOf(session({ access: { fleet: "view" } }));
    expect(r).toEqual({ health: false, compliance: false, vacationCarry: false, fleet: true, inspection: false, insurance: false });
  });

  it("автопарк + осмотры: право осмотров включает группу повреждений", () => {
    expect(rightsOf(session({ access: { fleet: "view", inspection: "view" } })).inspection).toBe(true);
  });

  it("только кадры: больничные есть, автопарка нет", () => {
    const r = rightsOf(session({ access: { hr: "view" } }));
    expect(r.health).toBe(true);
    expect(r.fleet).toBe(false);
    expect(r.compliance).toBe(false);
    expect(r.insurance).toBe(false);
  });

  it("владелец: всё, включая больничные и перенос отпуска", () => {
    expect(rightsOf(session({ owner: true }))).toEqual({
      health: true, compliance: true, vacationCarry: true, fleet: true, inspection: true, insurance: true,
    });
  });

  it("админ-область (admin: edit) = владелец", () => {
    expect(rightsOf(session({ access: { admin: "edit" } })).insurance).toBe(true);
  });
});

describe("hiddenAttention", () => {
  it("провайдер: в «Сотрудниках» скрыта группа сканов больничных, в «Автопарке» — ничего", () => {
    const s = { ...session({ platform: true }), profile: { locale: "ru" } } as unknown as SessionContext;
    expect(hiddenAttention(s, "employees")).toEqual(["сканы больничных"]);
    expect(hiddenAttention(s, "fleet")).toEqual([]);
  });

  it("только автопарк: повреждения и полисы", () => {
    const s = { ...session({ access: { fleet: "view" } }), profile: { locale: "ru" } } as unknown as SessionContext;
    expect(hiddenAttention(s, "fleet")).toEqual(["повреждения", "полисы"]);
  });
});
