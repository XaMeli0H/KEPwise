// Передача машины и вещи в связанную фирму (237/238): порядок шагов действия,
// откат копий, коды отказов, журнал в обеих организациях. Функции базы зовутся
// ТОЛЬКО клиентом сессии (решение F); служебный ключ — лишь у файлов (замокано).
import { beforeEach, describe, expect, it, vi } from "vitest";

const ORG_A = "aaaaaaaa-0000-4000-8000-000000000001";
const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002";
const ORG_B2 = "bbbbbbbb-0000-4000-8000-0000000000b2";
const V1 = "11111111-0000-4000-8000-000000000001";
const V2 = "11111111-0000-4000-8000-000000000002";
const OLD_CARD = "22222222-0000-4000-8000-000000000002";
const ITEM = "33333333-0000-4000-8000-000000000003";
const PLACE = "44444444-0000-4000-8000-000000000004";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Err = { message: string; code?: string };
type RpcResult = { data: unknown; error: Err | null };

const rpcCalls: { name: string; args: Record<string, unknown> }[] = [];
const adminRpcCalls: string[] = [];
let rpcResults: Record<string, RpcResult | ((args: Record<string, unknown>) => RpcResult)> = {};
let sourceRows: Record<string, { id: string } | null> = {};
let orgRows: Record<string, unknown>[] = [];
const ORG_A2 = "aaaaaaaa-0000-4000-8000-0000000000a2";
const FREMD = "ffffffff-0000-4000-8000-00000000000f";
const sourceCompanyOrgs = [
  { id: ORG_A, parent_id: null },
  { id: ORG_A2, parent_id: ORG_A },
  { id: FREMD, parent_id: null },
];
let memberRows: Record<string, unknown>[] = [];
let session: Record<string, unknown> | null = null;
let editRight = true;
let canWriteOk = true;
/** «Все локации»: правку раздела закрывает `canEditModule`, а «Инвентарь» (240) — нет. */
let allScope = false;
let trackerResult: string[] = [];
const trackerCalls: string[] = [];
const copyCalls: { paths: { bucket: string; from: string; label?: string }[]; folder: string; key: string; source: unknown }[] = [];
const removeCalls: string[][] = [];
let copyFails = false;
const audits: Record<string, unknown>[] = [];
const revalidate = vi.fn();

function sessionClient() {
  return {
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpcCalls.push({ name, args });
      const r = rpcResults[name];
      if (typeof r === "function") return r(args);
      return r ?? { data: null, error: null };
    },
    from(table: string) {
      const filters: Record<string, unknown> = {};
      const b = {
        select: () => b,
        eq: (col: string, v: unknown) => {
          filters[col] = v;
          return b;
        },
        in: (col: string, v: unknown) => {
          filters[col] = v;
          return b;
        },
        order: () => b,
        maybeSingle: async () => {
          if (table === "vehicles" || table === "inventory_items") {
            const row = sourceRows[String(filters.id)] ?? null;
            const ok = row && filters.organization_id === ORG_A;
            return { data: ok ? row : null, error: null };
          }
          if (table === "organizations") {
            return { data: orgRows.find((o) => o.id === filters.id) ?? null, error: null };
          }
          return { data: null, error: null };
        },
        then: (resolve: (r: unknown) => unknown) => {
          if (table === "organization_members") return resolve({ data: memberRows, error: null });
          if (table === "organizations") {
            const ids = (filters.id as string[]) ?? [];
            return resolve({ data: orgRows.filter((o) => ids.includes(o.id as string)), error: null });
          }
          return resolve({ data: [], error: null });
        },
      };
      return b;
    },
  };
}

vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidate(...a) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => sessionClient() }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async (name: string) => {
      adminRpcCalls.push(name);
      return { data: null, error: null };
    },
    from: () => {
      throw new Error("admin client must not read tables in the action");
    },
  }),
}));
vi.mock("@/lib/auth/session", () => ({
  getSessionContext: async () => session,
  hasOrgContext: (s: { organization?: unknown; membership?: unknown; supportMode?: boolean } | null) =>
    Boolean(s?.organization && (s.membership || s.supportMode)),
  canEditModule: () => editRight && canWriteOk && !allScope,
  hasModuleEditRight: () => editRight,
  moduleEditRightIgnoringScope: () => editRight,
  canWrite: () => canWriteOk,
  SubscriptionReadOnlyError: class extends Error {
    digest = "subscription_read_only";
  },
  refuseEdit: (_s: unknown, code = "Forbidden") => Object.assign(new Error(code), { name: "ActionError", digest: code }),
  assertCanWrite: () => {
    if (!canWriteOk) {
      const e = new Error("subscription_read_only") as Error & { digest: string };
      e.digest = "subscription_read_only";
      throw e;
    }
  },
}));
// Организации фирмы-источника читает сервер по session.company.id (служебным ключом).
const companyOrgCalls: string[] = [];
let companyOrgsFail = false;
vi.mock("@/lib/linked/company-orgs-server", () => ({
  companyOrgIdsServer: async (companyId: string) => {
    companyOrgCalls.push(companyId);
    if (companyOrgsFail) throw new Error("db down");
    return sourceCompanyOrgs.filter((o) => o.id === companyId || o.parent_id === companyId).map((o) => o.id);
  },
}));
vi.mock("@/lib/linked/tracker-check-server", () => ({
  trackerBlockers: async (_s: unknown, vehicleId: string) => {
    trackerCalls.push(vehicleId);
    return trackerResult;
  },
}));
vi.mock("@/lib/linked/copy-files-server", () => ({
  copyFilesForTransfer: async (paths: { bucket: string; from: string; label?: string }[], folder: string, key: string, source: unknown) => {
    copyCalls.push({ paths, folder, key, source });
    if (copyFails) {
      const { ActionError } = await import("@/lib/actions/action-error");
      throw new ActionError("lnkErr_copy_failed");
    }
    return { copied: paths.map((p) => ({ from: p.from, to: `${folder}transfer-${key}-${p.from.split("/").pop()}` })) };
  },
  removeCopies: async (to: string[]) => {
    removeCalls.push(to);
  },
}));
vi.mock("@/lib/audit/log", () => ({
  recordAuditEvent: async (e: Record<string, unknown>) => {
    audits.push(e);
  },
}));

const {
  vehicleTransferPreview,
  transferVehicleToCompany,
  transferManyVehiclesToCompany,
  inventoryTransferPreview,
  transferInventoryItemToCompany,
  transferTargets,
} = await import("./company-transfers");

async function codeOf(p: Promise<unknown>): Promise<string | null> {
  try {
    await p;
    return null;
  } catch (e) {
    return (e as { digest?: string }).digest ?? `plain:${(e as Error).message}`;
  }
}

function vehiclePreview(over: Record<string, unknown> = {}) {
  return {
    goes: {},
    stays: {},
    changes: {},
    blockers: [],
    is_return: false,
    target_org: ORG_B,
    target_vehicle_id: null,
    documents_to_copy: [
      { id: "d1", storage_path: `${ORG_A}/${V1}/1-a-hu.pdf`, doc_type: "tuv_hu" },
      { id: "d2", storage_path: `${ORG_A}/${V1}/2-b-warranty.pdf`, doc_type: "warranty" },
    ],
    ...over,
  };
}

function transferOk(args: Record<string, unknown>): RpcResult {
  return {
    data: {
      transfer_id: "t1",
      target_id: args.p_new_vehicle ?? OLD_CARD,
      target_org: ORG_B,
      is_return: false,
      fleet_number: "7",
      manifest: { goes: {} },
    },
    error: null,
  };
}

beforeEach(() => {
  rpcCalls.length = 0;
  adminRpcCalls.length = 0;
  rpcResults = {
    vehicle_transfer_preview: { data: vehiclePreview(), error: null },
    transfer_vehicle_to_company: transferOk,
  };
  sourceRows = { [V1]: { id: V1 }, [V2]: { id: V2 }, [ITEM]: { id: ITEM } };
  orgRows = [
    { id: ORG_B, name: "Beta GmbH", parent_id: null, location_name: null, subscriptions: [] },
    { id: ORG_B2, name: "Beta Nord", parent_id: ORG_B, location_name: null, subscriptions: [] },
  ];
  memberRows = [];
  session = {
    userId: "u1",
    email: "u@x.de",
    isPlatformAdmin: false,
    organization: { id: ORG_A },
    company: { id: ORG_A, name: "Alpha GmbH" },
    // Две фирмы у человека: с одной `transferTargets` выходит сразу, без запросов.
    companies: [
      { id: ORG_A, name: "Alpha GmbH" },
      { id: ORG_B, name: "Beta GmbH" },
    ],
    membership: { is_owner: false, module_access: { fleet: "edit" } },
  };
  editRight = true;
  canWriteOk = true;
  allScope = false;
  trackerResult = [];
  trackerCalls.length = 0;
  copyCalls.length = 0;
  removeCalls.length = 0;
  copyFails = false;
  companyOrgCalls.length = 0;
  companyOrgsFail = false;
  audits.length = 0;
  revalidate.mockClear();
});

