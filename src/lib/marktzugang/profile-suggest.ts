// src/lib/marktzugang/profile-suggest.ts — подсказки для пустых полей «Данных
// фирмы» из подтверждённых документов (прогон BRO, этап 7: «PQ_CERT — данные в
// профиль»). Только подсказка, не запись: ИИ путает цифры (KEP010.62209
// прочитан как …52209), поэтому значение вписывает человек, сверив со сканом.
// Непустое поле не подсказываем — расхождение там ловят правила C.

export type SuggestDoc = { status: string; doc_type: string; issued_on: string | null; extracted: unknown };

export type ProfileSuggestField = "legal_name" | "pq_reg_nr" | "ihk_ident" | "hr_number" | "betriebsnummer";

type Source = { types: readonly string[]; key: "addressee_name" | "reference_number" | "register_number" | "betriebsnummer"; valid?: (v: string) => boolean };

const SOURCES: Record<ProfileSuggestField, Source> = {
  legal_name: { types: ["PQ_CERT", "HRA", "IHK"], key: "addressee_name" },
  pq_reg_nr: { types: ["PQ_CERT"], key: "reference_number" },
  ihk_ident: { types: ["IHK"], key: "reference_number" },
  hr_number: { types: ["HRA", "IHK"], key: "register_number", valid: (v) => /\bHR[AB]\b/i.test(v) || /^\d+$/.test(v) },
  betriebsnummer: { types: ["UB_KK"], key: "betriebsnummer", valid: (v) => /^\d{8}$/.test(v) },
};

/** Подсказка по каждому пустому полю: значение из самого свежего подтверждённого документа. */
export function profileSuggestions(
  docs: readonly SuggestDoc[],
  profile: Partial<Record<ProfileSuggestField, string | null>> | null,
): Partial<Record<ProfileSuggestField, string>> {
  const ok = docs.filter((d) => d.status === "ok").sort((a, b) => (b.issued_on ?? "").localeCompare(a.issued_on ?? ""));
  const out: Partial<Record<ProfileSuggestField, string>> = {};
  for (const [field, src] of Object.entries(SOURCES) as [ProfileSuggestField, Source][]) {
    if ((profile?.[field] ?? "").trim()) continue;
    for (const d of ok) {
      if (!src.types.includes(d.doc_type)) continue;
      const raw = (d.extracted as Record<string, unknown> | null)?.[src.key];
      const v = typeof raw === "string" ? raw.trim() : "";
      if (v && (!src.valid || src.valid(v))) {
        out[field] = v;
        break;
      }
    }
  }
  return out;
}
