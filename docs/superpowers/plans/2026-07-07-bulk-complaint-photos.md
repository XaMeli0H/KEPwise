# Пакетная загрузка жалоб по фото — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Кнопка «Из фото» в модуле Жалобы: выбрать 10–20 фото бумаг GLS из галереи, каждая распознаётся отдельно (существующий API `/api/assistant/complaint-photo`, Haiku), пользователь проверяет карточки и **фиксирует каждую отдельно** (плюс «Внести все» как конвейер тех же одиночных подтверждений); фото сохраняется как доказательство.

**Architecture:** Клиентская страница-очередь шлёт файлы по одному в существующий API (параллельно ≤3, сжатие `compressImage` перед отправкой). Ответ (proposal.payload) становится редактируемой карточкой. Подтверждение: загрузка сжатого фото в бакет `documents` → `addComplaint` c новым полем `sourcePhotoPath`. Ничего не пишется без подтверждения.

**Tech Stack:** Next.js App Router (существующий), Supabase (Storage + Postgres RLS), Vitest, Vercel. Спека: `docs/superpowers/specs/2026-07-07-bulk-complaint-photos-design.md`.

---

## Структура файлов

| Файл | Ответственность |
|---|---|
| `supabase/migrations/20260707120000_058_complaint_source_photo.sql` (create) | колонка `source_photo_path` |
| `src/types/database.ts` (modify) | поле в интерфейсе `Complaint` |
| `src/lib/complaints/batch.ts` (create) | чистая логика: валидация карточки, поиск дублей |
| `src/lib/complaints/batch.test.ts` (create) | тесты чистой логики |
| `src/lib/complaints/photo.ts` (create) | клиентская загрузка фото в бакет `documents` |
| `src/lib/complaints/query.ts` (modify) | `getRecentParcelNumbers` для проверки дублей |
| `src/lib/actions/complaints.ts` (modify) | `sourcePhotoPath` в `ComplaintInput`/insert |
| `src/lib/i18n/messages.ts` (modify через `npm run i18n:add`) | ключи UI ×6 локалей |
| `src/components/complaints/photo-batch.tsx` (create) | очередь файлов + карточки проверки |
| `src/app/(app)/complaints/from-photos/page.tsx` (create) | серверная страница (гарды, данные) |
| `src/app/(app)/complaints/page.tsx` (modify) | кнопка «Из фото» |
| `src/app/(app)/complaints/[id]/page.tsx` (modify) | блок «Фото бумаги» (signed URL) |

---

### Task 1: Миграция 058 + тип

**Files:**
- Create: `supabase/migrations/20260707120000_058_complaint_source_photo.sql`
- Modify: `src/types/database.ts` (интерфейс `Complaint`, ~строка 177)

- [ ] **Step 1: Миграция**

```sql
-- 058: фото бумаги-первоисточника жалобы. Файл лежит в приватном bucket
-- `documents` по пути <org_id>/complaints/<uuid>.<ext> (политики — 008).
-- Здесь только ссылка на ключ.
alter table public.complaints
  add column source_photo_path text;
```

- [ ] **Step 2: Тип** — в `src/types/database.ts` в `interface Complaint` после `comment: string;` добавить:

```ts
  /** Ключ фото бумаги-первоисточника в бакете documents (null — внесена вручную). */
  source_photo_path: string | null;
```

- [ ] **Step 3: Применить локально**

Run: `npm run db:reset` (Docker Desktop должен работать)
Expected: все миграции применяются без ошибок, включая 058.

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/20260707120000_058_complaint_source_photo.sql src/types/database.ts
git commit -m "feat(complaints): колонка source_photo_path (миграция 058)"
```

**Напоминание:** миграцию 058 надо накатить на облако вручную (SQL Editor) перед деплоем UI — записать в отчёт.

---

### Task 2: Чистая логика batch.ts (TDD)

**Files:**
- Create: `src/lib/complaints/batch.test.ts`
- Create: `src/lib/complaints/batch.ts`

- [ ] **Step 1: Failing-тесты**

```ts
// src/lib/complaints/batch.test.ts
import { describe, expect, it } from "vitest";
import { validateCard, duplicateParcels, type BatchCardData } from "./batch";

