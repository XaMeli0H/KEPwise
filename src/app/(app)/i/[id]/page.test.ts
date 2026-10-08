// QR-наклейка «Инвентаря»: инвентарь общий на фирму (240), поэтому скан видимой вещи
// своей фирмы ведёт прямо в карточку — из любой локации и из «Все локации» (карточка
// там открыта, Task 4). Вещь в локации, где человек не состоит, — фраза с подписью
// локации, без переключения и без данных вещи.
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
vi.mock("@/lib/actions/linked-records", () => ({ openRecordInOtherCompany: () => {} }));

const { default: InventoryStickerPage } = await import("./page");

async function landing(): Promise<string | null> {
  try {
    await InventoryStickerPage({ params: Promise.resolve({ id: ITEM }) });
    return null;
  } catch (e) {
    return (e as { to?: string }).to ?? null;
  }
}

/** Текст экрана без перехода: строки из дерева элементов (без рендера). */
async function screenText(): Promise<string> {
  const out: string[] = [];
  const walk = (n: unknown): void => {
    if (typeof n === "string") out.push(n);
    else if (Array.isArray(n)) n.forEach(walk);
    else if (n && typeof n === "object" && "props" in n) {
      const props = (n as { props: Record<string, unknown> }).props;
      if (typeof props.href === "string") out.push(props.href);
      walk(props.children);
    }
  };
  walk(await InventoryStickerPage({ params: Promise.resolve({ id: ITEM }) }));
  return out.join(" ");
}

function owner(all: boolean): SessionContext {
  return {
    userId: "u1",
    profile: null,
    organization: { id: "S", parent_id: "H", timezone: "Europe/Berlin" },
    company: { id: "H", name: "Alpha GmbH" },
    companies: [{ id: "H", name: "Alpha GmbH" }],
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
  // Вещи фирмы лежат на головной: organization_id в ответе — головная H.
  rpcResult = { organization_id: "H", location_label: null, can_open: true };
});

describe("/i/<id> — видимая вещь своей фирмы", () => {
  it("обычный режим (активна локация S) — прямо в карточку, без переключения", async () => {
    session = owner(false);
    expect(await landing()).toBe(`/inventory/${ITEM}`);
  });

  it("«Все локации» — тоже прямо в карточку, без /locations/open", async () => {
    session = owner(true);
    expect(await landing()).toBe(`/inventory/${ITEM}`);
  });
});

describe("/i/<id> — вещь в локации, где человек не состоит", () => {
  it("фраза с подписью локации, без перехода и без переключения", async () => {
    session = owner(false);
    rpcResult = { organization_id: "H", location_label: "Berlin", can_open: false };
    expect(await landing()).toBeNull();
    const text = await screenText();
    expect(text).toContain("Berlin");
    expect(text).not.toContain("locations/open");
  });
});
