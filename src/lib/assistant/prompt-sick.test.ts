// Аккаунт платформы видит людей без больничных (038/111): без оговорки модель
// говорила бы «никто не болен» (/qa 03.10).
import { describe, expect, it } from "vitest";
import { systemPrompt } from "./prompt";

const base = { locale: "ru", orgName: "Firma", userName: "U", today: "2026-10-03", dataCatalog: "" };

describe("systemPrompt — больничные у аккаунта платформы", () => {
  it("аккаунту платформы прямо сказано, что больничные закрыты", () => {
    expect(systemPrompt({ ...base, mode: "full", sickHidden: true })).toMatch(/БОЛЬНИЧНЫЕ ТЕБЕ ЗАКРЫТЫ/);
  });
  it("обычному человеку оговорки нет", () => {
    expect(systemPrompt({ ...base, mode: "full", sickHidden: false })).not.toMatch(/БОЛЬНИЧНЫЕ ТЕБЕ ЗАКРЫТЫ/);
  });
});