const ok: BatchCardData = {
  parcelNumber: "123456789",
  occurredOn: "2026-07-07",
  type: "loss",
  description: "Empfänger reklamiert",
  value: 25,
  driverId: null,
  comment: "",
};

describe("validateCard", () => {
  it("принимает корректную карточку", () => {
    expect(validateCard(ok)).toEqual([]);
  });
  it("ловит пустое описание, кривую дату и отрицательную сумму", () => {
    expect(validateCard({ ...ok, description: "  " })).toContain("description");
    expect(validateCard({ ...ok, occurredOn: "07.07.2026" })).toContain("occurredOn");
    expect(validateCard({ ...ok, value: -1 })).toContain("value");
  });
  it("ловит тип вне enum", () => {
    expect(validateCard({ ...ok, type: "unknown" as never })).toContain("type");
  });
});

describe("duplicateParcels", () => {
  it("помечает совпадения внутри пачки и с базой, пустые номера не считает", () => {
    const cards = [
      { id: "a", parcelNumber: "111" },
      { id: "b", parcelNumber: "111" },
      { id: "c", parcelNumber: "222" },
      { id: "d", parcelNumber: "" },
      { id: "e", parcelNumber: "" },
    ];
    const dup = duplicateParcels(cards, new Set(["222"]));
    expect(dup).toEqual(new Set(["a", "b", "c"]));
  });
});
```

- [ ] **Step 2: Убедиться, что падают**

Run: `npx vitest run src/lib/complaints/batch.test.ts`
Expected: FAIL — `Cannot find module './batch'`.

- [ ] **Step 3: Реализация**

```ts
// src/lib/complaints/batch.ts
// Чистая логика пакетной загрузки жалоб по фото: валидация карточки перед
// записью и поиск дублей по номеру посылки. Без I/O (правило проекта).
import type { ComplaintType } from "@/types/database";

export type BatchCardData = {
  parcelNumber: string;
  occurredOn: string;
  type: ComplaintType;
  description: string;
  value: number;
  driverId: string | null;
  comment: string;
};

const TYPES: ComplaintType[] = ["damage", "loss", "delay", "other"];

/** Список невалидных полей ([] — карточку можно вносить). */
export function validateCard(c: BatchCardData): (keyof BatchCardData)[] {
  const bad: (keyof BatchCardData)[] = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(c.occurredOn)) bad.push("occurredOn");
  if (!TYPES.includes(c.type)) bad.push("type");
  if (!c.description.trim()) bad.push("description");
  if (!Number.isFinite(c.value) || c.value < 0) bad.push("value");
  return bad;
}

/**
 * ID карточек с подозрением на дубль: номер посылки повторяется внутри пачки
 * или уже есть в базе. Пустые номера дублями не считаются.
 */
export function duplicateParcels(
  cards: { id: string; parcelNumber: string }[],
  existing: Set<string>,
): Set<string> {
  const seen = new Map<string, string[]>();
  for (const c of cards) {
    const n = c.parcelNumber.trim();
    if (!n) continue;
    seen.set(n, [...(seen.get(n) ?? []), c.id]);
  }
  const dup = new Set<string>();
  for (const [n, ids] of seen) {
    if (ids.length > 1 || existing.has(n)) ids.forEach((id) => dup.add(id));
  }
  return dup;
}
```

- [ ] **Step 4: Тесты зелёные**

Run: `npx vitest run src/lib/complaints/batch.test.ts`
Expected: PASS (4 теста).

- [ ] **Step 5: Commit**

```bash
git add src/lib/complaints/batch.ts src/lib/complaints/batch.test.ts
git commit -m "feat(complaints): чистая логика пакетной проверки (валидация, дубли)"
```

---

### Task 3: Загрузка фото + sourcePhotoPath в action

**Files:**
- Create: `src/lib/complaints/photo.ts`
- Modify: `src/lib/actions/complaints.ts` (тип `ComplaintInput` ~строка 21, insert в `addComplaint` ~строка 37)
- Modify: `src/lib/complaints/query.ts` (добавить `getRecentParcelNumbers`)

- [ ] **Step 1: Клиентский аплоадер** (зеркало `uploadDamageBlob`, но бакет `documents`)

```ts
// src/lib/complaints/photo.ts
'use client'

