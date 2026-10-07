// «Назад» на ПК в линию с «⋯» на странице без колонки (карточка вещи, 07.10): свой маркер
// `.page-lead`, а не `.split-lead` — тем помечен заголовок FocusScreen, и правило по нему
// перестроило бы «Назад» на ~16 экранах-формах (/inventory/new, /cards/handover, …).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

describe("globals.css — «Назад» в линию с первой строкой страницы без колонки", () => {
  const css = read("src/app/globals.css");

  it("поплавок — с lg, только у соседней непустой `.page-lead` первой строкой страницы", () => {
    const block = css.match(
      /@media \(min-width: 1024px\) \{\s*\.desk-back:has\(\+ \.page-in > \* > \.page-lead:first-child:not\(:empty\)\) \{[^}]*\}/,
    );
    expect(block, "правило поплавка «Назад» для `.page-lead` пропало из globals.css").not.toBeNull();
    expect(block![0]).toMatch(/float: left/);
  });

  // `.page-in` после анимации проявления (fill `both`) — свой слой поверх поплавка: кнопку
  // видно, а клик уходит в обёртку страницы, «Назад» не нажимался (07.10). Так же панель колонки.
  it("поплавок «Назад» — свой слой над страницей, иначе клик до кнопки не доходит", () => {
    const pageLead = css.match(/\.desk-back:has\(\+ \.page-in > \* > \.page-lead:first-child:not\(:empty\)\) \{[^}]*\}/);
    const splitLead = css.match(/\.split-pane:has\(\.split-lead:not\(:empty\)\) > \.split-back \{[^}]*\}/);
    for (const block of [pageLead, splitLead]) {
      expect(block).not.toBeNull();
      expect(block![0]).toMatch(/position: relative/);
      expect(block![0]).toMatch(/z-index: 1/);
    }
  });

  it("правила для `.desk-back` по `.split-lead` вне панели колонки нет — FocusScreen не задет", () => {
    expect(css).not.toMatch(/\.desk-back:has\([^)]*\.split-lead/);
    expect(read("src/components/ui/focus-screen.tsx")).not.toMatch(/page-lead/);
  });

  it("карточка вещи помечает первую строку `.page-lead`", () => {
    expect(read("src/app/(app)/inventory/[id]/page.tsx")).toMatch(/className="page-lead [^"]*empty:hidden"/);
  });
});
