// scripts/split-combined-handover-acts.ts — разложить старые общие акты замены машины
// (до v0.94.0 один HTML-файл на все ноги) на отдельные немецкие акты: возврат прежней
// машины, сдача донором, выдача новой. Решение владельца 23.10.2026.
//
// Что делает с каждой ногой общего акта:
//   1. читает её строку, подписи (PNG из bucket `signatures`), фото, след пробега и
//      повреждения, открытые на момент подписания (реконструкция по датам);
//   2. собирает новый акт тем же `buildHandoverReportFile`, что и живые акты с 23.10,
//      с пометкой внизу «Neu erstellt am … aus dem gemeinsamen Protokoll …» и ссылкой
//      на оригинал;
//   3. (--apply) переносит подписанный оригинал в `<org>/<id>.orig.html` (байты и хэш те
//      же — журнал хэшей продолжает его подтверждать), кладёт новый акт под `<org>/<id>.html`
//      и пишет в журнал хэшей вторую строку с хэшем нового файла. Оригинал с экрана
//      открывается через `?original=1` на том же адресе акта.
//
// --all дополнительно перевыпускает по-немецки ОДИНОЧНЫЕ старые акты (выдача/возврат), чей
// снимок на другом языке (`<html lang="…">` не `de`): тот же сборщик, пометка «aus dem am …
// unterschriebenen Protokoll». Акты, уже немецкие, не трогает.
//
// Без --apply — только отчёт, что нашлось и что получится; --out <dir> складывает туда
// готовые HTML для глаз. Ничего не удаляет; упал на полпути — оригинал на месте либо под
// старым ключом, либо под `.orig.html`, повторный запуск продолжит с той же ноги (вторая
// строка в журнале хэшей = нога готова).
//
// Проверка после заливки — по метаданным объекта (размер и ETag из базы хранилища), не
// скачиванием: облачный Storage отдаёт файлы через CDN, и сразу после замены скачивание
// возвращает старую копию из кэша (24.10: так остановился первый прогон на проде).
//
//   npx tsx scripts/split-combined-handover-acts.ts [--env .env.local] [--org <uuid>] [--out <dir>] [--all] [--apply]
//
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { buildHandoverReportFile } from "../src/lib/report/handover-report-html";
import { orgDateStr } from "../src/lib/report/report-date";
import { REPORT_LOCALE } from "../src/lib/report/report-locale";
import { combinedGroups, marksOpenAt, planLegs, type HashRow, type LegPlan } from "../src/lib/fleet/split-combined-acts";
import type { DamageMark, DamageType, MarkKind, SketchPoint, VehicleView } from "../src/types/vehicle-inspection";
import type { HandoverReason } from "../src/types/vehicle-handover";
import type { TraceSource } from "../src/lib/telematics/odometer-prefill";

type Args = { env: string; org: string | null; out: string | null; apply: boolean; all: boolean };

function parseArgs(argv: string[]): Args {
  const a: Args = { env: ".env.local", org: null, out: null, apply: false, all: false };
  for (let i = 0; i < argv.length; i++) {
    const v = argv[i];
    if (v === "--apply") a.apply = true;
    else if (v === "--all") a.all = true;
    else if (v === "--env") a.env = argv[++i];
    else if (v === "--org") a.org = argv[++i];
    else if (v === "--out") a.out = argv[++i];
    else throw new Error(`unknown argument: ${v}`);
  }
  return a;
}

function loadEnv(file: string) {
  const raw = readFileSync(resolve(process.cwd(), file), "utf8");
  for (const line of raw.split("\n")) {
    const i = line.indexOf("=");
    if (i < 0 || line.trimStart().startsWith("#")) continue;
    const k = line.slice(0, i).trim();
    const v = line.slice(i + 1).trim();
    if (!(k in process.env)) process.env[k] = v;
  }
}

const sha256 = (buf: Buffer | string) => createHash("sha256").update(buf).digest("hex");
const md5 = (buf: Buffer) => createHash("md5").update(buf).digest("hex");

async function downloadBuffer(sb: SupabaseClient, bucket: string, path: string): Promise<Buffer | null> {
  const { data } = await sb.storage.from(bucket).download(path);
  return data ? Buffer.from(await data.arrayBuffer()) : null;
}

/**
 * Что лежит под ключом — по метаданным из базы хранилища (`list`), минуя CDN: размер и
 * ETag (MD5 содержимого при обычной заливке). Нет объекта — null.
 */
