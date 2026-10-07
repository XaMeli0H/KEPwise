// Ночная уборка копий файлов передачи без строки (спек «Передача: общее», «Файлы»).
//
// Откуда сироты. Передача сначала копирует файлы под папку записи у получателя,
// потом зовёт функцию базы (copy-files-server.ts). Отказ базы копии снимает сразу;
// но процесс может оборваться между копией и вызовом (таймаут функции, деплой),
// или откат копий сам упадёт. Тогда копия лежит без строки — это уборка.
//
// КРИТЕРИЙ (никогда не снять файл, на который ссылается строка). Объект снимается,
// только если ВСЁ верно:
//   1. имя помечено `transfer-<uuid>-…` (transfer-paths.ts). Отдельной папки у
//      копий быть не может — 237/238 принимают путь ровно `<org>/<машина>/<имя>` и
//      `<org>/inventory/<вещь>/<имя>`, — поэтому метка в имени. Браузер так свои
//      загрузки не называет (`<время>-<8 hex>-<имя>`): чужие файлы метку не носят;
//   2. лежит в папке записи, которая либо НЕ существует (оборванная передача в
//      новую карточку: id выбран до копий, строки так и не появилось), либо есть в
//      журнале `company_transfers` (оборванный возврат в прежнюю карточку).
//      Папки обычных машин и вещей не обходятся вовсе;
//   3. организация папки — локация фирмы, хоть раз бывшей в связке (`company_links`
//      в любом статусе): передачи бывают только там;
//   4. создан больше суток назад — не трогаем передачу, идущую прямо сейчас;
//   5. на путь не ссылается ни одна строка ВО ВСЕЙ базе: `vehicle_documents.file_path`,
//      `inventory_items.photo_path/receipt_path` и журнал вещи `inventory_events.changes`
//      (прежний чек при замене остаётся в журнале — R8 «Инвентаря»).
// Не прочитали журнал передач или любую из ссылок — не удаляем НИЧЕГО (как у
// сканов больничных, sick-notes-sweep-server.ts). Сбой — счётчиком `errors`,
// его видит «Здоровье» ночного крона (cron-health.ts).
import "server-only";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { createAdminClient } from "@/lib/supabase/admin";
import { readAll } from "@/lib/supabase/paged";
import { isTransferCopyName, isUuid, TRANSFER_COPY_PREFIX } from "./transfer-paths";

const MIN_AGE_MS = 24 * 60 * 60 * 1000;
/** Строк в `in(...)` за раз — длина URL PostgREST. */
const CHUNK = 100;
/** Объектов на страницу списка Storage. */
const LIST_PAGE = 1000;

type Admin = ReturnType<typeof createAdminClient>;
type Bucket = ReturnType<Admin["storage"]["from"]>;
type Listed = { name: string; id: string | null; created_at?: string | null };
type Candidate = { path: string; kind: "vehicle" | "inventory_item"; recordId: string };

function chunks<T>(xs: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += CHUNK) out.push(xs.slice(i, i + CHUNK));
  return out;
}

/** Все записи папки постранично; `null` — список не прочитался. */
async function listAll(bucket: Bucket, path: string, search?: string): Promise<Listed[] | null> {
  const out: Listed[] = [];
  for (let offset = 0; ; offset += LIST_PAGE) {
    const { data, error } = await bucket.list(path, { limit: LIST_PAGE, offset, ...(search ? { search } : {}) });
    if (error) return null;
    const page = (data ?? []) as Listed[];
    out.push(...page);
    if (page.length < LIST_PAGE) return out;
  }
}

/** Папки-записи (имя — uuid) внутри `path`. */
async function recordFolders(bucket: Bucket, path: string): Promise<string[] | null> {
  const entries = await listAll(bucket, path);
  if (!entries) return null;
  return entries.filter((e) => !e.id && isUuid(e.name)).map((e) => e.name);
}

/** Какие из id есть строками таблицы. `null` — не прочиталось. */
async function existingIds(admin: Admin, table: "vehicles" | "inventory_items", ids: string[]): Promise<Set<string> | null> {
  const found = new Set<string>();
  for (const part of chunks(ids)) {
    const { data, error } = await readAll<{ id: string }>((from, to) =>
      admin.from(table).select("id").in("id", part).order("id").range(from, to),
    );
    if (error) return null;
    for (const r of data) found.add(r.id);
  }
  return found;
}