// ── Машина ───────────────────────────────────────────────────────────────────

describe("transferVehicleToCompany", () => {
  it("без подтверждения — lnkAckRequired, база не тронута", async () => {
    expect(await codeOf(transferVehicleToCompany(V1, ORG_B, false as unknown as true))).toBe("lnkAckRequired");
    expect(await codeOf(transferVehicleToCompany(V1, ORG_B, undefined as unknown as true))).toBe("lnkAckRequired");
    expect(rpcCalls).toEqual([]);
    expect(copyCalls).toEqual([]);
  });

  it("без права правки автопарка — Forbidden; read-only подписка — своя причина", async () => {
    editRight = false;
    expect(await codeOf(transferVehicleToCompany(V1, ORG_B, true))).toBe("Forbidden");
    editRight = true;
    canWriteOk = false;
    expect(await codeOf(transferVehicleToCompany(V1, ORG_B, true))).toBe("subscription_read_only");
    expect(rpcCalls).toEqual([]);
  });

  it("машина не из активной организации — notFound, ни превью, ни копий", async () => {
    sourceRows = {};
    expect(await codeOf(transferVehicleToCompany(V1, ORG_B, true))).toBe("notFound");
    expect(rpcCalls).toEqual([]);
    expect(copyCalls).toEqual([]);
  });

  it("фирма-получатель в режиме «только чтение» — lnkErr_target_read_only", async () => {
    orgRows[0].subscriptions = [{ status: "read_only", trial_ends_at: null, current_period_end: null }];
    expect(await codeOf(transferVehicleToCompany(V1, ORG_B2, true))).toBe("lnkErr_target_read_only");
    expect(rpcCalls.map((c) => c.name)).not.toContain("transfer_vehicle_to_company");
    expect(copyCalls).toEqual([]);
  });

  it("отказ превью — его код, без копий и без передачи", async () => {
    rpcResults.vehicle_transfer_preview = { data: vehiclePreview({ blockers: ["open_repairs", "plate_taken:B-AL 1"] }), error: null };
    expect(await codeOf(transferVehicleToCompany(V1, ORG_B, true))).toBe("lnkBlock_open_repairs");
    expect(copyCalls).toEqual([]);
    expect(rpcCalls.map((c) => c.name)).toEqual(["vehicle_transfer_preview"]);
  });

  it("отказ со значением — значение доезжает в коде", async () => {
    rpcResults.vehicle_transfer_preview = { data: vehiclePreview({ blockers: ["plate_taken:B-AL 1"] }), error: null };
    expect(await codeOf(transferVehicleToCompany(V1, ORG_B, true))).toBe("lnkBlock_plate_taken:B-AL 1");
  });

  it("трекер не прочитался — lnkBlock_tracker_check_failed, ни копий, ни передачи", async () => {
    trackerResult = ["tracker_check_failed"];
    expect(await codeOf(transferVehicleToCompany(V1, ORG_B, true))).toBe("lnkBlock_tracker_check_failed");
    expect(trackerCalls).toEqual([V1]);
    expect(copyCalls).toEqual([]);
    expect(rpcCalls.map((c) => c.name)).toEqual(["vehicle_transfer_preview"]);
  });

  it("трекер с графиком — отказ раньше, чем plate_taken (порядок отказов один)", async () => {
    rpcResults.vehicle_transfer_preview = { data: vehiclePreview({ blockers: ["plate_taken:X"] }), error: null };
    trackerResult = ["tracker_lock_schedule"];
    expect(await codeOf(transferVehicleToCompany(V1, ORG_B, true))).toBe("lnkBlock_tracker_lock_schedule");
  });

  it("удачная передача: копии под <получатель>/<новый id>/, тот же id уходит в базу, журнал в обеих организациях", async () => {
    const r = await transferVehicleToCompany(V1, ORG_B, true);
    expect(copyCalls).toHaveLength(1);
    const { folder, paths, key } = copyCalls[0];
    expect(paths).toEqual([
      { bucket: "documents", from: `${ORG_A}/${V1}/1-a-hu.pdf`, label: "tuv_hu" },
      { bucket: "documents", from: `${ORG_A}/${V1}/2-b-warranty.pdf`, label: "warranty" },
    ]);
    expect(folder.startsWith(`${ORG_B}/`)).toBe(true);
    const newId = folder.split("/")[1];
    expect(newId).toMatch(UUID_RE);
    expect(key).toMatch(UUID_RE);
    const transfer = rpcCalls.find((c) => c.name === "transfer_vehicle_to_company")!;
    expect(transfer.args).toEqual({
      p_vehicle: V1,
      p_target: ORG_B,
      p_new_vehicle: newId,
      p_copied_docs: [
        { id: "d1", storage_path: `${folder}transfer-${key}-1-a-hu.pdf` },
        { id: "d2", storage_path: `${folder}transfer-${key}-2-b-warranty.pdf` },
      ],
    });
    expect(r).toEqual({ targetId: newId, isReturn: false, fleetNumber: "7" });
    expect(removeCalls).toEqual([]);
    expect(audits.map((a) => a.organizationId).sort()).toEqual([ORG_A, ORG_B].sort());
    for (const a of audits) {
      expect(a).toMatchObject({ action: "transferred_company", actorId: "u1", entityType: "vehicle", entityId: V1 });
    }
    expect(revalidate).toHaveBeenCalledWith("/", "layout");
  });

  it("возврат: копии в папку прежней карточки, её id и уходит в базу", async () => {
    rpcResults.vehicle_transfer_preview = {
      data: vehiclePreview({ is_return: true, target_vehicle_id: OLD_CARD, target_org: ORG_B2 }),
      error: null,
    };
    await transferVehicleToCompany(V1, ORG_B, true);
    expect(copyCalls[0].folder).toBe(`${ORG_B2}/${OLD_CARD}/`);
    expect(rpcCalls.find((c) => c.name === "transfer_vehicle_to_company")!.args.p_new_vehicle).toBe(OLD_CARD);
  });

  it("копировать нечего — хранилище не зовём, передача идёт", async () => {
    rpcResults.vehicle_transfer_preview = { data: vehiclePreview({ documents_to_copy: [] }), error: null };
    await transferVehicleToCompany(V1, ORG_B, true);
    expect(copyCalls).toEqual([]);
    expect(rpcCalls.find((c) => c.name === "transfer_vehicle_to_company")!.args.p_copied_docs).toEqual([]);
  });

  it("база отказала — копии сняты по их путям, код из transferErrorCode", async () => {
    rpcResults.transfer_vehicle_to_company = { data: null, error: { message: "vin_taken:WDB123", code: "23505" } };
    expect(await codeOf(transferVehicleToCompany(V1, ORG_B, true))).toBe("lnkBlock_vin_taken:WDB123");
    const folder = copyCalls[0].folder;
    const key = copyCalls[0].key;
    expect(removeCalls).toEqual([[`${folder}transfer-${key}-1-a-hu.pdf`, `${folder}transfer-${key}-2-b-warranty.pdf`]]);
    expect(audits).toEqual([]);
  });

  it("неизвестный отказ базы — общий разбор, копии всё равно сняты", async () => {
    rpcResults.transfer_vehicle_to_company = { data: null, error: { message: "invalid_argument", code: "22023" } };
    expect(await codeOf(transferVehicleToCompany(V1, ORG_B, true))).toBe("lnkErr_invalid_argument");
    expect(removeCalls).toHaveLength(1);
  });

  it("копирование упало — передачу не зовём", async () => {
    copyFails = true;
    expect(await codeOf(transferVehicleToCompany(V1, ORG_B, true))).toBe("lnkErr_copy_failed");
    expect(rpcCalls.map((c) => c.name)).toEqual(["vehicle_transfer_preview"]);
  });

  it("путь документа под организацией другой фирмы — ни копий, ни передачи", async () => {
    rpcResults.vehicle_transfer_preview = {
      data: vehiclePreview({ documents_to_copy: [{ id: "d1", storage_path: `${FREMD}/${V1}/hu.pdf`, doc_type: "tuv_hu" }] }),
      error: null,
    };
    expect(await codeOf(transferVehicleToCompany(V1, ORG_B, true))).toBe("lnkErr_source_path_invalid");
    expect(copyCalls).toEqual([]);
    expect(rpcCalls.map((c) => c.name)).toEqual(["vehicle_transfer_preview"]);
  });

  it("путь документа другой машины (или скана больничного) — ни копий, ни передачи", async () => {
    for (const path of [`${ORG_A}/${V2}/hu.pdf`, `${ORG_A}/sick-notes/${V1}/scan.pdf`]) {
      rpcCalls.length = 0;
      rpcResults.vehicle_transfer_preview = {
        data: vehiclePreview({ documents_to_copy: [{ id: "d1", storage_path: path, doc_type: "tuv_hu" }] }),
        error: null,
      };
      expect(await codeOf(transferVehicleToCompany(V1, ORG_B, true)), path).toBe("lnkErr_source_path_invalid");
      expect(rpcCalls.map((c) => c.name)).toEqual(["vehicle_transfer_preview"]);
    }
    expect(copyCalls).toEqual([]);
  });

  it("документ под другой локацией своей фирмы — годится; копировщик получает привязку", async () => {
    rpcResults.vehicle_transfer_preview = {
      data: vehiclePreview({ documents_to_copy: [{ id: "d1", storage_path: `${ORG_A2}/${V1}/hu.pdf`, doc_type: "tuv_hu" }] }),
      error: null,
    };
    await transferVehicleToCompany(V1, ORG_B, true);
    expect(copyCalls).toHaveLength(1);
    expect(copyCalls[0].source).toEqual({ kind: "vehicle", recordId: V1, companyOrgIds: [ORG_A, ORG_A2] });
    expect(copyCalls[0].paths).toEqual([{ bucket: "documents", from: `${ORG_A2}/${V1}/hu.pdf`, label: "tuv_hu" }]);
  });

  it("организации фирмы-источника — с сервера по фирме сессии, а не по членствам", async () => {
    await transferVehicleToCompany(V1, ORG_B, true);
    expect(companyOrgCalls).toEqual([ORG_A]);
  });

  it("список организаций фирмы не прочитался — errSaveFailed, ни копий, ни передачи", async () => {
    companyOrgsFail = true;
    expect(await codeOf(transferVehicleToCompany(V1, ORG_B, true))).toBe("errSaveFailed");
    expect(copyCalls).toEqual([]);
    expect(rpcCalls.map((c) => c.name)).toEqual(["vehicle_transfer_preview"]);
  });

  it("функции базы — только клиентом сессии", async () => {
    await transferVehicleToCompany(V1, ORG_B, true);
    expect(adminRpcCalls).toEqual([]);
    expect(rpcCalls.map((c) => c.name)).toEqual(["vehicle_transfer_preview", "transfer_vehicle_to_company"]);
  });
});