// Фото бумаги жалобы: уже сжатый Blob → приватный bucket `documents`
// по пути <org_id>/complaints/<uuid>.<ext>. Изоляция per-org — политиками
// Storage (008_storage_buckets.sql, первый сегмент пути = organization_id).
import { createClient } from '@/lib/supabase/client'

export async function uploadComplaintPhoto(orgId: string, blob: Blob): Promise<string> {
  const ext = blob.type === 'application/pdf' ? 'pdf' : 'jpg'
  const path = `${orgId}/complaints/${crypto.randomUUID()}.${ext}`
  const supabase = createClient()
  const { error } = await supabase.storage
    .from('documents')
    .upload(path, blob, { contentType: blob.type || 'image/jpeg', upsert: false })
  if (error) throw new Error(error.message)
  return path
}
```

- [ ] **Step 2: Расширить action** — в `src/lib/actions/complaints.ts`:

В `ComplaintInput` после `comment?: string;`:

```ts
  /** Ключ фото бумаги в бакете documents (жалоба из фото). */
  sourcePhotoPath?: string | null;
```

В insert `addComplaint` после `comment: input.comment ?? "",`:

```ts
      source_photo_path: input.sourcePhotoPath ?? null,
```

- [ ] **Step 3: Запрос последних номеров посылок** — в конец `src/lib/complaints/query.ts`:

```ts
/** Номера посылок за последние N дней — для предупреждения о дублях. */
export async function getRecentParcelNumbers(orgId: string, days = 90): Promise<Set<string>> {
  const supabase = await createClient();
  const since = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  const { data } = await supabase
    .from("complaints")
    .select("parcel_number")
    .eq("organization_id", orgId)
    .gte("occurred_on", since)
    .neq("parcel_number", "");
  return new Set((data ?? []).map((r) => r.parcel_number));
}
```

(Проверить, что в query.ts уже импортирован `createClient` из `@/lib/supabase/server` — да, используется соседними функциями.)

- [ ] **Step 4: Проверка типов**

Run: `npx tsc --noEmit`
Expected: без ошибок.

- [ ] **Step 5: Commit**

```bash
git add src/lib/complaints/photo.ts src/lib/actions/complaints.ts src/lib/complaints/query.ts
git commit -m "feat(complaints): сохранение фото бумаги + sourcePhotoPath в addComplaint"
```

---

### Task 4: i18n (все 6 локалей разом)

**Files:**
- Modify: `src/lib/i18n/messages.ts` (только через скрипт)

- [ ] **Step 1: Добавить ключи** (каждая команда — один ключ; порядок значений de, ru, ro, en, tr, pl)

```bash
npm run i18n:add -- cbatchButton "Aus Fotos" "Из фото" "Din foto" "From photos" "Fotoğraftan" "Ze zdjęć"
npm run i18n:add -- cbatchTitle "Reklamationen aus Fotos" "Жалобы из фото" "Reclamații din foto" "Complaints from photos" "Fotoğraftan şikayetler" "Reklamacje ze zdjęć"
npm run i18n:add -- cbatchPick "Fotos auswählen" "Выбрать фото" "Alege fotografii" "Choose photos" "Fotoğraf seç" "Wybierz zdjęcia"
npm run i18n:add -- cbatchHint "Wählen Sie mehrere Fotos der GLS-Papiere — jedes wird eine eigene Reklamation." "Выберите сразу несколько фото бумаг GLS — каждая станет отдельной жалобой." "Alegeți mai multe fotografii ale documentelor GLS — fiecare devine o reclamație separată." "Pick several photos of GLS papers — each becomes a separate complaint." "GLS evraklarının birden fazla fotoğrafını seçin — her biri ayrı şikayet olur." "Wybierz kilka zdjęć dokumentów GLS — każde stanie się osobną reklamacją."
npm run i18n:add -- cbatchProcessing "Wird erkannt…" "Распознаётся…" "Se recunoaște…" "Recognizing…" "Tanınıyor…" "Rozpoznawanie…"
npm run i18n:add -- cbatchFail "Nicht erkannt" "Не распозналось" "Nerecunoscut" "Not recognized" "Tanınamadı" "Nie rozpoznano"
npm run i18n:add -- cbatchRetry "Wiederholen" "Повторить" "Repetă" "Retry" "Tekrar dene" "Ponów"
npm run i18n:add -- cbatchDuplicate "Mögliches Duplikat: Paketnummer existiert bereits" "Возможный дубль: такой номер посылки уже есть" "Posibil duplicat: numărul coletului există deja" "Possible duplicate: parcel number already exists" "Olası kopya: koli numarası zaten var" "Możliwy duplikat: numer paczki już istnieje"
npm run i18n:add -- cbatchConfirm "Eintragen" "Внести" "Înregistrează" "Record" "Kaydet" "Zapisz"
npm run i18n:add -- cbatchConfirmAll "Alle eintragen" "Внести все" "Înregistrează tot" "Record all" "Tümünü kaydet" "Zapisz wszystkie"
npm run i18n:add -- cbatchSaved "Eingetragen" "Внесено" "Înregistrat" "Recorded" "Kaydedildi" "Zapisano"
npm run i18n:add -- cbatchPhotoFail "Foto nicht gespeichert — Reklamation nicht eingetragen" "Фото не сохранилось — жалоба не внесена" "Fotografia nu s-a salvat — reclamația nu a fost înregistrată" "Photo not saved — complaint not recorded" "Fotoğraf kaydedilemedi — şikayet kaydedilmedi" "Zdjęcie nie zapisane — reklamacja nie została zapisana"
npm run i18n:add -- complaintPhoto "Foto des Belegs" "Фото бумаги" "Fotografia documentului" "Paper photo" "Evrak fotoğrafı" "Zdjęcie dokumentu"
```

- [ ] **Step 2: Паритет**

Run: `npm run test:run`
Expected: PASS, включая `messages.test.ts`.

- [ ] **Step 3: Commit**

```bash
git add src/lib/i18n/messages.ts
git commit -m "feat(i18n): строки пакетной загрузки жалоб по фото (6 локалей)"
```

---

### Task 5: Компонент очереди + страница

**Files:**
- Create: `src/components/complaints/photo-batch.tsx`
- Create: `src/app/(app)/complaints/from-photos/page.tsx`

- [ ] **Step 1: Клиентский компонент**

Замечания к реализации:
- API возвращает `{ proposal: { payload }, missing }`; payload — готовый `BatchCardData`-совместимый объект (`parcelNumber, driverId, occurredOn, type, description, value, comment` + `glsStatus/internalStatus`, которые игнорируем: при записи ставим `open`/`open`).
- Сжатие как в виджете: изображения → `compressImage`, PDF как есть; **сжатый Blob сохраняем в состоянии карточки** — он же потом грузится в Storage (сжатие обязательно, фото с камеры в оригинале не отправляем никуда).
- Параллельность: пул из 3 воркеров по очереди файлов.
- Локаль: клиентский `useT()` — как в других клиентских компонентах (проверить в `driver-stat-filter.tsx`, там `import { useT } from "@/lib/i18n/client"`; если хук называется иначе — использовать фактический паттерн проекта).

```tsx
// src/components/complaints/photo-batch.tsx
"use client";

