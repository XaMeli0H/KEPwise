// Сторожа экранов «Операций» по ночному QA 27.09. Текст и ссылки — не логика, но
// именно они отправляли человека не туда: сборка и типы этого не видят.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("Tourenplanung без туров ведёт туда, где туры заводят (OPS M6)", () => {
  const page = src("src/app/(app)/tourenplanung/page.tsx");
  it("ссылка на «Операции → Туры», а не в «Сотрудники»", () => {
    expect(page).toContain('href="/daily/tours"');
    expect(page).not.toMatch(/t\(locale, "tpNoTours"\)/);
    expect(page).not.toMatch(/t\(locale, "tpAskHr"\)/);
  });
});

describe("день ‹/› на доске — Link replace, а не <a> (решение 21.09, OPS L16)", () => {
  it("нет голых <a href={hrefDay(...)}>", () => {
    expect(src("src/components/tourenplanung/board-view.tsx")).not.toMatch(/<a href=\{hrefDay/);
  });
});

describe("счётчики локаций — головой, а не строками (OPS L20)", () => {
  it("count exact head, без выборки всех машин и людей", () => {
    const page = src("src/app/(app)/settings/depots/page.tsx");
    expect(page).toContain('count: "exact", head: true');
    expect(page).not.toMatch(/select\("organization_id"\)/);
  });
});

describe("тур из ассистента и «Туры» (OPS H1/M7/L14)", () => {
  const actions = src("src/lib/actions/scheduling.ts");
  it("привязки тура к машине нет — водитель якорь", () => {
    expect(actions).not.toContain("assignVehicleTour");
  });
  it("createTour не кидает голый Error и пишет журнал", () => {
    const body = actions.slice(actions.indexOf("export async function createTour("), actions.indexOf("/** Строка таблицы норм"));
    expect(body).not.toMatch(/throw new Error\(/);
    expect(body).toContain("errTourInArchive");
    expect(body).toContain("recordAuditEvent");
  });
  it("архив тура — через подтверждение", () => {
    const ui = src("src/components/tours/tour-manager.tsx");
    expect(ui).toContain("useConfirm");
    expect(ui).toContain("onArchive={() => void archiveTour(tr)}");
  });
});
