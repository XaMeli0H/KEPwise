# PQ-KEP v2 · Этап 2 «Реестр справок (Nachweise) + напоминания» — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Реестр 10 Nachweise фирмы на `/pqkep/documents` (загрузка PDF/сканов, циклы обновления, статусы, история версий) + напоминания об истечении в общей ленте с новой категорией ответственности `compliance`.

**Architecture:** Таблица `pq_documents` уже существует (миграция 070) — новых миграций НЕ нужно (только вопрос: `compliance` в `ResponsibilityCategory` — это чисто TS-тип, таблица `org_responsibilities.category` хранит text без check-констрейнта на категории — проверить at Task 4; если check есть, потребуется мини-миграция 071). Чистая логика циклов — `src/lib/pqkep/nachweise.ts` (TDD). Upload — серверный, по образцу `employee-photo.ts`, в бакет `documents` под `<org_id>/pq/…`. Спека: `docs/superpowers/specs/2026-07-20-pqkep-v2-design.md` §3.3, §3.7.

**Tech Stack:** Next.js RSC + server actions (File в FormData), Supabase Storage (`src/lib/storage/client.ts`: `uploadToBucket`, `getSignedUrls`; `src/lib/storage/paths.ts`: `STORAGE_BUCKETS`, конвенция «orgId — первый сегмент пути»), Vitest.

**Конвенции исполнителю:** коммиты локальные БЕЗ push, сообщение заканчивать
`Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`; i18n только через
`npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`; после правок:
`npx tsc --noEmit && npm run lint && npm run test:run`.

---

### Task 1: Чистая логика циклов — `nachweise.ts` (TDD)

**Files:**
- Create: `src/lib/pqkep/nachweise.ts`
- Test: `src/lib/pqkep/nachweise.test.ts`

- [ ] **Step 1: Падающие тесты**

```ts
// src/lib/pqkep/nachweise.test.ts
import { describe, expect, it } from "vitest";
import {
  NACHWEIS_RULES,
  addMonthsClamped,
  isGueterkraftRequired,
  nachweisStatus,
  nachweisValidUntil,
} from "./nachweise";
import type { PqDocumentType } from "@/types/database";

const doc = (over: Partial<{ doc_type: PqDocumentType; issued_on: string; valid_until: string | null }>) => ({
  doc_type: "handelsregister" as PqDocumentType,
  issued_on: "2026-01-15",
  valid_until: null,
  ...over,
});

describe("addMonthsClamped", () => {
  it("обычный сдвиг", () => expect(addMonthsClamped("2026-01-15", 3)).toBe("2026-04-15"));
  it("клампит день на короткий месяц", () => expect(addMonthsClamped("2026-11-30", 3)).toBe("2027-02-28"));
  it("високосный февраль", () => expect(addMonthsClamped("2023-11-30", 3)).toBe("2024-02-29"));
  it("переход года", () => expect(addMonthsClamped("2026-10-01", 12)).toBe("2027-10-01"));
});

describe("nachweisValidUntil", () => {
  it("quarterly: issued + 3 месяца (Krankenkasse)", () => {
    expect(nachweisValidUntil(doc({ doc_type: "krankenkasse", issued_on: "2026-05-05" }))).toBe("2026-08-05");
  });
  it("yearly: issued + 12 месяцев", () => {
    expect(nachweisValidUntil(doc({ doc_type: "ihk", issued_on: "2026-02-03" }))).toBe("2027-02-03");
  });
  it("until_expiry: берёт valid_until", () => {
    expect(nachweisValidUntil(doc({ doc_type: "bg_verkehr", valid_until: "2026-12-31" }))).toBe("2026-12-31");
  });
  it("until_expiry без даты: null (бессрочно-неизвестно)", () => {
    expect(nachweisValidUntil(doc({ doc_type: "gueterkraft_lizenz", valid_until: null }))).toBeNull();
  });
  it("on_change: null", () => {
    expect(nachweisValidUntil(doc({ doc_type: "gewerbeanmeldung" }))).toBeNull();
  });
});

describe("nachweisStatus", () => {
  it("нет записи и не требуется → not_required", () => {
    expect(nachweisStatus(null, "2026-07-21", false)).toBe("not_required");
  });
  it("нет записи, требуется → missing", () => {
    expect(nachweisStatus(null, "2026-07-21", true)).toBe("missing");
  });
  it("свежая yearly → ok", () => {
    expect(nachweisStatus(doc({ doc_type: "ihk", issued_on: "2026-07-01" }), "2026-07-21", true)).toBe("ok");
  });
  it("krankenkasse за 10 дней до конца квартала → expiring (warn 14)", () => {
    // issued 2026-05-01 → до 2026-08-01; today 2026-07-22 → 10 дней
    expect(nachweisStatus(doc({ doc_type: "krankenkasse", issued_on: "2026-05-01" }), "2026-07-22", true)).toBe("expiring");
  });
  it("ihk за 10 дней до годовщины → expiring (warn 30)", () => {
    expect(nachweisStatus(doc({ doc_type: "ihk", issued_on: "2025-08-01" }), "2026-07-22", true)).toBe("expiring");
  });
  it("просроченная yearly → expired", () => {
    expect(nachweisStatus(doc({ doc_type: "finanzamt", issued_on: "2025-06-01" }), "2026-07-21", true)).toBe("expired");
  });
  it("on_change всегда ok при наличии записи", () => {
    expect(nachweisStatus(doc({ doc_type: "bnetza", issued_on: "2020-01-01" }), "2026-07-21", true)).toBe("ok");
  });
  it("until_expiry без даты ok", () => {
    expect(nachweisStatus(doc({ doc_type: "bg_verkehr", valid_until: null }), "2026-07-21", true)).toBe("ok");
  });
});

describe("isGueterkraftRequired", () => {
  it("true при N2 или N3", () => {
    expect(isGueterkraftRequired(["N1", "N2"])).toBe(true);
    expect(isGueterkraftRequired(["N3"])).toBe(true);
  });
  it("false для парка ≤3,5т", () => {
    expect(isGueterkraftRequired(["N1", "M1", "other"])).toBe(false);
    expect(isGueterkraftRequired([])).toBe(false);
  });
});

describe("NACHWEIS_RULES", () => {
  it("покрывает все 10 типов", () => {
    expect(Object.keys(NACHWEIS_RULES).sort()).toEqual(
      ["bg_verkehr", "bnetza", "eigenerklaerungen", "finanzamt", "gewerbeanmeldung",
       "gueterkraft_lizenz", "gzr", "handelsregister", "ihk", "krankenkasse"].sort(),
    );
  });
});
```

