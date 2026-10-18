// Прежний адрес списка заказчика (`/marktzugang/lists/GLS`, закладки и письма до
// 270) ведёт на «Unterlagen Auftraggeber», а не в 404 (спек Р.8).
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
  notFound: () => {
    throw Object.assign(new Error("NEXT_NOT_FOUND"), { to: "404" });
  },
}));
vi.mock("@/lib/marktzugang/page-context", () => ({
  maPageContext: async () => ({
    session: {},
    locale: "de",
    state: { rights: { canRead: true }, trackers: [], findings: [] },
    canEdit: false,
    isCompanyAdmin: false,
    gapLinks: {},
    editElsewhere: null,
  }),
}));

const { default: MaListPage } = await import("./page");

async function landing(code: string): Promise<string | null> {
  try {
    await MaListPage({ params: Promise.resolve({ code }) });
    return null;
  } catch (e) {
    return (e as { to?: string }).to ?? null;
  }
}

describe("/marktzugang/lists/[code]", () => {
  it("старый код GLS — редирект на AUFTRAGGEBER", async () => {
    expect(await landing("GLS")).toBe("/marktzugang/lists/AUFTRAGGEBER");
  });
  it("незнакомый код — 404, как раньше", async () => {
    expect(await landing("NOPE")).toBe("404");
  });
});