describe("vehicleTransferPreview", () => {
  it("отказы трекера вливаются в отказы превью в общем порядке", async () => {
    rpcResults.vehicle_transfer_preview = { data: vehiclePreview({ blockers: ["open_tasks", "vin_taken:W1"] }), error: null };
    trackerResult = ["tracker_live_link"];
    const p = await vehicleTransferPreview(V1, ORG_B);
    expect(p.blockers).toEqual(["open_tasks", "tracker_live_link", "vin_taken:W1"]);
    expect(rpcCalls).toEqual([{ name: "vehicle_transfer_preview", args: { p_vehicle: V1, p_target: ORG_B } }]);
  });

  it("связка не активна или нет права — трекер не спрашиваем", async () => {
    rpcResults.vehicle_transfer_preview = { data: vehiclePreview({ blockers: ["forbidden"] }), error: null };
    trackerResult = ["tracker_check_failed"];
    expect((await vehicleTransferPreview(V1, ORG_B)).blockers).toEqual(["forbidden"]);
    rpcResults.vehicle_transfer_preview = { data: vehiclePreview({ blockers: ["link_inactive"] }), error: null };
    expect((await vehicleTransferPreview(V1, ORG_B)).blockers).toEqual(["link_inactive"]);
    expect(trackerCalls).toEqual([]);
  });

  it("машина не из активной организации — notFound", async () => {
    sourceRows = {};
    expect(await codeOf(vehicleTransferPreview(V1, ORG_B))).toBe("notFound");
    expect(rpcCalls).toEqual([]);
  });

  it("отказ функции превью — код через transferErrorCode", async () => {
    rpcResults.vehicle_transfer_preview = { data: null, error: { message: "same_company", code: "22023" } };
    expect(await codeOf(vehicleTransferPreview(V1, ORG_B))).toBe("lnkErr_same_company");
  });
});