- [ ] **Step 2:** `npx vitest run src/lib/pqkep/nachweise.test.ts` — FAIL (нет модуля).

- [ ] **Step 3: Реализация**

```ts
// src/lib/pqkep/nachweise.ts — правила обновления Nachweise (Grundlagen 4.1). No I/O.
import type { PqDocumentType, VehicleClass } from "@/types/database";

export type NachweisCycle = "quarterly" | "yearly" | "on_change" | "until_expiry";
export type NachweisStatus = "ok" | "expiring" | "expired" | "missing" | "not_required";

// Record<PqDocumentType, …> — компилятор требует все 10 типов (см. CATEGORY_SET в headcount.ts).
export const NACHWEIS_RULES: Record<PqDocumentType, { cycle: NachweisCycle; warnDays: number }> = {
  handelsregister: { cycle: "yearly", warnDays: 30 },
  gewerbeanmeldung: { cycle: "on_change", warnDays: 30 },
  bnetza: { cycle: "on_change", warnDays: 30 },
  ihk: { cycle: "yearly", warnDays: 30 },
  finanzamt: { cycle: "yearly", warnDays: 30 },
  krankenkasse: { cycle: "quarterly", warnDays: 14 }, // каждые 3 месяца!
  bg_verkehr: { cycle: "until_expiry", warnDays: 30 },
  gzr: { cycle: "yearly", warnDays: 30 },
  eigenerklaerungen: { cycle: "yearly", warnDays: 30 },
  gueterkraft_lizenz: { cycle: "until_expiry", warnDays: 30 }, // нужна только при N2/N3
};

/** issued + months, день клампится к последнему дню месяца (30.11 + 3 мес = 28/29.02). */
export function addMonthsClamped(dateIso: string, months: number): string {
  const [y, m, d] = dateIso.split("-").map(Number);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = total % 12; // 0-11
  const lastDay = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  const nd = Math.min(d, lastDay);
  return `${ny}-${String(nm + 1).padStart(2, "0")}-${String(nd).padStart(2, "0")}`;
}

type NachweisDoc = { doc_type: PqDocumentType; issued_on: string; valid_until: string | null };

/** Дата, до которой справка действительна; null = срока нет (on_change / неизвестен). */
export function nachweisValidUntil(doc: NachweisDoc): string | null {
  const rule = NACHWEIS_RULES[doc.doc_type];
  switch (rule.cycle) {
    case "quarterly":
      return addMonthsClamped(doc.issued_on, 3);
    case "yearly":
      return addMonthsClamped(doc.issued_on, 12);
    case "until_expiry":
      return doc.valid_until;
    case "on_change":
      return null;
  }
}

function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 86_400_000);
}

export function nachweisStatus(
  latest: NachweisDoc | null,
  today: string,
  required: boolean,
): NachweisStatus {
  if (!required) return "not_required";
  if (!latest) return "missing";
  const until = nachweisValidUntil(latest);
  if (until === null) return "ok";
  const days = daysBetween(today, until);
  if (days < 0) return "expired";
  if (days <= NACHWEIS_RULES[latest.doc_type].warnDays) return "expiring";
  return "ok";
}

/** Güterkraftverkehrslizenz обязательна, если в активном парке есть авто >3,5т (N2/N3). */
export function isGueterkraftRequired(activeClasses: VehicleClass[]): boolean {
  return activeClasses.some((c) => c === "N2" || c === "N3");
}
```

