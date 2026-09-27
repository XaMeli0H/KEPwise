// Отпечаток ведомости (спек § 16): одна и та же ведомость — одна строка;
// любая правка подписи, строки, файла или поля записи — другая.
import { describe, expect, it } from "vitest";
import { sealFilePaths, sealPayload, type SealBriefing, type SealParticipant } from "./seal";

const b: SealBriefing = {
  id: "b1", organization_id: "o1", category: "datenschutz", title: "DS", content_summary: "", briefing_date: "2026-09-01",
  duration_minutes: null, instructor_name: "Anna", instructor_role: "", job_roles: ["office", "driver"],
  hire_employee_id: null, participant_mode: "roles", variant: "", delivery_mode: "praesenz",
  comprehension_checked: false, comprehension_note: "", questions_logged: false,
  closed_at: "2026-09-01T10:00:00.123456+00:00", closed_by: "u1", held_at: null,
  instructor_signature_path: null, instructor_signed_at: null, created_by: "u1",
};
const p1: SealParticipant = {
  id: "p1", employee_id: "e1", job_role: "office", cycle_months: 12, status: "signed", signer_name: "Ivan",
  signature_path: "o1/briefing/b1/p1-1.png", signed_at: "2026-09-01T09:00:00Z", confirm_locale: "ru",
  absent_reason: null, void_reason: null,
};
const p2: SealParticipant = { ...p1, id: "p2", employee_id: "e2", signature_path: "o1/briefing/b1/p2-1.png" };
const files = { "o1/briefing/b1/p1-1.png": "a".repeat(64), "o1/briefing/b1/p2-1.png": "b".repeat(64) };

describe("sealPayload", () => {
  it("детерминирован: порядок строк и должностей, формат времени не влияют", () => {
    const x = sealPayload(b, [p1, p2], files);
    const y = sealPayload({ ...b, job_roles: ["driver", "office"], closed_at: "2026-09-01T10:00:00.123Z" }, [p2, p1], files);
    expect(x).toBe(y);
  });
  it("правка подписи, файла, строки или поля записи меняет отпечаток", () => {
    const base = sealPayload(b, [p1, p2], files);
    expect(sealPayload(b, [{ ...p1, signed_at: "2026-09-02T09:00:00Z" }, p2], files)).not.toBe(base);
    expect(sealPayload(b, [p1, p2], { ...files, "o1/briefing/b1/p1-1.png": "c".repeat(64) })).not.toBe(base);
    expect(sealPayload(b, [p1], files)).not.toBe(base);
    expect(sealPayload({ ...b, title: "DS2" }, [p1, p2], files)).not.toBe(base);
    expect(sealPayload(b, [p1, p2], { "o1/briefing/b1/p2-1.png": "b".repeat(64) })).not.toBe(base); // файла нет
  });
  it("аннулирование (статус) и догруженный материал отпечаток не меняют — это законные правки", () => {
    const withExtra = { ...b, status: "annulled", material_path: "x" } as SealBriefing;
    expect(sealPayload(withExtra, [p1, p2], files)).toBe(sealPayload(b, [p1, p2], files));
  });
  // Стыки 28.09, п. 4: удаление учётной записи автора обнуляет `created_by`
  // каскадом (on delete set null). Отпечаток при этом не должен «ломаться».
  it("обнуление автора при удалении аккаунта отпечаток не меняет", () => {
    const base = sealPayload(b, [p1, p2], files);
    expect(sealPayload({ ...b, created_by: null }, [p1, p2], files)).toBe(base);
    expect(sealPayload({ ...b, closed_by: null }, [p1, p2], files)).toBe(base);
    expect(sealPayload(b, [{ ...p1, voided_by: null }, p2], files)).toBe(sealPayload(b, [{ ...p1, voided_by: "u9" }, p2], files));
    expect(base).not.toContain('"u1"');
  });
  it("файлы отпечатка: подписи и подпись проводившего, без повторов", () => {
    const sheet = { ...p2, signature_path: p1.signature_path };
    expect(sealFilePaths({ ...b, instructor_signature_path: "o1/briefing/b1/instructor-1.png" }, [p1, sheet])).toEqual([
      "o1/briefing/b1/instructor-1.png",
      "o1/briefing/b1/p1-1.png",
    ]);
  });
});
