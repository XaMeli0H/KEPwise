import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Меню «⋯» у закупки (29.10): карточка закупки — стеклянная `.bg-card`, а у неё стоит
// `content-visibility: auto` (globals.css) и с ним paint containment: всё за краем
// карточки обрезается. Меню `absolute` под кнопкой выпадало за нижний край и
// открывалось полоской без пунктов — и на телефоне, и на ПК; подложка `fixed inset-0`
// тоже сжималась до карточки. Меню обязано уходить порталом в body и стоять по
// прямоугольнику кнопки (образец — section-menu.tsx).
const src = readFileSync("src/components/workshop/purchase-menu.tsx", "utf8");

describe("меню закупки не обрезается карточкой", () => {
  it("список и подложка — порталом в body", () => {
    expect(src).toMatch(/createPortal\(/);
    expect(src).toMatch(/document\.body/);
  });
  it("меню стоит по прямоугольнику кнопки, а не absolute в карточке", () => {
    expect(src).toMatch(/getBoundingClientRect\(\)/);
    expect(src).not.toMatch(/className="absolute right-0/);
  });
});