- [ ] **Step 4:** тесты PASS (все), `npx tsc --noEmit` чисто, `npm run test:run` зелёный.
- [ ] **Step 5: Commit** — `git add src/lib/pqkep/nachweise.ts src/lib/pqkep/nachweise.test.ts`, сообщение: `feat(pqkep): правила циклов Nachweise (чистая логика + тесты)`.

---

### Task 2: i18n-ключи этапа 2

**Files:** `src/lib/i18n/messages.ts` (только через скрипт)

- [ ] **Step 1: Имена справок** — немецкие юр. термины, одинаковые во всех 6 локалях (конвенция «Ausweis не переводится»):

```bash
npm run i18n:add -- pqDocHandelsregister "Handelsregisterauszug" "Handelsregisterauszug" "Handelsregisterauszug" "Handelsregisterauszug" "Handelsregisterauszug" "Handelsregisterauszug"
npm run i18n:add -- pqDocGewerbeanmeldung "Gewerbeanmeldung" "Gewerbeanmeldung" "Gewerbeanmeldung" "Gewerbeanmeldung" "Gewerbeanmeldung" "Gewerbeanmeldung"
npm run i18n:add -- pqDocBnetza "Anbieterverzeichnis Bundesnetzagentur" "Anbieterverzeichnis Bundesnetzagentur" "Anbieterverzeichnis Bundesnetzagentur" "Anbieterverzeichnis Bundesnetzagentur" "Anbieterverzeichnis Bundesnetzagentur" "Anbieterverzeichnis Bundesnetzagentur"
npm run i18n:add -- pqDocIhk "IHK-Mitgliedsbescheinigung" "IHK-Mitgliedsbescheinigung" "IHK-Mitgliedsbescheinigung" "IHK-Mitgliedsbescheinigung" "IHK-Mitgliedsbescheinigung" "IHK-Mitgliedsbescheinigung"
npm run i18n:add -- pqDocFinanzamt "Bescheinigung in Steuersachen (Finanzamt)" "Bescheinigung in Steuersachen (Finanzamt)" "Bescheinigung in Steuersachen (Finanzamt)" "Bescheinigung in Steuersachen (Finanzamt)" "Bescheinigung in Steuersachen (Finanzamt)" "Bescheinigung in Steuersachen (Finanzamt)"
npm run i18n:add -- pqDocKrankenkasse "UB der Krankenkasse" "UB der Krankenkasse" "UB der Krankenkasse" "UB der Krankenkasse" "UB der Krankenkasse" "UB der Krankenkasse"
npm run i18n:add -- pqDocBgVerkehr "Qualifizierte UB der BG Verkehr" "Qualifizierte UB der BG Verkehr" "Qualifizierte UB der BG Verkehr" "Qualifizierte UB der BG Verkehr" "Qualifizierte UB der BG Verkehr" "Qualifizierte UB der BG Verkehr"
npm run i18n:add -- pqDocGzr "Auszug Gewerbezentralregister" "Auszug Gewerbezentralregister" "Auszug Gewerbezentralregister" "Auszug Gewerbezentralregister" "Auszug Gewerbezentralregister" "Auszug Gewerbezentralregister"
npm run i18n:add -- pqDocEigenerklaerungen "Eigenerklärungen (unterzeichnet)" "Eigenerklärungen (подписанные)" "Eigenerklärungen (semnate)" "Eigenerklärungen (signed)" "Eigenerklärungen (imzalı)" "Eigenerklärungen (podpisane)"
npm run i18n:add -- pqDocGueterkraft "Güterkraftverkehrslizenz" "Güterkraftverkehrslizenz" "Güterkraftverkehrslizenz" "Güterkraftverkehrslizenz" "Güterkraftverkehrslizenz" "Güterkraftverkehrslizenz"
```