describe("transferManyVehiclesToCompany", () => {
  it("без подтверждения — lnkAckRequired", async () => {
    expect(await codeOf(transferManyVehiclesToCompany([V1], ORG_B, false as unknown as true))).toBe("lnkAckRequired");
  });

  it("больше потолка — errTooMany, никто не поехал", async () => {
    const ids = Array.from({ length: 51 }, () => V1);
    expect(await codeOf(transferManyVehiclesToCompany(ids, ORG_B, true))).toBe("errTooMany");
    expect(rpcCalls).toEqual([]);
  });

  it("по одному и по порядку, отчёт поимённо с причиной", async () => {
    sourceRows = { [V1]: { id: V1 } };
    const out = await transferManyVehiclesToCompany([V1, V2], ORG_B, true);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ id: V1, ok: true });
    expect(out[1]).toEqual({ id: V2, ok: false, error: "notFound" });
  });

  it("пустой список — пустой отчёт", async () => {
    expect(await transferManyVehiclesToCompany([], ORG_B, true)).toEqual([]);
  });
});

// ── Вещь инвентаря ───────────────────────────────────────────────────────────

function itemPreview(over: Record<string, unknown> = {}) {
  return {
    kind: "piece",
    goes: {},
    stays: { events: 3 },
    changes: {},
    blockers: [],
    is_return: false,
    target_org: ORG_B,
    target_item_id: null,
    target_place_id: PLACE,
    files_to_copy: [{ slot: "photo", storage_path: `${ORG_A}/inventory/${ITEM}/1-a-photo.jpg` }],
    ...over,
  };
}

