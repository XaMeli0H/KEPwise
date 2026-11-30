import { afterEach, describe, expect, it, vi } from "vitest";
import { isOurStorageUrl } from "./origin";

afterEach(() => vi.unstubAllEnvs());

describe("isOurStorageUrl", () => {
  it("без адреса Supabase в окружении — нет", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    expect(isOurStorageUrl("https://x.supabase.co/storage/v1/object/sign/a.pdf")).toBe(false);
  });
  it("тот же путь на чужом адресе — нет", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://x.supabase.co");
    expect(isOurStorageUrl("https://evil.example/storage/v1/object/sign/a.pdf")).toBe(false);
  });
  it("путь Storage не с начала пути (функция, прокси на нашем адресе) — нет (QA S3)", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://x.supabase.co");
    expect(isOurStorageUrl("https://x.supabase.co/functions/v1/proxy/storage/v1/object/sign/a.pdf")).toBe(false);
    expect(isOurStorageUrl("https://x.supabase.co/rest/v1/x?next=/storage/v1/object/sign/a.pdf")).toBe(false);
  });
  it("наш адрес и путь Storage — да; наш адрес без пути Storage — нет", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://x.supabase.co");
    expect(isOurStorageUrl(new URL("https://x.supabase.co/storage/v1/object/sign/a.pdf?t=1"))).toBe(true);
    expect(isOurStorageUrl("https://x.supabase.co/rest/v1/a")).toBe(false);
  });
});