- [ ] **Step 2: Циклы, статусы, страница, напоминания**

```bash
npm run i18n:add -- pqCycleQuarterly "alle 3 Monate" "каждые 3 месяца" "la fiecare 3 luni" "every 3 months" "her 3 ayda bir" "co 3 miesiące"
npm run i18n:add -- pqCycleYearly "jährlich" "ежегодно" "anual" "yearly" "yıllık" "corocznie"
npm run i18n:add -- pqCycleOnChange "bei Änderung" "при изменениях" "la modificare" "on change" "değişiklikte" "przy zmianie"
npm run i18n:add -- pqCycleUntilExpiry "bis Gültigkeitsende" "до конца действия" "până la expirare" "until expiry" "geçerlilik sonuna dek" "do końca ważności"
npm run i18n:add -- pqStOk "aktuell" "актуальна" "valabil" "current" "güncel" "aktualny"
npm run i18n:add -- pqStExpiring "läuft bald ab" "скоро истекает" "expiră curând" "expiring soon" "yakında doluyor" "wkrótce wygasa"
npm run i18n:add -- pqStExpired "abgelaufen" "просрочена" "expirat" "expired" "süresi doldu" "wygasł"
npm run i18n:add -- pqStMissing "fehlt" "отсутствует" "lipsește" "missing" "eksik" "brak"
npm run i18n:add -- pqStNotRequired "nicht nötig" "не требуется" "nu e necesar" "not required" "gerekli değil" "niewymagany"
npm run i18n:add -- pqDocumentsTitle "Nachweise (PQ)" "Справки (PQ)" "Documente (PQ)" "Certificates (PQ)" "Belgeler (PQ)" "Zaświadczenia (PQ)"
npm run i18n:add -- pqDocumentsLink "Nachweise" "Справки" "Documente" "Certificates" "Belgeler" "Zaświadczenia"
npm run i18n:add -- pqDocUpload "Neue Version hochladen" "Загрузить новую версию" "Încarcă versiune nouă" "Upload new version" "Yeni sürüm yükle" "Wgraj nową wersję"
npm run i18n:add -- pqDocIssuedOn "Ausgestellt am" "Дата выдачи" "Emis la" "Issued on" "Düzenlenme tarihi" "Data wystawienia"
npm run i18n:add -- pqDocValidUntilLabel "Gültig bis" "Действует до" "Valabil până" "Valid until" "Geçerlilik sonu" "Ważny do"
npm run i18n:add -- pqDocKkLabel "Krankenkasse (Name)" "Название кассы" "Casa (nume)" "Insurer name" "Kasa adı" "Nazwa kasy"
npm run i18n:add -- pqDocFileLabel "Datei (PDF/Scan)" "Файл (PDF/скан)" "Fișier (PDF/scan)" "File (PDF/scan)" "Dosya (PDF/tarama)" "Plik (PDF/skan)"
npm run i18n:add -- pqDocOpenFile "Datei öffnen" "Открыть файл" "Deschide fișierul" "Open file" "Dosyayı aç" "Otwórz plik"
npm run i18n:add -- pqDocHistory "Frühere Versionen" "Прежние версии" "Versiuni anterioare" "Previous versions" "Önceki sürümler" "Poprzednie wersje"
npm run i18n:add -- pqDocDelete "Eintrag löschen" "Удалить запись" "Șterge intrarea" "Delete entry" "Kaydı sil" "Usuń wpis"
npm run i18n:add -- pqRemExpiring "{name}: läuft in {days} Tagen ab" "{name}: истекает через {days} дн." "{name}: expiră în {days} zile" "{name}: expires in {days} days" "{name}: {days} gün içinde doluyor" "{name}: wygasa za {days} dni"
npm run i18n:add -- pqRemExpired "{name}: abgelaufen — erneuern" "{name}: просрочена — обновите" "{name}: expirat — reînnoiți" "{name}: expired — renew" "{name}: süresi doldu — yenileyin" "{name}: wygasł — odnów"
npm run i18n:add -- pqRemMissing "{name}: fehlt — besorgen" "{name}: отсутствует — получите" "{name}: lipsește — obțineți" "{name}: missing — obtain" "{name}: eksik — temin edin" "{name}: brak — uzyskaj"
```

Примечание: если какой-то ключ уже существует — сверить значения, при конфликте выбрать новый суффикс и доложить.

- [ ] **Step 3:** `npx vitest run src/lib/i18n/messages.test.ts` — PASS. Commit: `feat(pqkep): i18n-ключи реестра Nachweise`.

