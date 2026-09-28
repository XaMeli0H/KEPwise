// src/lib/marktzugang/query.ts — чтение Marktzugang v2. Единственный I/O-файл модуля.
//
// Всё — на уровне КОМПАНИИ (головной организации, 207): депо видит реестр своей
// компании. Права решает база хелперами `ma_read/edit/admin_company_ids`, и
// экран спрашивает их же — иначе кнопка обещала бы то, что политика отклонит.
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { readAll } from "@/lib/supabase/paged";
import type {
  HealthInsurer,
  MaCompanyProfile,
  MaDirector,
  MaDocType,
  MaDocument,
  MaItemMark,
  MaList,
  MaListItem,
  MaRegistrationEvent,
  MaSubcontractor,
  MaUploadBatch,
} from "@/types/database";
import { currentInsurer, deriveFacts, type FleetRow, type HeadcountRow } from "./facts";
import {
  buildTrackers,
  registrationView,
  BNETZA_PROVISIONAL_UNTIL,
  type EngineCatalog,
  type EngineDoc,
  type EngineFacts,
  type RegistrationView,
  type Tracker,
} from "./trackers";

export type MaCatalog = EngineCatalog & {
  insurers: ReadonlyMap<string, HealthInsurer>;
  /** Общий срок временного разрешения BNetzA — параметр правила R-F7. */
  provisionalUntil: string;
};

/** Справочники общие для всех фирм (208) — один раз на запрос. */
export const getMaCatalog = cache(async (): Promise<MaCatalog> => {
  const supabase = await createClient();
  const [types, lists, items, insurers, rule] = await Promise.all([
    supabase.from("ma_doc_types").select("*").order("sort_order"),
    supabase.from("ma_lists").select("*").order("sort_order"),
    supabase.from("ma_list_items").select("*").order("list_code").order("sort_order"),
    supabase.from("health_insurers").select("*").order("name"),
    supabase.from("ma_rules").select("params").eq("code", "R-F7").maybeSingle(),
  ]);
  for (const r of [types, lists, items, insurers]) if (r.error) throw new Error(r.error.message);
  const params = (rule.data?.params ?? {}) as { provisional_until?: string };
  return {
    docTypes: new Map(((types.data ?? []) as MaDocType[]).map((t) => [t.code, t])),
    lists: (lists.data ?? []) as MaList[],
    items: (items.data ?? []) as MaListItem[],
    insurers: new Map(((insurers.data ?? []) as HealthInsurer[]).map((h) => [h.code, h])),
    provisionalUntil: params.provisional_until ?? BNETZA_PROVISIONAL_UNTIL,
  };
});

export type MaRights = {
  companyId: string;
  canRead: boolean;
  /** Право базы на запись (без учёта подписки — её добавляет страница через canWrite). */
  canEdit: boolean;
  /** Админ головной организации (и провайдер в сеансе поддержки): удаление любой обычной записи. */
  isCompanyAdmin: boolean;
  /** Документы высокой чувствительности: админ головной БЕЗ сеанса поддержки (207). */
  canSeeRestricted: boolean;
};

/** Права на реестр компании — теми же хелперами, что у политик (207). */
export const getMaRights = cache(async (companyId: string): Promise<MaRights> => {
  const supabase = await createClient();
  const [read, edit, admin, restricted] = await Promise.all([
    supabase.rpc("ma_read_company_ids"),
    supabase.rpc("ma_edit_company_ids"),
    supabase.rpc("ma_admin_company_ids"),
    supabase.rpc("ma_restricted_company_ids"),
  ]);
  const has = (r: { data: unknown }) => ((r.data as string[] | null) ?? []).includes(companyId);
  return {
    companyId,
    canRead: has(read),
    canEdit: has(edit),
    isCompanyAdmin: has(admin),
    canSeeRestricted: has(restricted),
  };
});

