// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

// Свой ключ есть только у фирмы `org`; остальные — общий (так ведёт себя getOrgSecret).
const ORG_KEYS: Record<string, string> = { org: "sk-org" };
vi.mock("@/lib/platform/secrets", () => ({
  getOrgSecret: vi.fn(async (id: string) => ORG_KEYS[id] ?? "sk-platform"),
  getSecret: vi.fn(async () => "sk-platform"),
}));

// Организации для выключателя (216): id → { ai_enabled, parent_id }.
const ORGS: Record<string, { ai_enabled: boolean; parent_id: string | null }> = {
  org: { ai_enabled: true, parent_id: null },
  off: { ai_enabled: false, parent_id: null },
  depotOfOff: { ai_enabled: true, parent_id: "off" },
  depotOn: { ai_enabled: true, parent_id: "org" },
  noKey: { ai_enabled: true, parent_id: null },
  depotOfNoKey: { ai_enabled: true, parent_id: "noKey" },
};
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      let id = "";
      const q = {
        select: () => q,
        eq: (_c: string, v: string) => {
          id = v;
          return q;
        },
        maybeSingle: async () => ({ data: ORGS[id] ?? null, error: null }),
      };
      return q;
    },
  }),
}));

import { aiConfigured, aiModelId, aiProvider, bedrockRegion, noThinking } from "./client";

const AWS = { AI_BEDROCK_ACCESS_KEY_ID: "AKIA", AI_BEDROCK_SECRET_ACCESS_KEY: "secret" };

describe("aiProvider", () => {
  it("по умолчанию anthropic", () => {
    expect(aiProvider({})).toBe("anthropic");
    expect(aiProvider({ AI_PROVIDER: "Bedrock" })).toBe("anthropic");
  });
  it("bedrock только по точному значению", () => {
    expect(aiProvider({ AI_PROVIDER: "bedrock" })).toBe("bedrock");
  });
});

describe("aiModelId", () => {
  it("anthropic — имя без изменений", () => {
    expect(aiModelId("claude-sonnet-5", {})).toBe("claude-sonnet-5");
  });
  it("bedrock — профиль ЕС перед именем модели", () => {
    expect(aiModelId("claude-sonnet-5", { AI_PROVIDER: "bedrock" })).toBe("eu.anthropic.claude-sonnet-5");
    expect(aiModelId("claude-opus-4-8", { AI_PROVIDER: "bedrock" })).toBe("eu.anthropic.claude-opus-4-8");
    expect(aiModelId("claude-sonnet-4-6", { AI_PROVIDER: "bedrock" })).toBe("eu.anthropic.claude-sonnet-4-6");
  });
  // У двух моделей имя в Bedrock длиннее короткого: без таблицы запрос падает «model identifier is invalid».
  it("bedrock — модели с другим именем в Bedrock", () => {
    expect(aiModelId("claude-haiku-4-5", { AI_PROVIDER: "bedrock" })).toBe(
      "eu.anthropic.claude-haiku-4-5-20251001-v1:0",
    );
    expect(aiModelId("claude-opus-4-6", { AI_PROVIDER: "bedrock" })).toBe("eu.anthropic.claude-opus-4-6-v1");
  });
  it("bedrock — профиль не настраивается из env", () => {
    expect(aiModelId("claude-opus-4-8", { AI_PROVIDER: "bedrock", AI_BEDROCK_MODEL_PREFIX: "global.anthropic." })).toBe(
      "eu.anthropic.claude-opus-4-8",
    );
  });
  it("bedrock — полный идентификатор не префиксуется дважды", () => {
    expect(aiModelId("eu.anthropic.claude-sonnet-5", { AI_PROVIDER: "bedrock" })).toBe(
      "eu.anthropic.claude-sonnet-5",
    );
  });
  it("bedrock — идентификатор вне профиля ЕС — ошибка, а не вызов", () => {
    for (const id of ["global.anthropic.claude-sonnet-5", "us.anthropic.claude-sonnet-5", "anthropic.claude-sonnet-5"]) {
      expect(() => aiModelId(id, { AI_PROVIDER: "bedrock" })).toThrow(/вне профиля ЕС/);
    }
  });
});

describe("aiConfigured", () => {
  it("anthropic — нужен ключ", () => {
    expect(aiConfigured("sk", {})).toBe(true);
    expect(aiConfigured(null, {})).toBe(false);
    expect(aiConfigured("", {})).toBe(false);
  });
  it("bedrock — решает ключ IAM под своими именами, ключ Anthropic не учитывается", () => {
    expect(aiConfigured(null, { AI_PROVIDER: "bedrock", ...AWS })).toBe(true);
    expect(aiConfigured("sk", { AI_PROVIDER: "bedrock" })).toBe(false);
    expect(aiConfigured(null, { AI_PROVIDER: "bedrock", AI_BEDROCK_ACCESS_KEY_ID: "AKIA" })).toBe(false);
  });
  // Стандартные AWS_* на Vercel может выставить сама платформа — это не наш аккаунт.
  it("bedrock — стандартные AWS_* из окружения ключом не считаются", () => {
    expect(
      aiConfigured(null, { AI_PROVIDER: "bedrock", AWS_ACCESS_KEY_ID: "AKIA", AWS_SECRET_ACCESS_KEY: "secret" }),
    ).toBe(false);
    expect(aiConfigured(null, { AI_PROVIDER: "bedrock", AWS_BEARER_TOKEN_BEDROCK: "tok" })).toBe(false);
  });
});