---

### Task 3: Query + server actions реестра

**Files:**
- Modify: `src/lib/pqkep/query.ts` (в конец) — `getPqNachweise`
- Modify: `src/lib/actions/pqkep.ts` (в конец) — `addPqDocument`, `deletePqDocument`

- [ ] **Step 1: getPqNachweise** (импорты `PqDocument`, `PqStatus`, `VehicleClass` — добавить к существующим вверху):

```ts
export type PqNachweiseData = {
  /** Все записи организации, свежие первыми (issued_on desc, created_at desc). */
  documents: PqDocument[];
  gueterkraftRequired: boolean;
  pqStatus: PqStatus;
};

export async function getPqNachweise(orgId: string): Promise<PqNachweiseData> {
  const supabase = await createClient();
  const results = await Promise.all([
    supabase
      .from("pq_documents")
      .select("*")
      .eq("organization_id", orgId)
      .order("issued_on", { ascending: false })
      .order("created_at", { ascending: false }),
    supabase.from("vehicles").select("vehicle_class").eq("organization_id", orgId).eq("is_archived", false),
    supabase.from("pq_company_profiles").select("pq_status").eq("organization_id", orgId).maybeSingle(),
  ] as const);
  for (const r of results) {
    if (r.error) throw new Error(r.error.message);
  }
  const [{ data: documents }, { data: vehicles }, { data: profile }] = results;
  return {
    documents: (documents ?? []) as PqDocument[],
    gueterkraftRequired: isGueterkraftRequired(
      ((vehicles ?? []) as { vehicle_class: VehicleClass }[]).map((v) => v.vehicle_class),
    ),
    pqStatus: ((profile?.pq_status as PqStatus | undefined) ?? "none"),
  };
}
```
(`isGueterkraftRequired` импортировать из `./nachweise`.)

- [ ] **Step 2: actions** (в `src/lib/actions/pqkep.ts`; импорты: `PQ_DOCUMENT_TYPES, PqDocumentType` из types, `STORAGE_BUCKETS` из `@/lib/storage/paths`, `isAdmin` из `@/lib/auth/session`):

```ts
// Максимум 15 МБ — как у фото-загрузчиков; PDF/изображения.
const PQ_DOC_MAX_BYTES = 15 * 1024 * 1024;

export async function addPqDocument(formData: FormData) {
  const session = await requireComplianceAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const docType = String(formData.get("doc_type") ?? "") as PqDocumentType;
  if (!PQ_DOCUMENT_TYPES.includes(docType)) throw new Error("invalid_doc_type");
  const issuedOn = String(formData.get("issued_on") ?? "").trim();
  if (!issuedOn) throw new Error("issued_on_required");
  const validUntil = String(formData.get("valid_until") ?? "").trim() || null;
  const label = String(formData.get("label") ?? "").trim();
  const note = String(formData.get("note") ?? "").trim();

  const { data: row, error } = await supabase
    .from("pq_documents")
    .insert({
      organization_id: orgId,
      doc_type: docType,
      label,
      issued_on: issuedOn,
      valid_until: validUntil,
      note,
      created_by: session.userId,
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);

  // Файл опционален; путь: <org>/pq/<doc_id>-<имя> — orgId ОБЯЗАН быть первым
  // сегментом (RLS storage.objects авторизует по нему, см. storage/paths.ts).
  const file = formData.get("file");
  if (file instanceof File && file.size > 0) {
    if (file.size > PQ_DOC_MAX_BYTES) throw new Error("file_too_large");
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
    const path = `${orgId}/pq/${row.id}-${safeName}`;
    const { error: uploadError } = await supabase.storage
      .from(STORAGE_BUCKETS.documents)
      .upload(path, file, { upsert: false });
    if (uploadError) throw new Error(uploadError.message);
    const { error: linkError } = await supabase
      .from("pq_documents")
      .update({ file_path: path })
      .eq("id", row.id)
      .eq("organization_id", orgId);
    if (linkError) throw new Error(linkError.message);
  }

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "pq_document",
    entityId: row.id,
    action: "created",
    payload: { doc_type: docType, issued_on: issuedOn },
  });
  revalidatePath("/pqkep/documents");
  revalidatePath("/pqkep");
  revalidatePath("/reminders");
}

// Удаление — только admin (ошибочная запись); история по умолчанию не удаляется.
export async function deletePqDocument(input: { id: string }) {
  const session = await requireComplianceAccess();
  if (!isAdmin(session)) throw new Error("Forbidden");
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { data: row, error: readError } = await supabase
    .from("pq_documents")
    .select("file_path, doc_type")
    .eq("id", input.id)
    .eq("organization_id", orgId)
    .single();
  if (readError) throw new Error(readError.message);

  if (row.file_path) {
    await supabase.storage.from(STORAGE_BUCKETS.documents).remove([row.file_path]);
  }
  const { error } = await supabase
    .from("pq_documents")
    .delete()
    .eq("id", input.id)
    .eq("organization_id", orgId);
  if (error) throw new Error(error.message);

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "pq_document",
    entityId: input.id,
    action: "deleted",
    payload: { doc_type: row.doc_type },
  });
  revalidatePath("/pqkep/documents");
  revalidatePath("/pqkep");
  revalidatePath("/reminders");
}
```