// Пакетная загрузка жалоб по фото: очередь файлов → распознавание по одному
// (/api/assistant/complaint-photo, ≤3 параллельно) → редактируемые карточки →
// подтверждение КАЖДОЙ отдельно (фото в Storage + addComplaint).
import { useRef, useState } from "react";
import { compressImage } from "@/lib/fleet/photo-upload";
import { uploadComplaintPhoto } from "@/lib/complaints/photo";
import { addComplaint } from "@/lib/actions/complaints";
import { validateCard, duplicateParcels, type BatchCardData } from "@/lib/complaints/batch";
import type { ComplaintType } from "@/types/database";

type CardStatus = "processing" | "ready" | "fail" | "saving" | "saved";
type Card = {
  id: string;
  fileName: string;
  status: CardStatus;
  file?: File;            // оригинал — для «Повторить»
  blob?: Blob;            // сжатый файл — для превью и Storage
  previewUrl?: string;    // objectURL миниатюры (для PDF нет)
  data?: BatchCardData;
  missing: string[];      // не распознанные поля (подсветка)
  errorKey?: string;      // ключ i18n ошибки
};

const TYPES: ComplaintType[] = ["damage", "loss", "delay", "other"];
const PARALLEL = 3;

export function PhotoBatch({
  orgId,
  drivers,
  existingParcels,
  labels,
}: {
  orgId: string;
  drivers: { id: string; full_name: string }[];
  existingParcels: string[];
  labels: Record<string, string>; // серверная страница передаёт готовые переводы
}) {
  const [cards, setCards] = useState<Card[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const existing = new Set(existingParcels);

  const patch = (id: string, p: Partial<Card>) =>
    setCards((cur) => cur.map((c) => (c.id === id ? { ...c, ...p } : c)));

  /** Один файл: сжать → распознать → карточка ready/fail. */
  async function processFile(card: Card, file: File) {
    try {
      let blob: Blob = file;
      if (file.type.startsWith("image/")) blob = await compressImage(file);
      patch(card.id, {
        blob,
        previewUrl: blob.type.startsWith("image/") ? URL.createObjectURL(blob) : undefined,
      });
      const fd = new FormData();
      fd.append("file", blob, blob.type === "application/pdf" ? file.name : "photo.jpg");
      const res = await fetch("/api/assistant/complaint-photo", { method: "POST", body: fd });
      const json = await res.json().catch(() => ({ error: "failed" }));
      if (!res.ok || json.error) {
        patch(card.id, {
          status: "fail",
          errorKey: json.error === "ai_limit_reached" ? "aiLimitReached" : "cbatchFail",
        });
        return;
      }
      const p = json.proposal.payload as Record<string, unknown>;
      patch(card.id, {
        status: "ready",
        missing: (json.missing ?? []) as string[],
        data: {
          parcelNumber: String(p.parcelNumber ?? ""),
          occurredOn: String(p.occurredOn ?? ""),
          type: (TYPES.includes(p.type as ComplaintType) ? p.type : "other") as ComplaintType,
          description: String(p.description ?? ""),
          value: typeof p.value === "number" ? p.value : 0,
          driverId: (p.driverId as string | null) ?? null,
          comment: String(p.comment ?? ""),
        },
      });
    } catch {
      patch(card.id, { status: "fail", errorKey: "cbatchFail" });
    }
  }

  /** Выбор файлов: создаём карточки и обрабатываем пул-ом по 3. */
  async function onPick(files: FileList | null) {
    if (!files?.length) return;
    const items = [...files].map((f) => ({
      card: {
        id: crypto.randomUUID(),
        fileName: f.name,
        status: "processing" as const,
        file: f,
        missing: [] as string[],
      },
      file: f,
    }));
    setCards((cur) => [...cur, ...items.map((i) => i.card)]);
    let next = 0;
    await Promise.all(
      Array.from({ length: PARALLEL }, async () => {
        while (next < items.length) {
          const i = items[next++];
          await processFile(i.card, i.file);
        }
      }),
    );
  }

  /** Подтверждение ОДНОЙ карточки: фото в Storage → addComplaint. */
  async function confirmOne(card: Card) {
    if (!card.data || validateCard(card.data).length) return;
    patch(card.id, { status: "saving" });
    try {
      let path: string | null = null;
      if (card.blob) path = await uploadComplaintPhoto(orgId, card.blob);
      await addComplaint({
        parcelNumber: card.data.parcelNumber,
        driverId: card.data.driverId,
        occurredOn: card.data.occurredOn,
        type: card.data.type,
        description: card.data.description,
        glsStatus: "open",
        internalStatus: "open",
        value: card.data.value,
        comment: card.data.comment,
        sourcePhotoPath: path,
      });
      patch(card.id, { status: "saved" });
    } catch (e) {
      // фото не загрузилось или insert упал — жалобу НЕ записали
      patch(card.id, {
        status: "ready",
        errorKey: e instanceof Error && e.message.includes("storage") ? "cbatchPhotoFail" : "error",
      });
    }
  }

  /** «Внести все»: те же одиночные подтверждения, последовательно. */
  async function confirmAll() {
    for (const c of cards) {
      if (c.status === "ready" && c.data && !validateCard(c.data).length && !dup.has(c.id)) {
        await confirmOne(c);
      }
    }
  }

  const ready = cards.filter((c) => c.status === "ready" && c.data);
  const dup = duplicateParcels(
    ready.map((c) => ({ id: c.id, parcelNumber: c.data!.parcelNumber })),
    existing,
  );
  const savedCount = cards.filter((c) => c.status === "saved").length;
  const setField = (card: Card, field: keyof BatchCardData, v: string | number | null) =>
    patch(card.id, { data: { ...card.data!, [field]: v } as BatchCardData });

  return (
    <div className="space-y-4">
      <input
        ref={fileRef}
        type="file"
        multiple
        accept="image/*,application/pdf"
        className="hidden"
        onChange={(e) => {
          void onPick(e.target.files);
          e.target.value = "";
        }}
      />
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="min-h-11 rounded-xl bg-accent px-4 text-sm font-medium text-accent-foreground"
        >
          📷 {labels.cbatchPick}
        </button>
        {ready.length > 1 && (
          <button
            type="button"
            onClick={() => void confirmAll()}
            className="min-h-11 rounded-xl bg-muted px-4 text-sm font-medium"
          >
            {labels.cbatchConfirmAll} ({ready.filter((c) => !dup.has(c.id) && !validateCard(c.data!).length).length})
          </button>
        )}
        {savedCount > 0 && (
          <span className="text-sm text-muted-foreground">
            ✓ {labels.cbatchSaved}: {savedCount} / {cards.length}
          </span>
        )}
      </div>
      <p className="text-sm text-muted-foreground">{labels.cbatchHint}</p>

      <div className="space-y-3">
        {cards.map((card) => (
          <div key={card.id} className="rounded-2xl bg-card p-3 shadow-sm">
            <div className="flex items-start gap-3">
              {card.previewUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={card.previewUrl} alt="" className="size-16 shrink-0 rounded-lg object-cover" />
              ) : (
                <div className="flex size-16 shrink-0 items-center justify-center rounded-lg bg-muted text-xl">📄</div>
              )}
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span className="truncate">{card.fileName}</span>
                  {card.status === "processing" && <span>⏳ {labels.cbatchProcessing}</span>}
                  {card.status === "saved" && <span className="text-success">✓ {labels.cbatchSaved}</span>}
                </div>
                {card.status === "fail" && (
                  <div className="flex items-center gap-2 text-sm text-danger">
                    <span>✕ {labels[card.errorKey ?? "cbatchFail"]}</span>
                    {card.file && (
                      <button
                        type="button"
                        onClick={() => {
                          patch(card.id, { status: "processing", errorKey: undefined });
                          void processFile(card, card.file!);
                        }}
                        className="rounded-lg bg-muted px-2 py-1 text-xs text-foreground"
                      >
                        ↻ {labels.cbatchRetry}
                      </button>
                    )}
                  </div>
                )}
                {dup.has(card.id) && card.status === "ready" && (
                  <p className="rounded-lg bg-warning/10 px-2 py-1 text-xs text-warning">⚠ {labels.cbatchDuplicate}</p>
                )}
                {card.errorKey && card.status === "ready" && (
                  <p className="text-xs text-danger">{labels[card.errorKey]}</p>
                )}
                {(card.status === "ready" || card.status === "saving") && card.data && (
                  <CardFields
                    card={card}
                    drivers={drivers}
                    labels={labels}
                    disabled={card.status === "saving"}
                    onChange={setField}
                    onConfirm={() => void confirmOne(card)}
                  />
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Редактируемые поля карточки + кнопка «Внести» (фиксация одной жалобы). */
function CardFields({
  card,
  drivers,
  labels,
  disabled,
  onChange,
  onConfirm,
}: {
  card: Card;
  drivers: { id: string; full_name: string }[];
  labels: Record<string, string>;
  disabled: boolean;
  onChange: (card: Card, field: keyof BatchCardData, v: string | number | null) => void;
  onConfirm: () => void;
}) {
  const d = card.data!;
  const bad = new Set(validateCard(d));
  const cls = (field: keyof BatchCardData, extra = "") =>
    `min-h-10 w-full rounded-lg border bg-background px-2 text-sm ${
      bad.has(field) || card.missing.includes(field) ? "border-warning" : "border-border"
    } ${extra}`;
  return (
    <div className="grid grid-cols-2 gap-2">
      <input
        value={d.parcelNumber}
        onChange={(e) => onChange(card, "parcelNumber", e.target.value)}
        placeholder={labels.complaintParcel}
        className={cls("parcelNumber")}
        disabled={disabled}
      />
      <input
        type="date"
        value={d.occurredOn}
        onChange={(e) => onChange(card, "occurredOn", e.target.value)}
        className={cls("occurredOn")}
        disabled={disabled}
      />
      <select
        value={d.type}
        onChange={(e) => onChange(card, "type", e.target.value)}
        className={cls("type")}
        disabled={disabled}
      >
        {TYPES.map((tp) => (
          <option key={tp} value={tp}>
            {labels[`ctype_${tp}`]}
          </option>
        ))}
      </select>
      <div className="relative">
        <input
          type="number"
          min="0"
          step="0.01"
          value={d.value}
          onChange={(e) => onChange(card, "value", Number(e.target.value))}
          className={cls("value", "pr-6")}
          disabled={disabled}
        />
        <span className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">€</span>
      </div>
      <select
        value={d.driverId ?? ""}
        onChange={(e) => onChange(card, "driverId", e.target.value || null)}
        className={cls("driverId")}
        disabled={disabled}
      >
        <option value="">—</option>
        {drivers.map((dr) => (
          <option key={dr.id} value={dr.id}>
            {dr.full_name}
          </option>
        ))}
      </select>
      <button
        type="button"
        onClick={onConfirm}
        disabled={disabled || bad.size > 0}
        className="min-h-10 rounded-lg bg-accent text-sm font-medium text-accent-foreground disabled:opacity-50"
      >
        {disabled ? "…" : `✓ ${labels.cbatchConfirm}`}
      </button>
      <textarea
        value={d.description}
        onChange={(e) => onChange(card, "description", e.target.value)}
        rows={2}
        className={cls("description", "col-span-2")}
        disabled={disabled}
      />
    </div>
  );
}
```

Примечания для исполнителя:
- `labels` собирает серверная страница (Task 5 Step 2) — включая подписи типов `ctype_damage` и т.п. через существующий `typeLabel(type, locale)` из `src/lib/complaints/labels.ts` (НЕ добавлять новые i18n-ключи для типов) и `complaintParcel` (ключ уже существует — проверить точное имя в messages.ts, используется формой жалобы; если имя другое — взять фактическое).
- Классы `text-success`/`text-warning`/`text-danger` — проверить фактические токены в `globals.css`/tailwind-конфиге проекта (используются в других модулях; если названия отличаются — взять фактические).
- `// eslint-disable-next-line @next/next/no-img-element` — для objectURL-миниатюры `next/image` не подходит.

- [ ] **Step 2: Серверная страница**

```tsx
// src/app/(app)/complaints/from-photos/page.tsx
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext, canEditModule } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getComplaintDrivers, getRecentParcelNumbers } from "@/lib/complaints/query";
import { typeLabel } from "@/lib/complaints/labels";
import { orgSecretConfigured } from "@/lib/platform/secrets";
import { PhotoBatch } from "@/components/complaints/photo-batch";
import type { ComplaintType } from "@/types/database";

export default async function ComplaintsFromPhotosPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!canEditModule(session, "claims")) redirect("/complaints");
  const locale = resolveLocale(session.profile?.locale);
  const orgId = session.organization.id;

  // Без ИИ-ключа страница не имеет смысла — назад к жалобам.
  if (!(await orgSecretConfigured(orgId, "ANTHROPIC_API_KEY"))) redirect("/complaints");

  const [drivers, parcels] = await Promise.all([
    getComplaintDrivers(orgId),
    getRecentParcelNumbers(orgId),
  ]);

  const keys = [
    "cbatchPick", "cbatchHint", "cbatchProcessing", "cbatchFail", "cbatchRetry",
    "cbatchDuplicate", "cbatchConfirm", "cbatchConfirmAll", "cbatchSaved",
    "cbatchPhotoFail", "complaintParcel", "aiLimitReached", "error",
  ] as const;
  const labels: Record<string, string> = {};
  for (const k of keys) labels[k] = t(locale, k);
  for (const tp of ["damage", "loss", "delay", "other"] as ComplaintType[]) {
    labels[`ctype_${tp}`] = typeLabel(tp, locale);
  }

  return (
    <div className="space-y-4 p-4">
      <div className="flex items-center gap-3">
        <Link href="/complaints" className="text-muted-foreground">←</Link>
        <h1 className="text-lg font-semibold">{t(locale, "cbatchTitle")}</h1>
      </div>
      <PhotoBatch
        orgId={orgId}
        drivers={drivers}
        existingParcels={[...parcels]}
        labels={labels}
      />
    </div>
  );
}
```

(Сигнатуры `getComplaintDrivers`, `t(locale, key)`, layout-обёртку страницы сверить с соседним `/complaints/new/page.tsx` и привести к фактическому паттерну проекта.)

- [ ] **Step 3: Типы и линт**

Run: `npx tsc --noEmit && npm run lint`
Expected: чисто.

- [ ] **Step 4: Commit**

```bash
git add src/components/complaints/photo-batch.tsx "src/app/(app)/complaints/from-photos/page.tsx"
git commit -m "feat(complaints): страница пакетной загрузки жалоб по фото"
```

---

### Task 6: Кнопка входа + фото на странице жалобы

**Files:**
- Modify: `src/app/(app)/complaints/page.tsx` (~строка 52, рядом с кнопкой `complaintAdd`)
- Modify: `src/app/(app)/complaints/[id]/page.tsx` (после секции с value, ~строка 59)

- [ ] **Step 1: Кнопка «Из фото»** — в `page.tsx` рядом с `complaintAdd` (тот же `canEditModule(session, "claims")`-гейт; массив items в `SectionMenu`):

```ts
? [
    { label: t(locale, "complaintAdd"), href: "/complaints/new", icon: "➕" },
    { label: t(locale, "cbatchButton"), href: "/complaints/from-photos", icon: "📷" },
  ]
```

(Точную форму массива взять из фактического кода строки 52 — добавить второй элемент, не ломая существующий.)

- [ ] **Step 2: Блок фото в деталях** — в `[id]/page.tsx`:

Вверху: `import { getSignedUrl } from "@/lib/storage/client";`
Перед `return` (после получения `complaint`):

```ts
  const photoUrl = complaint.source_photo_path
    ? await getSignedUrl("documents", complaint.source_photo_path, 3600)
    : null;
```

(Сигнатуру `getSignedUrl` сверить с `src/lib/storage/client.ts` — там же рядом `getSignedUrls`; если одиночной нет или порядок аргументов другой — использовать фактический.)

После секции с `complaintValue`:

```tsx
      {photoUrl && (
        <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
          <h2 className="text-sm font-medium text-muted-foreground">{t(locale, "complaintPhoto")}</h2>
          {complaint.source_photo_path!.endsWith(".pdf") ? (
            <a href={photoUrl} target="_blank" rel="noreferrer" className="text-sm underline">
              📄 PDF
            </a>
          ) : (
            <a href={photoUrl} target="_blank" rel="noreferrer">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photoUrl} alt="" className="max-h-80 rounded-xl" />
            </a>
          )}
        </section>
      )}
```

- [ ] **Step 3: Проверки**

Run: `npx tsc --noEmit && npm run lint && npm run test:run`
Expected: чисто, 239+ тестов PASS.

- [ ] **Step 4: Commit**

```bash
git add "src/app/(app)/complaints/page.tsx" "src/app/(app)/complaints/[id]/page.tsx"
git commit -m "feat(complaints): кнопка «Из фото» и фото бумаги в карточке жалобы"
```

---

### Task 7: Финальная проверка

- [ ] **Step 1: Полный прогон**

Run: `npm run lint && npm run test:run && npm run build`
Expected: всё зелёное.

- [ ] **Step 2: Живая проверка (обязательна по правилам проекта)**

1. `npx supabase start` (если не запущен), `npm run db:reset && npm run seed`, `npm run dev`.
2. Войти `admin@kepwise.local / kepwise-demo` → Жалобы → «Из фото».
3. Загрузить 3–5 изображений разом (можно скриншоты любых бумаг): статусы ⏳→✓, карточки редактируются, дубль номера подсвечивается.
4. «Внести» одну карточку → жалоба появляется в логе, на её странице виден блок «Фото бумаги».
5. «Внести все» → остальные внесены по очереди.
6. Мобильная ширина (~390px): сетка карточки не разваливается.
7. Скриншот итогового экрана — только если пользователь попросит визуальное подтверждение.

- [ ] **Step 3: Отчёт пользователю**

Напомнить: миграцию 058 накатить на облако вручную ДО `/ship` (иначе insert с `source_photo_path` упадёт на проде).
