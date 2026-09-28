// Сторож прав на экранах инструктажа (QA-11, QA-12): зовущие элементы записи —
// только с правом записи раздела. Интерфейс не обещает того, чего база не даст.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const card = readFileSync("src/components/briefings/card-actions.tsx", "utf8");
const round = readFileSync("src/app/(app)/compliance-management/briefings/[id]/round/page.tsx", "utf8");

describe("инструктажи: права на зовущих элементах", () => {
  it("QA-11: `?close=1` открывает окно закрытия только с правом", () => {
    expect(card).toMatch(/useState\(openClose && canEdit && status === "draft"\)/);
    expect(card).toMatch(/\{closing && canEdit && isDraft && \(/);
  });

  it("QA-12: «Следующая тема» приёма — по canEditModule(compliance), не по editable", () => {
    const start = round.indexOf("const hireOpen");
    expect(start).toBeGreaterThan(0);
    const decl = round.slice(start, round.indexOf(":", round.indexOf("?", start)));
    expect(decl).toContain('canEditModule(session, "compliance")');
    expect(decl).not.toMatch(/\beditable\b/);
  });
});