- [ ] **Step 3:** `npx tsc --noEmit`, `npm run lint` — чисто. Commit: `feat(pqkep): query и actions реестра Nachweise (upload в бакет documents)`.

---

### Task 4: Категория ответственности `compliance` + источник напоминаний

**Files:**
- Modify: `src/types/database.ts:73-90` — `ResponsibilityCategory` union + `RESPONSIBILITY_CATEGORIES`
- Modify: `src/lib/reminders/query.ts` — `ReminderCategory` (строки ~16-25), `REMINDER_RESPONSIBILITY` (~65-74), новый блок-источник в `getReminders`
- Modify: `src/app/(app)/reminders/page.tsx:10-31` — `categoryLabel` switch
- Проверка: `src/lib/actions/responsibilities.ts` и БД — нет ли check-констрейнта на `org_responsibilities.category` (`docker exec supabase_db_kepwise psql -U postgres -d postgres -c "\d public.org_responsibilities"`). Если есть — доложить BLOCKED (нужна миграция).

- [ ] **Step 1:** В `src/types/database.ts` добавить `"compliance"` последним в union `ResponsibilityCategory` и в массив `RESPONSIBILITY_CATEGORIES`. (UI выбора ответственных `src/components/team/responsibilities-form.tsx` рендерит из массива, метка — i18n-ключ `compliance` = «PQ-KEP», уже существует.)

- [ ] **Step 2:** В `src/lib/reminders/query.ts`:
  - в union `ReminderCategory` добавить `| "compliance"`;
  - в `REMINDER_RESPONSIBILITY` добавить `compliance: "compliance",`;
  - новый источник в `getReminders` ПОСЛЕ существующих блоков (перед финальной сортировкой).
    ЛОКАЛИЗАЦИЯ title/detail: ПЕРЕД написанием прочитай блок 2 (Ausweis, ~строки 126-175)
    и повтори его механизм 1:1 — тем же хелпером/locale, что там, но с ключами
    `pqRemMissing`/`pqRemExpired`/`pqRemExpiring` (+ подстановки `{name}`, `{days}`;
    `{name}` = i18n-значение ключа `pqDoc<Type>` + ` · ${label}` для касс) и `detail` =
    значение `pqCycle<...>`. Если блок Ausweis строит строки без locale-хелпера
    (фиксированные шаблоны) — делай так же, консистентность файла важнее. Логика ниже
    (места title/detail помечены — заполняются описанным механизмом):

