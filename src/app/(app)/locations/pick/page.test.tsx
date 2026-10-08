// «Выбери локацию» без метки (/qa 08.10, U1.1). Человек выбрал не то депо —
// карточка «не найдено», «Назад» возвращает на выбор, но метки уже нет
// (/locations/open её снял). Раньше страница уводила на reset → та же карточка →
// снова «не найдено»: выбор нельзя было переделать. Теперь на reset — только
// когда общий вид человеку недоступен вовсе (`!eligible`); иначе кнопки депо снова.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionContext } from "@/types/database";

let session: SessionContext | null = null;
vi.mock("@/lib/auth/session", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/session")>()),
  getSessionContext: async () => session,
}));

const { default: LocationsPickPage } = await import("./page");

const next = `/fleet/${"1".repeat(8)}-1111-1111-1111-${"1".repeat(12)}`;
const call = () => LocationsPickPage({ searchParams: Promise.resolve({ next }) });

/** Куда увёл redirect() (Next кидает ошибку с digest «NEXT_REDIRECT;…;путь;…»). */
async function redirectTarget(): Promise<string | null> {
  try {
    await call();
    return null;
  } catch (e) {
    const digest = (e as { digest?: string }).digest ?? "";
    if (!digest.startsWith("NEXT_REDIRECT")) throw e;
    return digest.split(";")[2];
  }
}

beforeEach(() => {
  session = {
    userId: "u1",
    organization: { id: "H" },
    depots: [
      { id: "H", name: "", isHead: true },
      { id: "S", name: "Süd", isHead: false },
    ],
    membership: { is_owner: false, module_access: { fleet: "edit" } },
    profile: { locale: "ru" },
    isPlatformAdmin: false,
    observerMode: false,
    scope: { all: false, eligible: true },
  } as unknown as SessionContext;
});
afterEach(cleanup);

describe("/locations/pick", () => {
  it("метки нет, но общий вид доступен — снова кнопки депо, без перехода (U1.1)", async () => {
    expect(await redirectTarget()).toBeNull();
    render(await call());
    const links = screen.getAllByRole("link");
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      `/locations/open?org=H&to=${encodeURIComponent(next)}`,
      `/locations/open?org=S&to=${encodeURIComponent(next)}`,
    ]);
  });

  it("общий вид недоступен (депо стало одно, сняли право) — снять метку и на next", async () => {
    session = { ...session!, scope: { all: false, eligible: false } } as SessionContext;
    expect(await redirectTarget()).toBe(`/locations/pick/reset?next=${encodeURIComponent(next)}`);
  });

  it("в общем виде — кнопки депо", async () => {
    session = { ...session!, scope: { all: true, eligible: true, orgIds: ["H", "S"], access: {} } } as SessionContext;
    expect(await redirectTarget()).toBeNull();
  });
});
