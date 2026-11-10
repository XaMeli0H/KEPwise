// src/lib/demo/year/marktzugang.ts — часть «год работы»: Marktzugang.
//
// Идёт ПОСЛЕ базового сида (seed.ts, блок «Marktzugang»): у него все справки свежие, без файлов
// и без истории — «Alles in Ordnung» и сплошное «ohne Datei». Здесь реестр доводится до вида
// фирмы через год: к каждой справке приложен файл, у части есть прежние версии, а в трекерах
// видны статусы, которые правила выдают сами — не подделка:
//   жёлтый   — Schuldnerverzeichnis (90 дней, 14 до срока) и Krankenkasse TK (3 мес. в PQ-KEP);
//   красный  — Finanzamt-справка старше 6 месяцев для Auftraggeber (для BNetzA/PQ-KEP — 12, там зелёная);
//   серый    — Bonitätsauskunft загружена, но не подтверждена; нет Vorsteuer-справки (missing);
//   «не относится» — Briefbogen по отметке фирмы.
// «Не хватает данных» (undetermined) и «проблема» (находка в документе) не воспроизводим:
// первое — это дыра в профиле фирмы, второе требует распознанного негатива в справке.
// Регистрация в BNetzA остаётся «внесён»: в журнале добавлены промежуточные шаги.
//
// Идемпотентность: свои строки (новые версии, пакеты загрузки, отметка, события) с id от
// `ctx.id` убираются перед вставкой; правки базовых справок — абсолютные значения по типу, а не
// сдвиги, поэтому повтор даёт то же. Файлы кладутся с upsert по детерминированному пути.
import { daysBetween } from "@/lib/marktzugang/dates";
import type { YearCtx, YearPartSummary } from "./context";
import { deleteByIds, insertRows, must } from "./context";
import { uploadMaAll, type MaPlaceholder } from "./marktzugang-files";

interface BaseDoc {
  id: string;
  doc_type: string;
  instance_key: string | null;
  issued_on: string | null;
  valid_until: string | null;
  restricted: boolean;
  status: string;
}

/** Правки базовых справок: ключ `тип|экземпляр` (экземпляр — подстрока, пусто = любой). */
const FILE_STEM: Record<string, string> = {
  BNETZA_AV: "BNetzA_Eingangsbestaetigung",
  GEWERBE: "Gewerbeanmeldung",
  SCHULDNER: "Schuldnerverzeichnis_Auskunft",
  STEUER_FA: "Finanzamt_Unbedenklichkeit",
  STEUER_GEMEINDE: "Gemeindesteueramt",
  STEUER_FA_VERTRETER: "Finanzamt_Vertreter",
  STRAF_ERKL: "Erklaerung_Strafverfahren",
  BRIEFBOGEN: "Briefbogen",
  BONITAET: "Bonitaetsauskunft",
  HRA: "Handelsregisterauszug",
  GZR: "Gewerbezentralregister",
  FZ_FRACHTFUEHRER: "Fuehrungszeugnis_GF",
  VORSTEUER: "Vorsteuerabzug",
  UBB_BG_QUAL: "BG_Unbedenklichkeit_qualifiziert",
  IHK: "IHK_Bescheinigung",
  EIGENERKL_PQ: "Eigenerklaerung_PQ-KEP",
  PQ_CERT: "PQ-KEP_Bescheinigung",
  UB_KK: "Krankenkasse_Unbedenklichkeit",
  BETRIEBSHAFTPFLICHT: "Betriebshaftpflicht_Police",
  VERKEHRSHAFTPFLICHT: "Verkehrshaftung_Police",
};

const ymd = (iso: string) => iso.replace(/-/g, "");

