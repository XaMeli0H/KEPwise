// QR-наклейка «Инвентаря» в «Все локации» (08.10, IS4). Proxy в общем режиме
// пропускает `/i/…`, но карточку `/inventory/<id>` — нет: скан вещи своей
// локации обязан войти в неё через `/locations/open`, а не упереться в «Выбери
// локацию». Обычный режим — прямо в карточку, как раньше.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionContext } from "@/types/database";

const ITEM = "3f1c2d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f";

let session: SessionContext | null = null;
let rpcResult: unknown = null;

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));
vi.mock("@/lib/auth/session", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/session")>()),
  getSessionContext: async () => session,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ rpc: async () => ({ data: rpcResult, error: null }) }),
}));
vi.mock("@/lib/actions/inventory-qr", () => ({ openInventoryItemInItsLocation: () => {} }));

const { default: InventoryStickerPage } = await import("./page");

async function landing(): Promise<string | null> {
  try {
    await InventoryStickerPage({ params: Promise.resolve({ id: ITEM }) });
    return null;
  } catch (e) {
    return (e as { to?: string }).to ?? null;
  }
}

function owner(all: boolean): SessionContext {
  return {
    userId: "u1",
    profile: null,
    organization: { id: "S", parent_id: "H", timezone: "Europe/Berlin" },
    depots: [
      { id: "H", name: "", isHead: true },
      { id: "S", name: "Süd", isHead: false },
    ],
    membership: { is_owner: true, module_access: {} },
    isPlatformAdmin: false,
    observerMode: false,
    supportMode: false,
    billing: null,
    scope: all ? { all: true, eligible: true, orgIds: ["H", "S"], access: {} } : { all: false, eligible: true },
  } as unknown as SessionContext;
}

beforeEach(() => {
  rpcResult = { organization_id: "S", location_label: "Süd", can_open: true };
});

describe("/i/<id> — вещь активной локации", () => {
  it("обычный режим — прямо в карточку", async () => {
    session = owner(false);
    expect(await landing()).toBe(`/inventory/${ITEM}`);
  });

  it("«Все локации» — вход в локацию вещи через /locations/open (proxy карточку закрыл бы)", async () => {
    session = owner(true);
    expect(await landing()).toBe(`/locations/open?org=S&to=${encodeURIComponent(`/inventory/${ITEM}`)}`);
  });
});
