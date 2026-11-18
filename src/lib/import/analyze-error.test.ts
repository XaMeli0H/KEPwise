// Код отказа /api/import/analyze → ключ текста мастера импорта. C8 (ревью Batch A,
// 08.10): во «Все локации» маршрут отвечает allLocPickToEdit — мастер показывает
// «выбери локацию», а не общее «Не удалось».
import { describe, expect, it } from "vitest";
import { messages } from "@/lib/i18n/messages";
import { importAnalyzeErrorKey } from "./analyze-error";

describe("importAnalyzeErrorKey", () => {
  it("«Все локации» — текст «выбери локацию»", () => {
    expect(importAnalyzeErrorKey("allLocPickToEdit")).toBe("allLocPickToEdit");
  });
  it("прежние коды — прежние тексты; неизвестное — importFailed", () => {
    expect(importAnalyzeErrorKey("not_configured")).toBe("importNotConfigured");
    expect(importAnalyzeErrorKey("too_large")).toBe("importUnsupported");
    expect(importAnalyzeErrorKey("import_archive_failed")).toBe("invImpArchiveFailed");
    expect(importAnalyzeErrorKey("forbidden")).toBe("errNoRightsHere");
    expect(importAnalyzeErrorKey("subscription_read_only")).toBe("billingReadOnlyBanner");
    expect(importAnalyzeErrorKey(undefined)).toBe("importFailed");
  });
  it("все ключи есть в словаре", () => {
    for (const code of ["allLocPickToEdit", "not_configured", "ai_disabled", "unsupported", "ai_limit_reached", "preview_failed", "import_archive_failed", "forbidden", "subscription_read_only", "x"]) {
      expect(messages.ru).toHaveProperty(importAnalyzeErrorKey(code));
    }
  });
});