const DOC_COLUMNS =
  "id, organization_id, doc_type, legacy_doc_type, instance_key, label, issued_on, valid_until, file_path, file_name, note, " +
  "batch_id, page_from, page_to, issuer_name, extracted, confidence, confirmed_at, confirmed_by, status, supersedes_id, " +
  "restricted, created_by, created_at, updated_at";

/** Документ, который вызывающий видит строкой, или сводка закрытого (без файла и заметки). */
export type MaDocView = MaDocument & {
  /** Закрытый документ, строку которого вызывающему не видно: есть / даты — да, файл — нет. */
  hiddenRestricted?: boolean;
};

export type MaState = {
  rights: MaRights;
  catalog: MaCatalog;
  profile: MaCompanyProfile | null;
  documents: MaDocView[];
  marks: MaItemMark[];
  directors: MaDirector[];
  batches: MaUploadBatch[];
  events: MaRegistrationEvent[];
  headcount: HeadcountRow[];
  fleet: FleetRow[];
  gaps: { gap: string; n: number }[];
  gemeinden: string[];
  facts: EngineFacts;
  trackers: Tracker[];
  registration: RegistrationView;
  /** «Сегодня» в поясе фирмы — на него посчитаны трекеры. */
  today: string;
};

/**
 * Полное состояние Marktzugang компании на сегодня. Независимые запросы —
 * одной волной. Документы высокой чувствительности, которых вызывающему не
 * видно строкой (П8), подтягиваются сервером служебным ключом ТОЛЬКО как
 * «есть / даты» — иначе трекер у кадровика врал бы «не загружено».
 */