```ts
  // PQ-KEP: справки фирмы (Nachweise). «Отсутствует» — только если фирма
  // вообще в процессе/в реестре PQ (иначе 10 красных у новой организации).
  {
    const [{ data: pqDocs }, { data: pqProfile }, { data: activeVehicles }] = await Promise.all([
      supabase
        .from("pq_documents")
        .select("doc_type, label, issued_on, valid_until")
        .eq("organization_id", orgId)
        .order("issued_on", { ascending: false }),
      supabase.from("pq_company_profiles").select("pq_status").eq("organization_id", orgId).maybeSingle(),
      supabase.from("vehicles").select("vehicle_class").eq("organization_id", orgId).eq("is_archived", false),
    ]);
    const pqActive = (pqProfile?.pq_status ?? "none") !== "none";
    const gueterkraftNeeded = isGueterkraftRequired(
      (activeVehicles ?? []).map((v) => v.vehicle_class as VehicleClass),
    );
    // Свежайшая запись на (тип, label) — krankenkasse может быть несколько касс.
    const latestByKey = new Map<string, { doc_type: PqDocumentType; label: string; issued_on: string; valid_until: string | null }>();
    for (const d of pqDocs ?? []) {
      const key = `${d.doc_type}:${d.label ?? ""}`;
      if (!latestByKey.has(key)) latestByKey.set(key, d as never);
    }
    for (const docType of PQ_DOCUMENT_TYPES) {
      const required = docType === "gueterkraft_lizenz" ? gueterkraftNeeded : true;
      const entries = [...latestByKey.values()].filter((d) => d.doc_type === docType);
      if (entries.length === 0) {
        const status = nachweisStatus(null, today, required);
        if (status === "missing" && pqActive) {
          reminders.push({
            key: `pq-doc-${docType}`,
            category: "compliance",
            title: /* pqRemMissing c {name}: имя из ключа pqDoc<Type> */,
            detail: /* цикл: pqCycle<...> */,
            href: "/pqkep/documents",
            severity: "red",
            actionRequired: true,
          });
        }
        continue;
      }
      for (const entry of entries) {
        const status = nachweisStatus(entry, today, required);
        if (status === "ok" || status === "not_required") continue;
        const until = nachweisValidUntil(entry);
        const days = until ? Math.round((Date.parse(until) - Date.parse(today)) / 86_400_000) : null;
        reminders.push({
          key: `pq-doc-${docType}-${entry.label ?? ""}`,
          category: "compliance",
          title: /* status==="expired" ? pqRemExpired : pqRemExpiring с {name}(+label), {days} */,
          detail: /* pqCycle<...> + label кассы, если есть */,
          href: "/pqkep/documents",
          severity: status === "expired" ? "red" : "yellow",
          actionRequired: true,
          daysUntil: days,
        });
      }
    }
  }
```
  Импорты: `nachweisStatus, nachweisValidUntil, isGueterkraftRequired` из `@/lib/pqkep/nachweise`, `PQ_DOCUMENT_TYPES, PqDocumentType, VehicleClass` из types. Маппинг тип→i18n-имя: локальный `Record<PqDocumentType, string>` с ключами `pqDoc…` из Task 2.

- [ ] **Step 3:** В `src/app/(app)/reminders/page.tsx` `categoryLabel` — добавить `case "compliance":` → ключ `compliance` (TS-switch без default сам подсветит пропуск).

- [ ] **Step 4:** Проверки: tsc, lint, test:run; вручную (dev): у сеяной организации (`pq_status: in_progress`) в `/reminders` появляются красные «fehlt» по незагруженным справкам и они роутятся ответственному за PQ-KEP (или владельцу, если ответственный не назначен); в `/settings/responsibilities` появилась строка «PQ-KEP».
- [ ] **Step 5: Commit** — `feat(pqkep): категория ответственности compliance + напоминания о Nachweise`.

---

### Task 5: Страница `/pqkep/documents`

**Files:**
- Create: `src/app/(app)/pqkep/documents/page.tsx`
- Create: `src/components/pqkep/nachweis-card.tsx` (серверный компонент карточки — если проще, можно держать всё в page.tsx, но карточка повторяется 10 раз: вынести)

- [ ] **Step 1: Страница.** Гард и canEdit — как в `/pqkep/data` (fieldset + скрытие кнопок для view). Структура:
  - заголовок `pqDocumentsTitle` + «✕ cancel» на `/pqkep`;
  - `getPqNachweise(orgId)`; `today = new Date().toISOString().slice(0, 10)`;
  - подписанные URL пачкой: `getSignedUrls(STORAGE_BUCKETS.documents, всеfile_path, 3600)` из `@/lib/storage/client`;
  - группировка: свежайшая запись на (тип, label) — как в Task 4; история = остальные записи типа;
  - 10 карточек в порядке `PQ_DOCUMENT_TYPES`; каждая карточка:
    - имя (`pqDoc…`) + цикл (`pqCycle…`) + статус-бейдж (`nachweisStatus`; цвета: ok=`bg-success/15 text-success`, expiring=`bg-warning/15 text-warning`, expired/missing=`bg-danger/15 text-danger`, not_required=`bg-muted text-muted-foreground` — сверить точные токены с бейджами в `src/components/personnel/documents-section.tsx:23-28` и взять их стиль);
    - свежайшая запись (по label — все свежайшие для krankenkasse): `pqDocIssuedOn` дата, `pqDocValidUntilLabel` (=`nachweisValidUntil`), label кассы, ссылка `pqDocOpenFile` (signed URL, `target="_blank"`), note;
    - `<details>` `pqDocHistory` со старыми записями (дата, файл-ссылка) + кнопка `pqDocDelete` у каждой записи (форма → `deletePqDocument`) — рендерить только для admin (`isAdmin(session)`);
    - форма загрузки (canEdit): `<form action={addPqDocument}>` c `<input type="hidden" name="doc_type">`, `issued_on` (date, required), `valid_until` (date; показывать ТОЛЬКО для `until_expiry`-типов: bg_verkehr, gueterkraft_lizenz), `label` (только krankenkasse, `pqDocKkLabel`), `note` (Input), файл — стиль A по образцу `src/components/personnel/employee-photo-form.tsx:57-65`: `<input type="file" name="file" accept="application/pdf,image/*" className="block w-full text-xs file:mr-2 file:rounded-lg file:border-0 file:bg-muted file:px-3 file:py-1.5 file:text-xs file:font-medium" />` + `SubmitButton` `pqDocUpload`.
  - Для `gueterkraft_lizenz` при `!gueterkraftRequired` карточка со статусом `pqStNotRequired` и пояснением, форма загрузки всё равно доступна (авось лицензия есть заранее).

