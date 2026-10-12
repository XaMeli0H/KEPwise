// Слова состояния курьера — одни на «День», форму и список заметок месяца.
import { describe, expect, it } from "vitest";
import { interpolate } from "@/lib/i18n/interpolate";
import { messagesFor } from "@/lib/i18n/messages";
import type { CourierState } from "./courier";
import { courierStateWords } from "./courier-words";

const ru = messagesFor("ru");
const t = (key: string) => ru[key] ?? key;
const tf = (key: string, params: Record<string, string | number>) => interpolate(t(key), params);
const words = (s: CourierState) => courierStateWords(s, t, tf);
const T = (n: string) => ({ tour_id: `t${n}`, tour_number: n });
const absent = (reason: "vacation" | "unpaid" | "sick" | "other"): CourierState => ({
  kind: "absent",
  absence: { reason, starts_on: "2026-10-12", ends_on: "2026-10-15" },
});

describe("courierStateWords", () => {
  it("ведёт тур; два тура — через « + », как в «Дне» и в спеке § 3.2", () => {
    expect(words({ kind: "drives", tours: [T("07")] })).toBe("тур 07, ведёт");
    expect(words({ kind: "drives", tours: [T("07"), T("09")] })).toBe("тур 07 + 09, ведёт");
  });

  it("едет с водителем: с туром, с двумя, без тура — без висящего «тур »", () => {
    expect(words({ kind: "rides_with", driver_name: "Kaya", tours: [T("07")] })).toBe("едет с Kaya, тур 07");
    expect(words({ kind: "rides_with", driver_name: "Kaya", tours: [T("07"), T("09")] })).toBe("едет с Kaya, тур 07 + 09");
    expect(words({ kind: "rides_with", driver_name: "Kaya", tours: [] })).toBe(interpolate(ru.tpInternWith, { name: "Kaya" }));
    expect(words({ kind: "rides_with", driver_name: "Kaya", tours: [] })).toBe("едет с Kaya");
  });

  it("помогает на туре, своё депо, другое место, Frei", () => {
    expect(words({ kind: "tour_help", tour_id: "t12", tour_number: "12", no_driver: false })).toBe("тур 12, поддержка");
    expect(words({ kind: "own_depot" })).toBe(ru.cdOwnDepot);
    expect(words({ kind: "other_place", label: "Depot Köln", custom: false })).toBe("Depot Köln");
    expect(words({ kind: "frei" })).toBe(ru.cdFrei);
  });

  it("отсутствие — причина одним словом; срок («· до …») дописывает экран дня", () => {
    expect(words(absent("vacation"))).toBe(ru.tpAbsVacation);
    expect(words(absent("unpaid"))).toBe(ru.tpAbsUnpaid);
    expect(words(absent("sick"))).toBe(ru.tpAbsSick);
    expect(words(absent("other"))).toBe(ru.tpAbsOther);
  });

  it("не распределён и вне фирмы — пусто", () => {
    expect(words({ kind: "unassigned" })).toBe("");
    expect(words({ kind: "outside" })).toBe("");
  });
});

describe("одна функция на страницу и на экран", () => {
  it("страница и форма не держат своих копий подписей", async () => {
    const { readFileSync } = await import("node:fs");
    const page = readFileSync("src/app/(app)/tourenplanung/page.tsx", "utf8");
    const sheet = readFileSync("src/components/tourenplanung/courier-sheet.tsx", "utf8");
    for (const src of [page, sheet]) {
      expect(src).toContain("courierStateWords(");
      // Ключи состояний живут только в общей функции.
      expect(src).not.toMatch(/"cdDrives"|"cdRidesWith"/);
    }
  });
});