describe("bedrockRegion", () => {
  it("Франкфурт по умолчанию, иначе из env", () => {
    expect(bedrockRegion({})).toBe("eu-central-1");
    expect(bedrockRegion({ AI_BEDROCK_REGION: "eu-west-1" })).toBe("eu-west-1");
  });
});

describe("фабрика и ключи организаций", () => {
  it("bedrock: ключ организации не читается, клиент без ключа создаётся", async () => {
    vi.stubEnv("AI_PROVIDER", "bedrock");
    vi.stubEnv("AI_BEDROCK_ACCESS_KEY_ID", "AKIA");
    vi.stubEnv("AI_BEDROCK_SECRET_ACCESS_KEY", "secret");
    try {
      const secrets = await import("@/lib/platform/secrets");
      const { aiOrgKey, aiPlatformKey, aiOrgConfigured, createOrgAiClient } = await import("./client");
      expect(await aiOrgKey("org")).toBeNull();
      expect(await aiPlatformKey()).toBeNull();
      expect(await aiOrgConfigured("org")).toBe(true);
      expect(secrets.getOrgSecret).not.toHaveBeenCalled();
      const client = await createOrgAiClient("org");
      expect(client.constructor.name).toBe("AnthropicBedrock");
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it("bedrock без ключа IAM: «не настроен», клиент из окружения не создаётся", async () => {
    vi.stubEnv("AI_PROVIDER", "bedrock");
    vi.stubEnv("AWS_ACCESS_KEY_ID", "AKIA");
    vi.stubEnv("AWS_SECRET_ACCESS_KEY", "secret");
    try {
      const { aiOrgStatus, createOrgAiClient, createPlatformAiClient } = await import("./client");
      expect(await aiOrgStatus("org")).toBe("unconfigured");
      await expect(createOrgAiClient("org")).rejects.toMatchObject({ code: "not_configured" });
      await expect(createPlatformAiClient()).rejects.toMatchObject({ code: "not_configured" });
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it("anthropic: клиент фирмы — на её ключе", async () => {
    vi.stubEnv("AI_PROVIDER", "");
    try {
      const { createOrgAiClient } = await import("./client");
      expect((await createOrgAiClient("org")).constructor.name).toBe("Anthropic");
    } finally {
      vi.unstubAllEnvs();
    }
  });
  // Один ключ на фирму (02.11): локация берёт ключ головной фирмы, не свой и не общий —
  // под депо D37 ключ фирмы не находился, и все ИИ-функции падали на общий (прод).
  it("локация — на ключе своей фирмы; фирма без ключа и её депо — на общем", async () => {
    vi.stubEnv("AI_PROVIDER", "");
    try {
      const secrets = await import("@/lib/platform/secrets");
      const { aiOrgKey } = await import("./client");
      expect(await aiOrgKey("org")).toBe("sk-org");
      expect(await aiOrgKey("depotOn")).toBe("sk-org");
      expect(secrets.getOrgSecret).toHaveBeenLastCalledWith("org", "ANTHROPIC_API_KEY");
      expect(await aiOrgKey("noKey")).toBe("sk-platform");
      expect(await aiOrgKey("depotOfNoKey")).toBe("sk-platform");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("выключатель ИИ фирмы (216, BetrVG §87)", () => {
  it("выключен у фирмы — клиента нет ни в одном режиме", async () => {
    const { createOrgAiClient, aiOrgStatus } = await import("./client");
    for (const provider of ["", "bedrock"]) {
      vi.stubEnv("AI_PROVIDER", provider);
      vi.stubEnv("AI_BEDROCK_ACCESS_KEY_ID", "AKIA");
      vi.stubEnv("AI_BEDROCK_SECRET_ACCESS_KEY", "secret");
      try {
        expect(await aiOrgStatus("off")).toBe("off");
        await expect(createOrgAiClient("off")).rejects.toMatchObject({ code: "ai_disabled" });
      } finally {
        vi.unstubAllEnvs();
      }
    }
  });
  it("локация следует за компанией: компания выключила — депо тоже", async () => {
    const { aiOrgEnabled } = await import("./client");
    expect(await aiOrgEnabled("depotOfOff")).toBe(false);
    expect(await aiOrgEnabled("depotOn")).toBe(true);
  });
  it("фирму не прочитали — считаем выключенной", async () => {
    const { aiOrgEnabled } = await import("./client");
    expect(await aiOrgEnabled("unknown")).toBe(false);
  });
});

describe("noThinking", () => {
  it("выключает размышление у моделей, где оно включено по умолчанию", () => {
    expect(noThinking("claude-haiku-5-5")).toEqual({ thinking: { type: "disabled" } });
    expect(noThinking("claude-opus-5")).toEqual({ thinking: { type: "disabled" } });
  });

  it("старым моделям поле thinking не шлёт", () => {
    for (const m of ["claude-haiku-4-5", "claude-sonnet-4-6", "claude-sonnet-5", "claude-opus-4-8"]) {
      expect(noThinking(m)).toEqual({});
    }
  });
});