async function objectMeta(sb: SupabaseClient, bucket: string, path: string): Promise<{ size: number | null; etag: string | null } | null> {
  const slash = path.lastIndexOf("/");
  const folder = path.slice(0, slash);
  const name = path.slice(slash + 1);
  const { data, error } = await sb.storage.from(bucket).list(folder, { search: name, limit: 100 });
  if (error) throw new Error(`list ${bucket}/${folder}: ${error.message}`);
  const row = (data ?? []).find((o) => o.name === name);
  if (!row) return null;
  const meta = (row.metadata ?? {}) as { size?: number; eTag?: string };
  const etag = typeof meta.eTag === "string" ? meta.eTag.replace(/"/g, "").toLowerCase() : null;
  return { size: typeof meta.size === "number" ? meta.size : null, etag };
}

/** Залитый файл совпадает с тем, что хотели залить: размер обязателен, MD5 — если ETag его несёт. */
async function uploadedMatches(sb: SupabaseClient, bucket: string, path: string, body: Buffer): Promise<string | null> {
  const meta = await objectMeta(sb, bucket, path);
  if (!meta) return "object not found after upload";
  if (meta.size != null && meta.size !== body.length) return `size ${meta.size} ≠ ${body.length}`;
  if (meta.etag && /^[0-9a-f]{32}$/.test(meta.etag) && meta.etag !== md5(body)) return `etag ${meta.etag} ≠ md5 ${md5(body)}`;
  if (meta.size == null && !meta.etag) return "no size/etag in metadata";
  return null;
}

/** Язык снимка — из `<html lang="…">`; нет атрибута — считаем чужим (старые акты его несли всегда). */
function snapshotLang(html: Buffer): string | null {
  const m = /<html[^>]*\blang="([a-zA-Z-]+)"/.exec(html.subarray(0, 400).toString("utf8"));
  return m ? m[1].toLowerCase() : null;
}

type HandoverRow = {
  id: string;
  organization_id: string;
  vehicle_id: string;
  from_employee_id: string | null;
  to_employee_id: string | null;
  odometer_km: number;
  note: string | null;
  reason: HandoverReason;
  reason_note: string | null;
  status: string;
  created_by: string | null;
  submitted_at: string | null;
  created_at: string;
};

type SigRow = { handover_id: string; role: string; signer_name: string; signature_path: string; signed_at: string };

async function main() {
  const args = parseArgs(process.argv.slice(2));
  loadEnv(args.env);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error(`NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set in ${args.env}`);
  const sb = createClient(url, key, { auth: { persistSession: false } });
  console.log(`${args.apply ? "APPLY" : "DRY RUN"} · ${url}${args.org ? ` · org ${args.org}` : ""}`);

  const locale = REPORT_LOCALE;
  // 1. Журнал хэшей целиком (таблица маленькая: строка на акт), постранично на всякий случай.
  const hashRows: HashRow[] = [];
  for (let from = 0; ; from += 1000) {
    let q = sb
      .from("vehicle_handover_report_hashes")
      .select("handover_id, organization_id, report_html_sha256, created_at")
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + 999);
    if (args.org) q = q.eq("organization_id", args.org);
    const { data, error } = await q;
    if (error) throw new Error(`hash journal: ${error.message}`);
    hashRows.push(...((data ?? []) as HashRow[]));
    if (!data || data.length < 1000) break;
  }
  const { groups: combined, skipped } = combinedGroups(hashRows);
  type Job = { orgId: string; sha256: string; handoverIds: string[]; doneIds: string[]; snapshotAt: string; single: boolean };
  const jobs: Job[] = combined.map((g) => ({ ...g, single: false }));

  // --all: одиночные акты на другом языке — по одной строке в журнале и вне групп замены.
  let singlesChecked = 0;
  if (args.all) {
    const inGroups = new Set(combined.flatMap((g) => [...g.handoverIds, ...g.doneIds]));
    const count = new Map<string, number>();
    for (const r of hashRows) count.set(r.handover_id, (count.get(r.handover_id) ?? 0) + 1);
    const single = hashRows.filter((r) => count.get(r.handover_id) === 1 && !inGroups.has(r.handover_id));
    for (const r of single) {
      singlesChecked++;
      const orig = await downloadBuffer(sb, "reports", `${r.organization_id}/${r.handover_id}.orig.html`);
      const snapshot = orig ?? (await downloadBuffer(sb, "reports", `${r.organization_id}/${r.handover_id}.html`));
      if (!snapshot) {
        console.warn(`[single ${r.handover_id}] no snapshot — skipped`);
        continue;
      }
      if (sha256(snapshot) !== r.report_html_sha256) {
        console.warn(`[single ${r.handover_id}] snapshot hash ≠ journal — skipped`);
        continue;
      }
      if (snapshotLang(snapshot) === locale) continue;
      jobs.push({ orgId: r.organization_id, sha256: r.report_html_sha256, handoverIds: [r.handover_id], doneIds: [], snapshotAt: r.created_at, single: true });
    }
  }
  console.log(
    `hash rows: ${hashRows.length} · combined acts: ${combined.length} · legs already reissued: ${skipped.length}` +
      (args.all ? ` · single acts checked: ${singlesChecked}, not German: ${jobs.length - combined.length}` : ""),
  );
  const groups = jobs;
  if (!groups.length) return;

  let done = 0;
  let failed = 0;
  for (const g of groups) {
    const tag = `[${g.orgId.slice(0, 8)} · ${g.sha256.slice(0, 10)}${g.single ? " · single" : ""}]`;
    const allIds = [...g.handoverIds, ...g.doneIds];
    try {
      // 2. Ноги и всё, что к ним относится (готовые ноги тоже читаем: без них не собрать
      //    строку «Rückgabe … → Übergabe …» у оставшихся).
      const { data: legsRaw, error: legsErr } = await sb
        .from("vehicle_handovers")
        .select("id, organization_id, vehicle_id, from_employee_id, to_employee_id, odometer_km, note, reason, reason_note, status, created_by, submitted_at, created_at")
        .in("id", allIds)
        .eq("organization_id", g.orgId);
      if (legsErr) throw new Error(legsErr.message);
      const legs = (legsRaw ?? []) as HandoverRow[];
      if (legs.length !== allIds.length) throw new Error(`legs in db: ${legs.length}, in journal: ${allIds.length}`);
      if (legs.some((l) => l.status !== "submitted")) throw new Error("a leg is not submitted");

      const vehicleIds = [...new Set(legs.map((l) => l.vehicle_id))];
      const employeeIds = [...new Set(legs.flatMap((l) => [l.from_employee_id, l.to_employee_id]).filter((x): x is string => !!x))];
      const [org, vehicles, employees, sigs, photos, traces, inspections, repairs, profiles] = await Promise.all([
        sb.from("organizations").select("id, name, timezone").eq("id", g.orgId).single(),
        sb.from("vehicles").select("id, plate_number, make, model").in("id", vehicleIds),
        sb.from("employees").select("id, full_name").in("id", employeeIds),
        sb.from("vehicle_handover_signatures").select("handover_id, role, signer_name, signature_path, signed_at").in("handover_id", allIds),
        sb.from("vehicle_handover_photos").select("handover_id, photo_path, created_at").in("handover_id", allIds).order("created_at", { ascending: true }),
        sb.from("odometer_reading_traces").select("record_id, source, telematics_km, telematics_at").eq("process", "handover").in("record_id", allIds),
        sb
          .from("vehicle_damage_inspections")
          .select("id, vehicle_id, status, marks:vehicle_damage_marks(id, view, zone_id, label, damage_type, mark_kind, points, created_at)")
          .in("vehicle_id", vehicleIds)
          .eq("organization_id", g.orgId),
        sb.from("vehicle_damage_repairs").select("vehicle_id, created_at, items:vehicle_damage_repair_items(mark_id)").in("vehicle_id", vehicleIds).eq("organization_id", g.orgId),
        sb.from("profiles").select("id, full_name").in("id", [...new Set(legs.map((l) => l.created_by).filter((x): x is string => !!x))]),
      ]);
      for (const r of [org, vehicles, employees, sigs, photos, traces, inspections, repairs, profiles]) {
        if (r.error) throw new Error(r.error.message);
      }
      const tz = (org.data?.timezone as string | null) ?? null;
      const orgName = (org.data?.name as string) ?? "";
      const vehicleById = new Map((vehicles.data ?? []).map((v) => [v.id as string, v as { id: string; plate_number: string; make: string | null; model: string | null }]));
      const nameById = new Map((employees.data ?? []).map((e) => [e.id as string, e.full_name as string]));
      const performedBy = new Map((profiles.data ?? []).map((p) => [p.id as string, (p.full_name as string | null) || "—"]));
      const sigRows = (sigs.data ?? []) as SigRow[];
      const traceById = new Map<string, TraceSource>(
        ((traces.data ?? []) as { record_id: string; source: "telematics" | "manual"; telematics_km: number | null; telematics_at: string | null }[]).map((t) => [
          t.record_id,
          { source: t.source, telematicsKm: t.telematics_km, telematicsAt: t.telematics_at },
        ]),
      );

      // 3. Оригинал каждой ноги, хэш обязан совпасть с журналом. Лежит либо под основным
      //    ключом (ещё не трогали), либо уже под `.orig.html` (прошлый запуск остановился
      //    после переноса — под основным ключом тогда может быть и новый акт).
      const originals = new Map<string, Buffer>();
      for (const id of g.handoverIds) {
        const orig = await downloadBuffer(sb, "reports", `${g.orgId}/${id}.orig.html`);
        const candidate = orig ?? (await downloadBuffer(sb, "reports", `${g.orgId}/${id}.html`));
        if (!candidate) throw new Error(`no snapshot for ${id}`);
        if (sha256(candidate) !== g.sha256) throw new Error(`snapshot hash mismatch for ${id} (${orig ? ".orig" : "main"})`);
        originals.set(id, candidate);
      }

      const plan = planLegs(
        legs.map((l) => ({
          id: l.id,
          vehicleId: l.vehicle_id,
          plate: vehicleById.get(l.vehicle_id)?.plate_number ?? "?",
          fromEmployeeId: l.from_employee_id,
          toEmployeeId: l.to_employee_id,
          signatureRoles: sigRows.filter((s) => s.handover_id === l.id).map((s) => s.role),
        })),
      );
      const planById = new Map(plan.map((p) => [p.id, p]));
      const reissuedOnStr = orgDateStr(locale, tz);

      type Built = { leg: HandoverRow; plan: LegPlan; html: string; sha: string; summary: string };
      const built: Built[] = [];
      for (const leg of legs.filter((l) => g.handoverIds.includes(l.id))) {
        const p = planById.get(leg.id)!;
        const vehicle = vehicleById.get(leg.vehicle_id);
        if (!vehicle) throw new Error(`vehicle ${leg.vehicle_id} missing`);
        const signedAt = leg.submitted_at ?? leg.created_at;
        const dateStr = orgDateStr(locale, tz, new Date(signedAt));

        const signatures: { name: string; dataUrl: string; signedAtStr: string; roleKey: string }[] = [];
        const legSigs = sigRows.filter((s) => s.handover_id === leg.id);
        const ordered = [...legSigs.filter((s) => s.role !== "company"), ...legSigs.filter((s) => s.role === "company")];
        for (const s of ordered) {
          const png = await downloadBuffer(sb, "signatures", s.signature_path);
          if (!png) throw new Error(`signature file missing: ${s.signature_path}`);
          signatures.push({
            name: s.signer_name,
            dataUrl: `data:image/png;base64,${png.toString("base64")}`,
            signedAtStr: orgDateStr(locale, tz, new Date(s.signed_at)),
            roleKey: s.role === "company" ? "handoverRoleCompany" : "handoverRoleDriver",
          });
        }
        if (!signatures.length) throw new Error(`leg ${leg.id} has no signatures`);

        const legPhotos: { num: number; dataUrl: string }[] = [];
        for (const [i, ph] of ((photos.data ?? []) as { handover_id: string; photo_path: string }[]).filter((x) => x.handover_id === leg.id).entries()) {
          const jpg = await downloadBuffer(sb, "damage-photos", ph.photo_path);
          if (jpg) legPhotos.push({ num: i + 1, dataUrl: `data:image/jpeg;base64,${jpg.toString("base64")}` });
          else console.warn(`${tag} photo missing: ${ph.photo_path}`);
        }

        type InspRow = { id: string; vehicle_id: string; status: string; marks: { id: string; view: string; zone_id: string; label: string; damage_type: string | null; mark_kind: string; points: SketchPoint[] | null; created_at: string }[] };
        const markRows = ((inspections.data ?? []) as unknown as InspRow[])
          .filter((i) => i.vehicle_id === leg.vehicle_id)
          .flatMap((i) =>
            (i.marks ?? []).map((m) => ({
              id: m.id,
              createdAt: m.created_at,
              inspectionSubmitted: i.status === "submitted",
              mark: {
                view: m.view as VehicleView,
                zoneId: m.zone_id,
                label: m.label,
                damageType: (m.damage_type as DamageType | null) ?? null,
                markKind: m.mark_kind as MarkKind,
                points: m.points,
              } satisfies DamageMark,
            })),
          );
        type RepairRow = { vehicle_id: string; created_at: string; items: { mark_id: string }[] };
        const closures = ((repairs.data ?? []) as unknown as RepairRow[])
          .filter((r) => r.vehicle_id === leg.vehicle_id)
          .flatMap((r) => (r.items ?? []).map((it) => ({ markId: it.mark_id, closedAt: r.created_at })));
        const openMarks = marksOpenAt(markRows, closures, g.snapshotAt);

        const driverName = (p.driverEmployeeId && nameById.get(p.driverEmployeeId)) || "—";
        const file = buildHandoverReportFile(locale, {
          orgName,
          dateStr,
          kind: p.kind,
          plate: vehicle.plate_number,
          vehicleName: [vehicle.make, vehicle.model].filter(Boolean).join(" ").trim() || null,
          driverName,
          performedByName: (leg.created_by && performedBy.get(leg.created_by)) || "—",
          reason: leg.reason,
          reasonNote: leg.reason_note,
          odometerKm: leg.odometer_km,
          odometerTrace: traceById.get(leg.id),
          note: leg.note,
          openMarks,
          photos: legPhotos,
          replacement: p.replacement,
          driverAbsent: p.driverAbsent || undefined,
          signatures,
          sessionId: leg.id,
          reissued: {
            reissuedOnStr,
            originalDateStr: dateStr,
            originalHref: `/fleet/${leg.vehicle_id}/handover-report/${leg.id}?original=1`,
            from: g.single ? "single" : "combined",
          },
        });
        built.push({
          leg,
          plan: p,
          html: file.html,
          sha: sha256(file.html),
          summary: `${p.kind.padEnd(6)} ${vehicle.plate_number.padEnd(12)} ${driverName}${p.driverAbsent ? " (abwesend)" : ""} · ${leg.odometer_km} km · sigs ${signatures.length} · marks ${openMarks.length} · photos ${legPhotos.length}${p.replacement ? ` · ${p.replacement.fromPlate} → ${p.replacement.toPlate}` : ""}`,
        });
      }

      console.log(`\n${tag} ${orgName} · signed ${legs[0].submitted_at ?? legs[0].created_at}${g.doneIds.length ? ` · already done: ${g.doneIds.length}` : ""}`);
      for (const b of built) console.log(`  ${b.leg.id}  ${b.summary}`);
      if (args.out) {
        mkdirSync(args.out, { recursive: true });
        for (const b of built) writeFileSync(resolve(args.out, `${b.leg.id}.${b.plan.kind}.html`), b.html);
        writeFileSync(resolve(args.out, `${g.handoverIds[0]}.original.html`), originals.get(g.handoverIds[0])!);
      }

      if (!args.apply) continue;

      // 4. Применение, нога за ногой: оригинал → .orig.html, новый → <id>.html, строка в
      //    журнал. Проверка — по метаданным объекта (CDN после замены ещё отдаёт старое).
      //    Любой сбой — стоп: оригинал цел.
      for (const b of built) {
        const id = b.leg.id;
        const origPath = `${g.orgId}/${id}.orig.html`;
        const mainPath = `${g.orgId}/${id}.html`;
        const original = originals.get(id)!;
        if (!(await objectMeta(sb, "reports", origPath))) {
          const up = await sb.storage.from("reports").upload(origPath, original, { contentType: "text/html; charset=utf-8", upsert: false });
          if (up.error) throw new Error(`upload original ${id}: ${up.error.message}`);
        }
        const origProblem = await uploadedMatches(sb, "reports", origPath, original);
        if (origProblem) throw new Error(`original copy of ${id} does not verify (${origProblem}) — stop`);

        const body = Buffer.from(b.html, "utf8");
        const upNew = await sb.storage.from("reports").upload(mainPath, body, { contentType: "text/html; charset=utf-8", upsert: true });
        if (upNew.error) throw new Error(`upload split act ${id}: ${upNew.error.message}`);
        const newProblem = await uploadedMatches(sb, "reports", mainPath, body);
        if (newProblem) throw new Error(`split act of ${id} does not verify (${newProblem}) — stop`);

        const ins = await sb.from("vehicle_handover_report_hashes").insert({ organization_id: g.orgId, handover_id: id, report_html_sha256: b.sha });
        if (ins.error) throw new Error(`journal row for ${id}: ${ins.error.message}`);
        console.log(`  ✓ ${id} split (${b.sha.slice(0, 10)}), original kept as .orig.html`);
      }
      done++;
    } catch (e) {
      failed++;
      console.error(`${tag} FAILED: ${e instanceof Error ? e.message : String(e)}`);
      if (args.apply) {
        console.error("stopping — fix and re-run; nothing is lost (original under <id>.html or <id>.orig.html)");
        process.exitCode = 1;
        return;
      }
    }
  }
  console.log(`\n${args.apply ? `applied: ${done}` : `would split: ${groups.length - failed}`} · failed: ${failed}`);
  if (failed) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