export async function seedYearMarktzugang(ctx: YearCtx): Promise<YearPartSummary> {
  const { admin, companyId, ownerUserId } = ctx;
  const rows: Record<string, number> = {};

  const base = (await must(
    admin
      .from("ma_documents")
      .select("id, doc_type, instance_key, issued_on, valid_until, restricted, status")
      .eq("organization_id", companyId)
      .limit(500),
    "ma documents",
  )) as BaseDoc[];
  if (base.length === 0) return { rows, notes: ["в фирме нет справок Marktzugang — базовый сид не отработал"] };

  // Свои строки, оставшиеся от прошлого запуска, — прочь: сначала версии, потом пакеты загрузки.
  const myDocIds = {
    ubPrevAok: ctx.id("doc:ub_kk_aok_prev"),
    ubPrevTk: ctx.id("doc:ub_kk_tk_prev"),
    ubNewTk: ctx.id("doc:ub_kk_tk_new"),
    pqPrev: ctx.id("doc:pq_cert_prev"),
    schuldnerPrev: ctx.id("doc:schuldner_prev"),
    steuerPrev: ctx.id("doc:steuer_fa_prev"),
    ubbPrev: ctx.id("doc:ubb_bg_prev"),
    hraPrev: ctx.id("doc:hra_prev"),
  };
  const myEventIds = [ctx.id("event:nachforderung"), ctx.id("event:provisional")];
  const myMarkId = ctx.id("mark:briefbogen");
  const mySet = new Set(Object.values(myDocIds));
  const baseDocs = base.filter((d) => !mySet.has(d.id));

  await deleteByIds(admin, "ma_documents", Object.values(myDocIds), "ma versions");
  await deleteByIds(admin, "ma_upload_batches", [...baseDocs.map((d) => ctx.id(`batch:${d.id}`)), ...Object.values(myDocIds).map((id) => ctx.id(`batch:${id}`))], "ma batches");
  await deleteByIds(admin, "ma_registration_events", myEventIds, "ma events");
  await deleteByIds(admin, "ma_item_marks", [myMarkId], "ma mark");

  // Отсутствие Vorsteuer-справки: у Auftraggeber пункт «нет документа» (серый missing).
  const vorsteuer = baseDocs.filter((d) => d.doc_type === "VORSTEUER").map((d) => d.id);
  if (vorsteuer.length) await deleteByIds(admin, "ma_documents", vorsteuer, "ma vorsteuer");
  const docs = baseDocs.filter((d) => d.doc_type !== "VORSTEUER");

  const find = (type: string, inst?: string) => {
    const d = docs.find((x) => x.doc_type === type && (inst === undefined || (x.instance_key ?? "") === inst));
    if (!d) throw new Error(`demo year marktzugang: в базовом сиде нет справки ${type}${inst ? ` · ${inst}` : ""}`);
    return d;
  };

  // ── Сроки базовых справок: абсолютные значения, чтобы повтор не копил сдвиг ──
  const patch = new Map<string, { issued_on?: string; valid_until?: string | null; status?: string }>();
  patch.set(find("STEUER_FA").id, { issued_on: ctx.D(-200) }); // Auftraggeber: 6 мес. → просрочена; BNetzA/PQ-KEP: 12 мес. → ок
  patch.set(find("SCHULDNER").id, { issued_on: ctx.D(-80) }); // 90 дней, предупреждение за 14 → жёлтая
  patch.set(find("UB_KK", "TK").id, { issued_on: ctx.D(-75) }); // PQ-KEP: 3 мес. → жёлтая; Auftraggeber: 6 мес. → ок
  patch.set(find("BETRIEBSHAFTPFLICHT").id, { valid_until: ctx.D(48) }); // страховка кончается через 48 дней
  patch.set(find("BONITAET").id, { issued_on: ctx.D(-6), status: "needs_confirmation" }); // загружена, ждёт подтверждения

  // ── Новые строки: прежние версии (история) и свежая версия на подтверждении ──
  const owner = ownerUserId;
  const prev = (id: string, of: BaseDoc, issuedBack: number, validBack: number | null, note: string) => ({
    id,
    doc_type: of.doc_type,
    instance_key: of.instance_key,
    issued_on: ctx.D(-issuedBack),
    valid_until: validBack == null ? null : ctx.D(-validBack),
    note,
    status: "ok",
    confidence: null as number | null,
    extracted: {} as Record<string, unknown>,
    back: issuedBack,
    // Прежняя версия действовала до выдачи нынешней: файл у неё тоже есть.
    supersededBy: of.id as string | null,
  });
  const news = [
    prev(myDocIds.pqPrev, find("PQ_CERT"), 485, 120, "Vorjahresbescheinigung, ersetzt durch die aktuelle"),
    prev(myDocIds.schuldnerPrev, find("SCHULDNER"), 170, 80, "Vorherige Auskunft (Quartalsprüfung)"),
    prev(myDocIds.steuerPrev, find("STEUER_FA"), 390, 200, "Vorjahresbescheinigung"),
    prev(myDocIds.ubbPrev, find("UBB_BG_QUAL"), 380, 15, "Vorjahr, ersetzt durch die neue Bescheinigung"),
    prev(myDocIds.hraPrev, find("HRA"), 250, null, "Auszug vor dem Umzug ins neue Depot"),
    prev(myDocIds.ubPrevAok, find("UB_KK", "AOK_NORDOST"), 110, null, "Vorquartal"),
    prev(myDocIds.ubPrevTk, find("UB_KK", "TK"), 165, null, "Vorquartal"),
  ];
  const tk = find("UB_KK", "TK");
  const tkNew = {
    id: myDocIds.ubNewTk,
    doc_type: "UB_KK",
    instance_key: "TK",
    issued_on: ctx.D(-3),
    valid_until: null as string | null,
    note: "Neue Bescheinigung der TK — noch nicht geprüft",
    status: "needs_confirmation",
    confidence: 0.91 as number | null,
    extracted: { issuer: "Techniker Krankenkasse", issued_on: ctx.D(-3) } as Record<string, unknown>,
    back: 3,
    supersededBy: null as string | null,
  };
  const allNew = [...news, tkNew];

  // ── Файлы: имена по каталогу типов ──
  const types = (await must(admin.from("ma_doc_types").select("code, name_de").limit(200), "ma doc types")) as { code: string; name_de: string }[];
  const nameOf = new Map(types.map((t) => [t.code, t.name_de]));
  const company = "KEPwise Demo Transport GmbH";

  interface Plan {
    docId: string;
    type: string;
    inst: string | null;
    restricted: boolean;
    issued: string | null;
    fileName: string;
    path: string;
    spec: MaPlaceholder;
    createdAt: string;
  }
  const plans: Plan[] = [];
  const planFor = (docId: string, type: string, inst: string | null, restricted: boolean, issued: string | null, until: string | null, status: string): Plan => {
    const stem = FILE_STEM[type] ?? type;
    const tag = inst && type === "UB_KK" ? `_${inst}` : inst && type === "STEUER_GEMEINDE" ? `_${inst}` : "";
    const fileName = `${stem}${tag}_${issued ? ymd(issued) : "undatiert"}.pdf`;
    const folder = restricted ? "pq-restricted" : "pq";
    const back = issued ? Math.max(0, daysBetween(issued, ctx.today)) : 30;
    return {
      docId,
      type,
      inst,
      restricted,
      issued,
      fileName,
      path: `${companyId}/${folder}/${docId}-${fileName}`,
      createdAt: ctx.past(ctx.T(-back, "09:30")),
      spec: {
        title: nameOf.get(type) ?? type,
        company,
        lines: [
          "Kopie liegt im Dokumentenregister vor.",
          issued ? `Ausgestellt am: ${issued.split("-").reverse().join(".")}` : "",
          until ? `Gültig bis: ${until.split("-").reverse().join(".")}` : "",
          status === "needs_confirmation" ? "Status: wartet auf Bestätigung" : "",
          `Beleg-Nr.: ${docId.slice(0, 8).toUpperCase()}`,
        ].filter(Boolean),
      },
    };
  };
  for (const d of docs) {
    const p = patch.get(d.id);
    plans.push(planFor(d.id, d.doc_type, d.instance_key, d.restricted, p?.issued_on ?? d.issued_on, p && "valid_until" in p ? p.valid_until ?? null : d.valid_until, p?.status ?? d.status));
  }
  for (const n of allNew) plans.push(planFor(n.id, n.doc_type, n.instance_key, false, n.issued_on, n.valid_until, n.status));

  const hashes = await uploadMaAll(admin, plans.map((p) => ({ path: p.path, spec: p.spec })));

  // Пакеты загрузки (как их кладёт приложение: путь файла = путь документа), затем сами строки.
  const batchRows = plans.map((p) => ({
    id: ctx.id(`batch:${p.docId}`),
    organization_id: companyId,
    file_path: p.path,
    // Имя файла закрытого документа — сведения о нём; как в приложении, у пакета оно пустое.
    file_name: p.restricted ? "" : p.fileName,
    file_hash: hashes.get(p.path) as string,
    pages: 1,
    status: "done",
    created_by: owner,
    created_at: p.createdAt,
  }));
  await insertRows(admin, "ma_upload_batches", batchRows, "ma batches");
  rows.ma_upload_batches = batchRows.length;

  const planOf = new Map(plans.map((p) => [p.docId, p]));
  const insertDocs = allNew.map((n) => {
    const p = planOf.get(n.id) as Plan;
    return {
      id: n.id,
      organization_id: companyId,
      doc_type: n.doc_type,
      instance_key: n.instance_key,
      label: "",
      issued_on: n.issued_on,
      valid_until: n.valid_until,
      note: n.note,
      file_path: p.path,
      file_name: p.fileName,
      batch_id: ctx.id(`batch:${n.id}`),
      issuer_name: "",
      extracted: n.extracted,
      confidence: n.confidence,
      status: n.status,
      confirmed_at: n.status === "ok" ? p.createdAt : null,
      confirmed_by: n.status === "ok" ? owner : null,
      supersedes_id: null as string | null,
      restricted: false,
      created_by: owner,
      created_at: p.createdAt,
    };
  });
  await insertRows(admin, "ma_documents", insertDocs, "ma versions");
  rows.ma_documents_new = insertDocs.length;

  // Базовые справки: файл, пакет, срок, цепочка версий. Повтор пишет те же значения.
  const supersedes = new Map<string, string>(); // нынешняя → прежняя
  for (const n of news) if (n.supersededBy) supersedes.set(n.supersededBy, n.id);
  for (const d of docs) {
    const p = planOf.get(d.id) as Plan;
    const x = patch.get(d.id) ?? {};
    const upd: Record<string, unknown> = {
      file_path: p.path,
      file_name: p.fileName,
      batch_id: ctx.id(`batch:${d.id}`),
      created_at: p.createdAt,
      ...x,
    };
    if (supersedes.has(d.id)) upd.supersedes_id = supersedes.get(d.id);
    if (x.status === "needs_confirmation") {
      upd.confirmed_at = null;
      upd.confirmed_by = null;
      upd.confidence = 0.82;
      upd.extracted = { issued_on: x.issued_on, issuer: "Creditreform" };
    } else upd.confirmed_at = p.createdAt;
    const done = await must(admin.from("ma_documents").update(upd).eq("id", d.id).select("id"), `ma doc ${d.doc_type}`);
    if ((done as unknown[]).length !== 1) throw new Error(`demo year marktzugang: справка ${d.doc_type} не обновилась`);
  }
  // Свежая TK на подтверждении указывает на нынешнюю (ещё действующую) версию.
  await must(admin.from("ma_documents").update({ supersedes_id: tk.id }).eq("id", tkNew.id).select("id"), "ma tk supersedes");
  rows.ma_documents_updated = docs.length;

  // ── Отметка «не относится»: Briefbogen по ответу заказчика ──
  await insertRows(
    admin,
    "ma_item_marks",
    [
      {
        id: myMarkId,
        organization_id: companyId,
        list_code: "AUFTRAGGEBER",
        doc_type: "BRIEFBOGEN",
        instance_key: null,
        reason: "Auftraggeber verlangt keinen Briefbogen (Rückfrage per E-Mail)",
        created_by: owner,
        created_at: ctx.T(-60, "11:15"),
      },
    ],
    "ma mark",
  );
  rows.ma_item_marks = 1;

  // ── История регистрации: между «подана» и «внесена» были шаги ──
  await insertRows(
    admin,
    "ma_registration_events",
    [
      { id: myEventIds[0], status: "submitted", happened_on: ctx.D(-178), note: "Nachforderung der BNetzA: Handelsregisterauszug nachgereicht", recorded_at: ctx.T(-178, "09:40") },
      { id: myEventIds[1], status: "provisional", happened_on: ctx.D(-165), note: "Vorläufige Eintragung im Anbieterverzeichnis", recorded_at: ctx.T(-165, "14:05") },
    ].map((e) => ({ ...e, organization_id: companyId, stammnummer: "", recorded_by: owner })),
    "ma events",
  );
  rows.ma_registration_events = 2;

  // ── Итог: что видит трекер (если модуль можно загрузить — в функции Vercel он грузится) ──
  const out: YearPartSummary = { rows };
  try {
    const { getMaStateSystem } = await import("@/lib/marktzugang/query");
    const st = await getMaStateSystem(companyId, ctx.today);
    const s: Record<string, number> = {};
    for (const tr of st.trackers) {
      for (const k of ["green", "yellow", "red", "missing", "unconfirmed", "undetermined", "marked", "problem"] as const) {
        s[k] = (s[k] ?? 0) + tr.counts[k];
      }
    }
    out.statuses = s;
  } catch (e) {
    out.notes = [`итог по трекерам не посчитан: ${(e as Error).message}`];
  }
  return out;
}