- [ ] **Step 2: Ссылка с главной** — в `src/app/(app)/pqkep/page.tsx` в grid навигационных карточек добавить третью (`pqDocumentsLink` → `/pqkep/documents`); сменить `grid-cols-2` на `grid-cols-3`... НЕТ: на мобильном 3 колонки тесно — оставить `grid-cols-2`, третья карточка займёт следующий ряд (полуширина, это ок до редизайна этапа 3).

- [ ] **Step 3: Визуальная проверка** (dev, Playwright, логин `eval@kepwise.local`/`kepwise-demo`): карточки 10 типов; загрузить PDF-файл (сгенерируй крошечный: `printf '%%PDF-1.4 test' > /tmp/test.pdf`) в Handelsregisterauszug с датой сегодня — статус «актуальна», ссылка «Открыть файл» работает (signed URL отдаёт файл); Krankenkasse с issued_on 80 дней назад — «скоро истекает»; в `/reminders` появились соответствующие строки; история: вторая загрузка того же типа уводит первую в «Прежние версии». Артефакты удалить, вкладки закрыть.
- [ ] **Step 4:** tsc/lint/test:run. Commit: `feat(pqkep): страница реестра Nachweise с загрузкой файлов и историей`.

---

### Task 6: Seed + финал этапа

**Files:**
- Modify: `scripts/seed-pilot.ts` (в PQ-KEP-блок)

- [ ] **Step 1: Дополнить seed** (внутри существующего блока PQ-KEP, после субподрядчика; идемпотентно — проверка наличия по (org, doc_type) как с субподрядчиком):

```ts
    const today = new Date();
    const iso = (d: Date) => d.toISOString().slice(0, 10);
    const daysAgo = (n: number) => new Date(today.getTime() - n * 86_400_000);
    const { data: existingPqDocs } = await supabase
      .from("pq_documents")
      .select("id")
      .eq("organization_id", orgId)
      .limit(1);
    if (!existingPqDocs?.length) {
      await supabase.from("pq_documents").insert([
        // свежая, ok
        { organization_id: orgId, doc_type: "handelsregister", issued_on: iso(daysAgo(30)) },
        // квартальный цикл, истекает через ~10 дней → expiring (warn 14)
        { organization_id: orgId, doc_type: "krankenkasse", label: "AOK NordWest", issued_on: iso(daysAgo(80)) },
        // until_expiry с датой в будущем → ok
        { organization_id: orgId, doc_type: "bg_verkehr", issued_on: iso(daysAgo(100)), valid_until: iso(new Date(today.getFullYear(), 11, 31)) },
        // просроченная yearly → expired
        { organization_id: orgId, doc_type: "finanzamt", issued_on: iso(daysAgo(400)) },
      ]);
      console.log("Seeded PQ documents");
    }
```
(gzr/ihk/остальные не сеем — дают «fehlt» в напоминаниях, это желаемая демо-картина.)

- [ ] **Step 2:** `npm run db:reset && npm run seed && npm run seed` (второй прогон — без дублей). Проверить `/pqkep/documents` и `/reminders` глазами (см. Task 5 Step 3, если ещё не сделано на сеяных данных).
- [ ] **Step 3:** Полный финал: `npm run lint && npm run test:run && npm run build` — зелёные. Commit: `feat(seed): демо-справки PQ-KEP (ok/expiring/expired/missing)`.

---

## Вне этапа 2
- Индекс готовности и редизайн главной — этап 3 (использует `nachweisStatus` отсюда).
- Ampel-таблица Nachweise в PDF-отчёте — этап 4.
- Новых миграций нет; в облако ничего дополнительно применять не нужно (070 уже покрывает; проверить только отсутствие check-констрейнта на `org_responsibilities.category` — Task 4).