/** Пути кандидатов, на которые ссылается хоть одна строка. `null` — не прочиталось. */
async function referencedPaths(admin: Admin, candidates: Candidate[]): Promise<Set<string> | null> {
  const refs = new Set<string>();
  const vehiclePaths = candidates.filter((c) => c.kind === "vehicle").map((c) => c.path);
  const itemCands = candidates.filter((c) => c.kind === "inventory_item");
  const itemPaths = itemCands.map((c) => c.path);
  for (const part of chunks(vehiclePaths)) {
    const { data, error } = await readAll<{ file_path: string | null }>((from, to) =>
      admin.from("vehicle_documents").select("file_path").in("file_path", part).order("id").range(from, to),
    );
    if (error) return null;
    for (const r of data) if (r.file_path) refs.add(r.file_path);
  }
  for (const part of chunks(itemPaths)) {
    for (const col of ["photo_path", "receipt_path"] as const) {
      const { data, error } = await readAll<{ photo_path: string | null; receipt_path: string | null }>((from, to) =>
        admin.from("inventory_items").select("photo_path, receipt_path").in(col, part).order("id").range(from, to),
      );
      if (error) return null;
      for (const r of data) {
        if (r.photo_path) refs.add(r.photo_path);
        if (r.receipt_path) refs.add(r.receipt_path);
      }
    }
  }
  // Журнал вещи хранит прежние пути в `changes` ({from, to}); любая строка
  // журнала, где путь встречается, — ссылка.
  const itemIds = [...new Set(itemCands.map((c) => c.recordId))];
  for (const part of chunks(itemIds)) {
    const { data, error } = await readAll<{ changes: unknown }>((from, to) =>
      admin.from("inventory_events").select("changes").in("item_id", part).order("id").range(from, to),
    );
    if (error) return null;
    for (const r of data) {
      if (!r.changes) continue;
      const text = JSON.stringify(r.changes);
      for (const p of itemPaths) if (text.includes(p)) refs.add(p);
    }
  }
  return refs;
}

export async function sweepTransferOrphans(now = Date.now()): Promise<{ orgs: number; removed: number; errors: number }> {
  const admin = createAdminClient();
  const bucket = admin.storage.from(STORAGE_BUCKETS.documents);

  const links = await readAll<{ company_a: string; company_b: string }>((from, to) =>
    admin.from("company_links").select("company_a, company_b").order("id").range(from, to),
  );
  if (links.error) return { orgs: 0, removed: 0, errors: 1 };
  const companies = [...new Set(links.data.flatMap((l) => [l.company_a, l.company_b]))].filter(isUuid);
  if (companies.length === 0) return { orgs: 0, removed: 0, errors: 0 };

  const orgs = await readAll<{ id: string; parent_id: string | null }>((from, to) =>
    admin
      .from("organizations")
      .select("id, parent_id")
      .or(`id.in.(${companies.join(",")}),parent_id.in.(${companies.join(",")})`)
      .order("id")
      .range(from, to),
  );
  // Журнал передач — до первого удаления: не знаем, какие карточки участвовали
  // в передачах, — не трогаем ничего.
  const journal = await readAll<{ kind: string; source_id: string | null; target_id: string | null }>((from, to) =>
    admin.from("company_transfers").select("kind, source_id, target_id").order("id").range(from, to),
  );
  if (orgs.error || journal.error) return { orgs: 0, removed: 0, errors: 1 };
  const inJournal = { vehicle: new Set<string>(), inventory_item: new Set<string>() };
  for (const t of journal.data) {
    const set = t.kind === "vehicle" ? inJournal.vehicle : t.kind === "inventory_item" ? inJournal.inventory_item : null;
    if (!set) continue;
    if (t.source_id) set.add(t.source_id);
    if (t.target_id) set.add(t.target_id);
  }

  let errors = 0;
  const folders: { kind: Candidate["kind"]; path: string; recordId: string }[] = [];
  for (const org of orgs.data) {
    for (const kind of ["vehicle", "inventory_item"] as const) {
      const parent = kind === "vehicle" ? org.id : `${org.id}/inventory`;
      const ids = await recordFolders(bucket, parent);
      if (!ids) {
        errors += 1;
        continue;
      }
      if (ids.length === 0) continue;
      const existing = await existingIds(admin, kind === "vehicle" ? "vehicles" : "inventory_items", ids);
      if (!existing) return { orgs: orgs.data.length, removed: 0, errors: errors + 1 };
      for (const id of ids) {
        if (existing.has(id) && !inJournal[kind].has(id)) continue; // обычная запись — не наша папка
        folders.push({ kind, path: `${parent}/${id}`, recordId: id });
      }
    }
  }

  const candidates: Candidate[] = [];
  for (const f of folders) {
    const files = await listAll(bucket, f.path, TRANSFER_COPY_PREFIX);
    if (!files) {
      errors += 1;
      continue;
    }
    for (const file of files) {
      if (!file.id || !isTransferCopyName(file.name)) continue;
      const createdAt = Date.parse(file.created_at ?? "");
      if (!Number.isFinite(createdAt) || now - createdAt < MIN_AGE_MS) continue;
      candidates.push({ kind: f.kind, recordId: f.recordId, path: `${f.path}/${file.name}` });
    }
  }
  if (candidates.length === 0) return { orgs: orgs.data.length, removed: 0, errors };

  // Ссылки — ОДИН раз и до первого удаления; не прочитали — не удаляем ничего.
  const referenced = await referencedPaths(admin, candidates);
  if (!referenced) return { orgs: orgs.data.length, removed: 0, errors: errors + 1 };
  const stale = candidates.map((c) => c.path).filter((p) => !referenced.has(p));

  let removed = 0;
  for (const part of chunks(stale)) {
    const { data, error } = await bucket.remove(part);
    if (error) {
      errors += 1;
      continue;
    }
    const n = (data ?? []).length;
    removed += n;
    if (n !== part.length) errors += 1;
  }
  return { orgs: orgs.data.length, removed, errors };
}
