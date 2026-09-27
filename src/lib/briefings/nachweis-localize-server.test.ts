import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/i18n/deepl", () => ({
  translateTextsTo: vi.fn(async (texts: string[]) => ({
    texts: texts.map((s) => (s ? `DE:${s}` : s)),
    translated: texts.some(Boolean),
  })),
}));

import { t } from "@/lib/i18n/messages";
import { localizeNachweis } from "./nachweis-localize-server";
import type { NachweisData } from "./export-server";

function data(over: Partial<NachweisData["briefing"]> = {}): NachweisData {
  return {
    company: "Firma",
    briefing: {
      id: "b1", category: "gesamtunterweisung", title: t("ru", "briefingCatGesamtunterweisung"),
      content_summary: t("ru", "briefingPresetGesamtContent"), briefing_date: "2026-09-27", duration_minutes: null,
      instructor_name: "Sorin Lupu", instructor_role: "Бригадир", job_roles: ["driver"], hire_employee_id: null,
      material_name: null, delivery_mode: "in_person", comprehension_checked: true, comprehension_note: "",
      questions_logged: true, status: "closed", closed_at: null, annulled_at: null, annul_reason: null,
      ...over,
    },
    participants: [
      { id: "p1", employee_name: "A", employee_code: null, job_role: "driver", status: "absent", signed_at: null,
        confirm_locale: null, cycle_months: 12, absent_reason: "Болел", void_reason: null, signatureKey: null },
    ],
    seal: { exportId: "x", current: null, sealed: null },
    generatedAt: "2026-09-28T10:00:00Z",
    timeZone: "Europe/Berlin",
  } as NachweisData;
}

describe("Nachweis на языке документа", () => {
  it("стандартные название и содержание — по словарю, ручное — машиной, пометка стоит", async () => {
    const out = await localizeNachweis(data(), "de");
    expect(out.briefing.title).toBe(t("de", "briefingCatGesamtunterweisung"));
    expect(out.briefing.content_summary).toBe(t("de", "briefingPresetGesamtContent"));
    expect(out.briefing.instructor_role).toBe("DE:Бригадир");
    expect(out.participants[0].absent_reason).toBe("DE:Болел");
    expect(out.machineTranslated).toBe(true);
  });
  it("своё название уходит в машину", async () => {
    const out = await localizeNachweis(data({ title: "Инструктаж по сканеру" }), "de");
    expect(out.briefing.title).toBe("DE:Инструктаж по сканеру");
  });
});
