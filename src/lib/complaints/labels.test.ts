import { describe, it, expect } from "vitest";
import { messages } from "@/lib/i18n/messages";
import { COMPLAINT_DRIVER_SOURCES, COMPLAINT_KINDS, COMPLAINT_STATUSES } from "./labels";

// Ключи строятся из значения (`cstatus_${s}`) — keys-exist их не видит.
describe("complaint labels", () => {
  it("каждый тип, статус, источник и итог есть во всех локалях", () => {
    const keys = [
      ...COMPLAINT_KINDS.map((k) => `ckind_${k}`),
      ...COMPLAINT_STATUSES.map((s) => `cstatus_${s}`),
      ...COMPLAINT_DRIVER_SOURCES.map((s) => `cdrvsrc_${s}`),
      "cres_signature",
      "cres_lost",
    ];
    for (const [loc, dict] of Object.entries(messages)) {
      for (const k of keys) expect(dict[k], `${loc}.${k}`).toBeTruthy();
    }
  });
});
