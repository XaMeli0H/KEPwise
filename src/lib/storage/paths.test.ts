import { describe, expect, it } from "vitest";
import { STORAGE_BUCKETS, buildStoragePath } from "./paths";

describe("buildStoragePath", () => {
  const org = "11111111-1111-1111-1111-111111111111";
  const entity = "22222222-2222-2222-2222-222222222222";

  it("puts organization id first so RLS (foldername[1]) matches", () => {
    const path = buildStoragePath(org, entity, "photo.jpg");
    expect(path).toBe(`${org}/${entity}/photo.jpg`);
    expect(path.split("/")[0]).toBe(org);
  });

  it("sanitizes unsafe characters but keeps the extension", () => {
    expect(buildStoragePath(org, entity, "Schaden Bild (1).png")).toBe(
      `${org}/${entity}/Schaden_Bild__1_.png`,
    );
  });

  it("never produces an empty filename segment", () => {
    const segments = buildStoragePath(org, entity, "@#!%").split("/");
    expect(segments[2].length).toBeGreaterThan(0);
  });
});

describe("STORAGE_BUCKETS", () => {
  it("exposes the private buckets", () => {
    // Все бакеты приватные: публичным не должен становиться ни один — в них
    // лежат фотографии повреждений, документы и присланные клиентом файлы.
    expect(Object.values(STORAGE_BUCKETS)).toEqual([
      "vehicle-photos",
      "damage-photos",
      "documents",
      "invoices",
      "imports",
      "signatures",
      "chat",
    ]);
  });
});
