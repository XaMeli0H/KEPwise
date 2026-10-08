// Право правки «Инвентаря» на экранах (финальная волна 08.10): инвентарь общий на
// фирму, поэтому «Все локации» правку не закрывают — ни в реестре, ни на наклейках,
// ни в карточке вещи. «Только чтение» подписки называется оплатой, а не правами.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { SessionContext } from "@/types/database";
import { inventoryEditView, inventoryImportEntry } from "./org";

const ORG = "11111111-1111-1111-1111-111111111111";

function member(opts: { all?: boolean; level?: "edit" | "view"; accessLevel?: "full" | "read_only" }): SessionContext {
  const module_access = { inventory: opts.level ?? "edit" };
  return {
    userId: "u1",
    organization: { id: ORG, parent_id: null, is_demo: false },
    company: { id: ORG },
    depots: [{ id: ORG, name: "", isHead: true }],
    membership: { id: "m1", is_owner: false, module_access },
    isPlatformAdmin: false,
    observerMode: false,
    supportMode: false,
    billing: opts.accessLevel ? { accessLevel: opts.accessLevel } : null,
    scope: opts.all
      ? { all: true, eligible: true, orgIds: [ORG], access: { [ORG]: { is_owner: false, module_access } } }
      : { all: false, eligible: true },
  } as unknown as SessionContext;
}

describe("inventoryEditView", () => {
  it("«Все локации» с правом правки — править можно, не «только чтение»", () => {
    expect(inventoryEditView(member({ all: true }))).toEqual({ canEdit: true, readOnly: false });
  });

  it("подписка только для чтения — причина оплата (readOnly), а не права", () => {
    expect(inventoryEditView(member({ all: true, accessLevel: "read_only" }))).toEqual({ canEdit: false, readOnly: true });
    expect(inventoryEditView(member({ accessLevel: "read_only" }))).toEqual({ canEdit: false, readOnly: true });
  });

  it("право только смотреть — ни правки, ни плашки оплаты", () => {
    expect(inventoryEditView(member({ level: "view", accessLevel: "read_only" }))).toEqual({ canEdit: false, readOnly: false });
  });
});

describe("inventoryImportEntry — «Загрузить из Excel» в «Все локации»", () => {
  // Импорт привязан к активной локации (importAll отказывает в общем виде), поэтому
  // в «Все локации» вместо действия — подсказка и путь к выбору локации.
  it("одна локация — прямо в импорт, обычное описание", () => {
    expect(inventoryImportEntry(member({}))).toEqual({ href: "/import", hintKey: null });
  });

  it("«Все локации» — к выбору локации с возвратом в импорт и подсказка", () => {
    expect(inventoryImportEntry(member({ all: true }))).toEqual({
      href: "/locations/pick?next=%2Fimport",
      hintKey: "invImportFromLocation",
    });
  });
});

describe("экраны «Инвентаря» не спрашивают право правки с учётом «Все локации»", () => {
  // canEditModule / hasModuleEditRight отвечают «нет» в «Все локации» — на общем на
  // фирму инвентаре это ложное «нет прав». Экраны берут inventoryEditView/canEditInventory.
  const root = join(process.cwd(), "src/app/(app)/inventory");
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.tsx?$/.test(name) && !/\.test\./.test(name)) files.push(p);
    }
  };
  walk(root);

  it.each(files.map((f) => [f.slice(root.length + 1), f]))("%s", (_rel, file) => {
    const src = readFileSync(file, "utf8");
    expect(src).not.toMatch(/\bcanEditModule\(\s*session\s*,\s*"inventory"/);
    expect(src).not.toMatch(/\bhasModuleEditRight\(\s*session\s*,\s*"inventory"/);
  });
});
