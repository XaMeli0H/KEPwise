// 17.11.2026 (ревью QA): что видит человек в архиве и на «Импорте» без права на загрузку,
// и какой причиной называется отказ отката.
import { describe, expect, it } from "vitest";
import type { SessionContext } from "@/types/database";
import { messages } from "@/lib/i18n/messages";
import {
  UPLOAD_STATE_KEYS, analyzeRefusalCode, importArchiveView, importUploadState, rollbackAccessBlock,
} from "./access-state";
import { allowedImportSections } from "./template-access";

function session(over: Partial<SessionContext> & { access?: Record<string, string>; owner?: boolean; level?: string }): SessionContext {
  const { access = {}, owner = false, level = "full", ...rest } = over;
  return {
    userId: "u1", email: "u@x", profile: null,
    membership: { is_owner: owner, module_access: access } as never,
    organization: { id: "org", parent_id: null } as never,
    isPlatformAdmin: false, observerMode: false, supportMode: false, supportExpiresAt: null,
    billing: { accessLevel: level } as never, company: { id: "org" } as never,
    depots: [{ id: "org", name: "", isHead: true, federal_state: null }],
    companies: [],
    scope: { all: false, eligible: false },
    ...rest,
  } as SessionContext;
}

describe("importArchiveView", () => {
  it("админ — все загрузки; редактор одного листа — часть; только просмотр — ничего", () => {
    expect(importArchiveView(session({ owner: true }))).toBe("all");
    expect(importArchiveView(session({ access: { fleet: "edit" } }))).toBe("partial");
    expect(importArchiveView(session({ access: { fleet: "view", hr: "view" } }))).toBe("none");
  });
  it("админ при подписке «только просмотр» архив читает", () => {
    expect(importArchiveView(session({ owner: true, level: "read_only" }))).toBe("all");
  });
});

describe("importUploadState", () => {
  const state = (s: SessionContext) => importUploadState(s, allowedImportSections(s).length);
  it("есть листы — мастер", () => {
    expect(state(session({ access: { fleet: "edit" } }))).toBe("ok");
  });
  it("только просмотр — «нет прав»", () => {
    expect(state(session({ access: { fleet: "view" } }))).toBe("no_rights");
  });
  it("права есть, подписка закрыта — «подписка»", () => {
    expect(state(session({ owner: true, level: "read_only" }))).toBe("read_only");
    expect(state(session({ access: { fleet: "edit" }, level: "blocked" }))).toBe("read_only");
  });
  it("«Все локации» — выбери локацию", () => {
    expect(state(session({ owner: true, scope: { all: true, eligible: true } as never }))).toBe("pick_scope");
  });
  it("тексты состояний есть в словаре", () => {
    for (const key of Object.values(UPLOAD_STATE_KEYS)) expect(messages.ru).toHaveProperty(key);
  });
});

describe("analyzeRefusalCode", () => {
  it("подписка, нет прав, без сессии", () => {
    expect(analyzeRefusalCode(session({ owner: true, level: "read_only" }))).toBe("subscription_read_only");
    expect(analyzeRefusalCode(session({ access: { fleet: "view" } }))).toBe("forbidden");
    expect(analyzeRefusalCode(null)).toBe("forbidden");
  });
});

describe("rollbackAccessBlock", () => {
  const all = () => true;
  it("права на всё и запись открыта — доступно", () => {
    expect(rollbackAccessBlock(["fleet", "hr"], all, true)).toBeNull();
  });
  it("нет права хотя бы на один раздел — «нет прав», даже при закрытой подписке", () => {
    expect(rollbackAccessBlock(["fleet", "hr"], (m) => m === "fleet", true)).toBe("no_permission");
    expect(rollbackAccessBlock(["fleet", "hr"], (m) => m === "fleet", false)).toBe("no_permission");
  });
  it("права есть, подписка закрыта — «подписка»", () => {
    expect(rollbackAccessBlock(["fleet"], all, false)).toBe("subscription_read_only");
  });
});