export const getMaState = cache(async (companyId: string, today: string): Promise<MaState> => {
  const supabase = await createClient();
  const [rights, catalog, profile, docs, marks, directors, batches, events, headcount, fleet, gaps] = await Promise.all([
    getMaRights(companyId),
    getMaCatalog(),
    supabase.from("ma_company_profiles").select("*").eq("organization_id", companyId).maybeSingle(),
    readAll<MaDocument>((from, to) =>
      supabase
        .from("ma_documents")
        .select(DOC_COLUMNS)
        .eq("organization_id", companyId)
        .order("created_at", { ascending: false })
        .order("id")
        .range(from, to) as unknown as PromiseLike<{ data: MaDocument[] | null; error: { message: string } | null }>,
    ),
    supabase
      .from("ma_item_marks")
      .select("id, organization_id, list_code, doc_type, instance_key, reason, created_by, created_at, removed_at")
      .eq("organization_id", companyId)
      .is("removed_at", null),
    supabase.from("ma_directors").select("*").eq("organization_id", companyId).order("full_name"),
    supabase
      .from("ma_upload_batches")
      .select("id, organization_id, file_path, file_name, file_hash, pages, status, result, discarded_at, created_by, created_at, updated_at")
      .eq("organization_id", companyId)
      .is("discarded_at", null)
      .order("created_at", { ascending: false })
      .limit(200),
    supabase
      .from("ma_registration_events")
      .select("*")
      .eq("organization_id", companyId)
      .order("recorded_at", { ascending: false })
      .limit(50),
    supabase.rpc("ma_headcount", { p_company: companyId, p_on: today }),
    supabase.rpc("ma_fleet", { p_company: companyId, p_on: today }),
    supabase.rpc("ma_data_gaps", { p_company: companyId }),
  ]);
  if (docs.error) throw new Error(docs.error.message);
  for (const r of [profile, marks, directors, batches, events, headcount, fleet, gaps]) {
    if (r.error) throw new Error(r.error.message);
  }

  // Вторая волна — служебным ключом, только после подтверждённого права на реестр.
  const [sites, hidden] = await Promise.all([
    readSites(companyId, rights.canRead),
    rights.canRead && !rights.canSeeRestricted ? readHiddenRestricted(companyId) : Promise.resolve([]),
  ]);
  const documents: MaDocView[] = [...docs.data, ...hidden];

  const profileRow = (profile.data as MaCompanyProfile | null) ?? null;
  const directorRows = (directors.data ?? []) as MaDirector[];
  const facts = deriveFacts({
    profile: profileRow,
    headcount: (headcount.data ?? []) as HeadcountRow[],
    fleet: (fleet.data ?? []) as FleetRow[],
    directors: directorRows,
    gemeinden: sites,
    insurers: catalog.insurers,
    today,
  });
  const markRows = (marks.data ?? []) as MaItemMark[];
  const trackers = buildTrackers({
    catalog,
    // Справка слитой кассы засчитывается преемнику: старые справки действуют
    // (208), а ждут их уже от него (IKK BB → IKK gesund plus с 01.10.2026).
    docs: documents.map(toEngineDoc).map((d) =>
      d.instance_key && catalog.docTypes.get(d.doc_type)?.instance_kind === "insurer"
        ? { ...d, instance_key: currentInsurer(d.instance_key, catalog.insurers, today) }
        : d,
    ),
    marks: markRows.map((m) => ({
      id: m.id,
      list_code: m.list_code,
      doc_type: m.doc_type,
      instance_key: m.instance_key,
      reason: m.reason,
    })),
    facts,
    today,
  });

  return {
    rights,
    catalog,
    profile: profileRow,
    documents,
    marks: markRows,
    directors: directorRows,
    // Файлы закрытых документов — только админу: имя файла («Führungszeugnis_…») —
    // уже сведения о закрытом документе (П8, ревью 29.09). Исходник пакета на
    // распознавании тоже лежит в закрытой папке (этап 3), но это загрузка
    // самого человека — её видно, иначе нечего «Повторить».
    batches: ((batches.data ?? []) as MaUploadBatch[]).filter(
      (b) =>
        rights.canSeeRestricted ||
        !(b.file_path ?? "").startsWith(`${companyId}/pq-restricted/`) ||
        // Исходник на распознавании — по статусу, не по имени файла: ручная
        // закрытая загрузка с «-package.» в имени иначе прошла бы (QA этапа 3).
        b.status === "processing" ||
        b.status === "failed",
    ),
    events: (events.data ?? []) as MaRegistrationEvent[],
    headcount: (headcount.data ?? []) as HeadcountRow[],
    fleet: (fleet.data ?? []) as FleetRow[],
    gaps: ((gaps.data ?? []) as { gap: string; n: number }[]).filter((g) => g.n > 0),
    gemeinden: sites,
    facts,
    trackers,
    registration: registrationView(profileRow, today, catalog.provisionalUntil),
    today,
  };
});

export function toEngineDoc(d: MaDocument): EngineDoc {
  return {
    id: d.id,
    doc_type: d.doc_type,
    instance_key: d.instance_key,
    status: d.status,
    issued_on: d.issued_on,
    valid_until: d.valid_until,
    created_at: d.created_at,
    restricted: d.restricted,
  };
}

/**
 * Общины площадок компании (210). Организации депо человеку из головной по RLS
 * видны не всегда, а община — не секрет: читаем служебным ключом после того,
 * как право на реестр компании подтверждено.
 */
async function readSites(companyId: string, allowed: boolean): Promise<string[]> {
  if (!allowed) return [];
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return [];
  }
  const { data } = await admin
    .from("organizations")
    .select("gemeinde")
    .or(`id.eq.${companyId},parent_id.eq.${companyId}`);
  return ((data ?? []) as { gemeinde: string | null }[]).map((o) => o.gemeinde ?? "").filter((g) => g.trim() !== "");
}