describe("transferInventoryItemToCompany", () => {
  beforeEach(() => {
    session = { ...session!, membership: { is_owner: false, module_access: { inventory: "edit" } } };
    rpcResults.inventory_transfer_preview = { data: itemPreview(), error: null };
    rpcResults.transfer_inventory_item_to_company = (args) => ({
      data: {
        transfer_id: "t2",
        target_id: args.p_new_item ?? args.p_target_item ?? OLD_CARD,
        target_org: ORG_B,
        is_return: false,
        inventory_number: "INV-00002",
        qr_code: "ABCD2345",
        manifest: {},
      },
      error: null,
    });
  });

  it("без подтверждения — lnkAckRequired", async () => {
    expect(await codeOf(transferInventoryItemToCompany(ITEM, ORG_B, PLACE, null, null, false as unknown as true))).toBe(
      "lnkAckRequired",
    );
    expect(rpcCalls).toEqual([]);
  });

  it("вещь не из активной организации — notFound", async () => {
    sourceRows = {};
    expect(await codeOf(transferInventoryItemToCompany(ITEM, ORG_B, PLACE, null, null, true))).toBe("notFound");
    expect(rpcCalls).toEqual([]);
  });

  it("человек в локации фирмы: вещь ищется на головной (инвентарь общий на фирму, 240)", async () => {
    session = { ...session!, organization: { id: ORG_A2, parent_id: ORG_A } };
    await transferInventoryItemToCompany(ITEM, ORG_B, PLACE, null, null, true);
    expect(rpcCalls.map((c) => c.name)).toEqual(["inventory_transfer_preview", "transfer_inventory_item_to_company"]);
    // Журнал — в активной локации отправителя (там человек член), а не в головной.
    expect(audits.map((a) => a.organizationId)).toContain(ORG_A2);
  });

  it("«Все локации»: «Инвентарь» передаёт (правку закрывает только автопарку)", async () => {
    allScope = true;
    const r = await transferInventoryItemToCompany(ITEM, ORG_B, PLACE, null, null, true);
    expect(r.targetId).toMatch(UUID_RE);
  });

  it("журнал у получателя — в его организации, где человек член, а не в головной без членства", async () => {
    memberRows = [
      { organization_id: ORG_A, is_owner: false, module_access: { inventory: "edit" } },
      { organization_id: ORG_B2, is_owner: false, module_access: { inventory: "edit" } },
    ];
    await transferInventoryItemToCompany(ITEM, ORG_B, PLACE, null, null, true);
    expect(audits.map((a) => a.organizationId).sort()).toEqual([ORG_A, ORG_B2].sort());
  });

  it("новая вещь: копии под <получатель>/inventory/<новый id>/, тот же id — p_new_item", async () => {
    const r = await transferInventoryItemToCompany(ITEM, ORG_B, PLACE, null, null, true);
    const { folder, key } = copyCalls[0];
    expect(folder).toMatch(new RegExp(`^${ORG_B}/inventory/[0-9a-f-]{36}/$`));
    const newId = folder.split("/")[2];
    const args = rpcCalls.find((c) => c.name === "transfer_inventory_item_to_company")!.args;
    expect(args).toEqual({
      p_item: ITEM,
      p_target: ORG_B,
      p_place: PLACE,
      p_qty: null,
      p_target_item: null,
      p_new_item: newId,
      p_copied: [{ slot: "photo", storage_path: `${folder}transfer-${key}-1-a-photo.jpg` }],
    });
    expect(r).toEqual({ targetId: newId, isReturn: false, inventoryNumber: "INV-00002", qrCode: "ABCD2345" });
    expect(audits.map((a) => a.organizationId).sort()).toEqual([ORG_A, ORG_B].sort());
    expect(audits[0]).toMatchObject({ action: "transferred_company", entityType: "inventory_item", entityId: ITEM });
    expect(adminRpcCalls).toEqual([]);
  });

  it("приход в позицию Б: p_new_item пуст, копий нет", async () => {
    rpcResults.inventory_transfer_preview = {
      data: itemPreview({ kind: "stock", target_item_id: OLD_CARD, files_to_copy: [] }),
      error: null,
    };
    await transferInventoryItemToCompany(ITEM, ORG_B, PLACE, 2, OLD_CARD, true);
    const args = rpcCalls.find((c) => c.name === "transfer_inventory_item_to_company")!.args;
    expect(args.p_new_item).toBeNull();
    expect(args.p_qty).toBe(2);
    expect(copyCalls).toEqual([]);
  });

  it("возврат: копии в папку прежней карточки, p_new_item пуст", async () => {
    rpcResults.inventory_transfer_preview = {
      data: itemPreview({ is_return: true, target_item_id: OLD_CARD, target_org: ORG_B2 }),
      error: null,
    };
    await transferInventoryItemToCompany(ITEM, ORG_B, PLACE, null, null, true);
    expect(copyCalls[0].folder).toBe(`${ORG_B2}/inventory/${OLD_CARD}/`);
    expect(rpcCalls.find((c) => c.name === "transfer_inventory_item_to_company")!.args.p_new_item).toBeNull();
  });

  it("путь файла вещи вне её папки под фирмой-источником — ни копий, ни передачи", async () => {
    for (const path of [`${FREMD}/inventory/${ITEM}/p.jpg`, `${ORG_A}/inventory/${OLD_CARD}/p.jpg`]) {
      rpcCalls.length = 0;
      rpcResults.inventory_transfer_preview = {
        data: itemPreview({ files_to_copy: [{ slot: "photo", storage_path: path }] }),
        error: null,
      };
      expect(await codeOf(transferInventoryItemToCompany(ITEM, ORG_B, PLACE, null, null, true)), path).toBe(
        "lnkErr_source_path_invalid",
      );
      expect(rpcCalls.map((c) => c.name)).toEqual(["inventory_transfer_preview"]);
    }
    expect(copyCalls).toEqual([]);
  });

  it("отказ превью — его код, без копий", async () => {
    rpcResults.inventory_transfer_preview = { data: itemPreview({ blockers: ["count_open"] }), error: null };
    expect(await codeOf(transferInventoryItemToCompany(ITEM, ORG_B, PLACE, null, null, true))).toBe("lnkBlock_count_open");
    expect(copyCalls).toEqual([]);
  });

  it("база отказала — копии сняты, код номера с значением", async () => {
    rpcResults.transfer_inventory_item_to_company = {
      data: null,
      error: { message: "inventory_number_taken:INV-7", code: "23505" },
    };
    expect(await codeOf(transferInventoryItemToCompany(ITEM, ORG_B, PLACE, null, null, true))).toBe(
      "lnkBlock_inventory_number_taken:INV-7",
    );
    expect(removeCalls).toHaveLength(1);
    expect(removeCalls[0][0]).toContain(`/inventory/`);
  });
});

