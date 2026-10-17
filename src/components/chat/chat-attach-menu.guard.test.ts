import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Скрепка чата (17.10): меню «Фото / Камера / Файл» выпадает за край панели ввода.
// У стеклянной `.bg-card` стоит `content-visibility: auto` (globals.css), а с ним —
// paint containment: всё за краем карточки обрезается, и меню открывалось
// невидимым. Панель ввода обязана снимать это правило классом `cv-visible`.
const screen = readFileSync("src/components/chat/chat-screen.tsx", "utf8");
const css = readFileSync("src/app/globals.css", "utf8");

describe("меню скрепки в чате видно", () => {
  it("панель ввода — cv-visible", () => {
    expect(screen).toMatch(/ref=\{composerRef\} className="cv-visible [^"]*bg-card/);
  });
  it("globals.css снимает content-visibility у .bg-card.cv-visible", () => {
    expect(css).toMatch(/\.bg-card\.cv-visible\s*\{\s*content-visibility:\s*visible;/);
  });
});