/** Закрытые документы без файла, заметки и распознанного — только для трекера. */
async function readHiddenRestricted(companyId: string): Promise<MaDocView[]> {
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return [];
  }
  const { data } = await admin
    .from("ma_documents")
    .select("id, organization_id, doc_type, instance_key, issued_on, valid_until, status, restricted, batch_id, created_at, updated_at")
    .eq("organization_id", companyId)
    .eq("restricted", true);
  return ((data ?? []) as Partial<MaDocument>[]).map((d) => ({
    id: d.id as string,
    organization_id: d.organization_id as string,
    doc_type: d.doc_type as string,
    legacy_doc_type: null,
    instance_key: d.instance_key ?? null,
    label: "",
    issued_on: d.issued_on ?? null,
    valid_until: d.valid_until ?? null,
    file_path: null,
    file_name: "",
    note: "",
    batch_id: d.batch_id ?? null,
    page_from: null,
    page_to: null,
    issuer_name: "",
    extracted: {},
    confidence: null,
    confirmed_at: null,
    confirmed_by: null,
    status: d.status ?? "needs_confirmation",
    supersedes_id: null,
    restricted: true,
    created_by: null,
    created_at: d.created_at as string,
    updated_at: d.updated_at as string,
    hiddenRestricted: true,
  }));
}

/** Субподрядчики компании — действующие и в архиве (архив — чтобы вернуть по ошибке убранного). */
export async function getMaSubcontractors(companyId: string): Promise<MaSubcontractor[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("ma_subcontractors")
    .select("*")
    .eq("organization_id", companyId)
    .order("name");
  if (error) throw new Error(error.message);
  return (data ?? []) as MaSubcontractor[];
}

/** Название экземпляра: касса по справочнику, GF по имени, община как есть. */
export function instanceLabel(
  kind: MaDocType["instance_kind"],
  key: string | null,
  catalog: Pick<MaCatalog, "insurers">,
  directors: Pick<MaDirector, "id" | "full_name">[],
): string {
  if (!key) return "";
  if (kind === "insurer") return catalog.insurers.get(key)?.name ?? key;
  if (kind === "director") return directors.find((d) => d.id === key)?.full_name ?? "—";
  return key;
}

/** Организации компании: головная и её депо — служебным ключом (депо головному не всегда видны). */
export async function companyOrgIds(companyId: string): Promise<string[]> {
  const { data } = await createAdminClient()
    .from("organizations")
    .select("id")
    .or(`id.eq.${companyId},parent_id.eq.${companyId}`);
  return ((data ?? []) as { id: string }[]).map((o) => o.id);
}

/** Путь лежит в папке Marktzugang (`pq` или `pq-restricted`) одной из организаций компании. */
export function inMaFolder(path: string, orgIds: readonly string[], restricted = false): boolean {
  if (path.includes("..")) return false;
  const [org, folder] = path.split("/");
  return orgIds.includes(org) && (folder === "pq" || (restricted && folder === "pq-restricted"));
}

/**
 * Подписанные ссылки на файлы реестра — служебным ключом ПОСЛЕ проверки права
 * на реестр компании (спек П2). Пользовательским клиентом не выйдет: файлы,
 * загруженные до v2 в депо, лежат в `<depot>/pq/`, а правило хранилища 209
 * пускает в `pq` только по id компании. Закрытые документы сюда не попадают —
 * их открывает только `openMaRestrictedFile` с записью в журнал.
 */
export async function signMaFiles(
  rights: Pick<MaRights, "canRead" | "companyId">,
  docs: readonly { file_path: string | null; restricted: boolean }[],
  extraPaths: readonly string[] = [],
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (!rights.canRead) return map;
  const orgIds = await companyOrgIds(rights.companyId);
  const paths = [
    ...new Set([
      ...docs.filter((d) => d.file_path && !d.restricted).map((d) => d.file_path as string),
      ...extraPaths,
    ]),
  ].filter((p) => inMaFolder(p, orgIds));
  if (paths.length === 0) return map;
  const { data } = await createAdminClient().storage.from("documents").createSignedUrls(paths, 3600);
  for (const item of data ?? []) if (item.path && item.signedUrl) map.set(item.path, item.signedUrl);
  return map;
}