describe("inventoryTransferPreview", () => {
  it("зовёт превью клиентом сессии с позицией Б", async () => {
    session = { ...session!, membership: { is_owner: false, module_access: { inventory: "edit" } } };
    rpcResults.inventory_transfer_preview = { data: itemPreview(), error: null };
    await inventoryTransferPreview(ITEM, ORG_B, PLACE, 3, OLD_CARD);
    expect(rpcCalls).toEqual([
      {
        name: "inventory_transfer_preview",
        args: { p_item: ITEM, p_target: ORG_B, p_place: PLACE, p_qty: 3, p_target_item: OLD_CARD },
      },
    ]);
    expect(trackerCalls).toEqual([]);
  });
});

// ── Куда передавать ──────────────────────────────────────────────────────────

describe("transferTargets", () => {
  it("связок нет — пусто, членства не читаем", async () => {
    rpcResults.linked_company_ids = { data: [], error: null };
    expect(await transferTargets("vehicle")).toEqual([]);
    expect(rpcCalls).toEqual([{ name: "linked_company_ids", args: { p_company: ORG_A } }]);
  });

  it("локации связанных фирм, где у человека есть право правки раздела", async () => {
    rpcResults.linked_company_ids = { data: [ORG_B], error: null };
    memberRows = [
      { organization_id: ORG_A, is_owner: true, module_access: {} },
      { organization_id: ORG_B, is_owner: false, module_access: { fleet: "edit" } },
      { organization_id: ORG_B2, is_owner: false, module_access: { fleet: "view", inventory: "edit" } },
    ];
    orgRows.push({ id: ORG_A, name: "Alpha GmbH", parent_id: null, location_name: null, subscriptions: [] });
    expect(await transferTargets("vehicle")).toEqual([
      { orgId: ORG_B, companyId: ORG_B, companyName: "Beta GmbH", locationName: "", isHead: true },
    ]);
    // Вещь (243): получатель — ФИРМА, а не локация: вещь ляжет на головную, место
    // выбирают в дереве мест получателя. Членства в головной не нужно — хватает локации.
    expect(await transferTargets("inventory_item")).toEqual([
      { orgId: ORG_B, companyId: ORG_B, companyName: "Beta GmbH", locationName: "", isHead: true },
    ]);
    expect(adminRpcCalls).toEqual([]);
  });

  it("вещь: одна фирма — одна строка, сколько бы локаций с правом там ни было", async () => {
    rpcResults.linked_company_ids = { data: [ORG_B], error: null };
    memberRows = [
      { organization_id: ORG_B, is_owner: false, module_access: { inventory: "edit" } },
      { organization_id: ORG_B2, is_owner: false, module_access: { inventory: "edit" } },
    ];
    expect((await transferTargets("inventory_item")).map((x) => x.orgId)).toEqual([ORG_B]);
  });

  it("вещь в «Все локации» — список есть (инвентарь общий на фирму); машина — пусто", async () => {
    allScope = true;
    rpcResults.linked_company_ids = { data: [ORG_B], error: null };
    memberRows = [{ organization_id: ORG_B2, is_owner: false, module_access: { inventory: "edit", fleet: "edit" } }];
    expect((await transferTargets("inventory_item")).map((x) => x.orgId)).toEqual([ORG_B]);
    expect(await transferTargets("vehicle")).toEqual([]);
  });

  it("фирма-получатель в «только чтение» — её локаций нет в списке", async () => {
    rpcResults.linked_company_ids = { data: [ORG_B], error: null };
    memberRows = [{ organization_id: ORG_B, is_owner: true, module_access: {} }];
    orgRows[0].subscriptions = [{ status: "read_only", trial_ends_at: null, current_period_end: null }];
    expect(await transferTargets("vehicle")).toEqual([]);
  });

  it("у человека одна фирма — пусто, ни связок, ни членств не читаем", async () => {
    session = { ...session!, companies: [{ id: ORG_A, name: "Alpha GmbH" }] };
    rpcResults.linked_company_ids = { data: [ORG_B], error: null };
    expect(await transferTargets("vehicle")).toEqual([]);
    expect(rpcCalls).toEqual([]);
  });

  it("без права правки раздела в активной фирме — пусто", async () => {
    editRight = false;
    rpcResults.linked_company_ids = { data: [ORG_B], error: null };
    expect(await transferTargets("vehicle")).toEqual([]);
    expect(rpcCalls).toEqual([]);
  });
});
