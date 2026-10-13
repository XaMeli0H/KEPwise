// Сторож «подписанная ведомость неизменна, каждая разрешённая правка — в
// журнале» (требование владельца 28.09, спек § 16).
//
// Электронная подпись под инструктажем годится как доказательство, пока после
// подписи ни подписи, ни документ нельзя изменить НЕЗАМЕТНО, а каждая ещё
// разрешённая правка хранит кто/что/когда. Здесь перечислены ВСЕ пути, которыми
// можно что-то поменять, и для каждого — чем он держится. Новый путь (действие,
// политика бакета, правка стража) без строки здесь роняет тест.
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";

const MIGRATIONS = "supabase/migrations";
const sqlFiles = readdirSync(MIGRATIONS)
  .filter((f) => f.endsWith(".sql"))
  .sort();
const m200 = readFileSync(`${MIGRATIONS}/${sqlFiles.find((f) => f.includes("_200_"))}`, "utf8");
const actions = readFileSync("src/lib/actions/briefings.ts", "utf8");
const route = readFileSync("src/app/api/reports/briefing/route.ts", "utf8");
const uploads = readFileSync("src/lib/actions/uploads.ts", "utf8");

/** Тело экспортированной функции действия — до следующего `export`. */
function body(name: string): string {
  const start = actions.indexOf(`export async function ${name}(`);
  if (start < 0) throw new Error(`нет действия ${name}`);
  const next = actions.indexOf("\nexport ", start + 1);
  return actions.slice(start, next < 0 ? undefined : next);
}

/**
 * Все действия записи раздела и то, что они меняют. Чтения (list/get/…)
 * ничего не меняют. Каждое действие записи обязано писать событие журнала с
 * автором (сессия) и «что было → что стало»; время — у строки журнала.
 */
const WRITE_ACTIONS: Record<string, string> = {
  createBriefing: "новая ведомость (черновик) и её строки pending",
  createHiringBriefings: "приёмные ведомости на одного",
  signParticipant: "pending → signed, файл подписи",
  markParticipantPaper: "pending → paper, фото только подписи",
  markParticipantAbsent: "pending → absent",
  reopenParticipant: "absent → pending",
  voidParticipantSignature: "signed/paper → voided + новая строка pending",
  markRemainingAbsent: "все pending → absent",
  closeBriefing: "draft → closed (+ дата/время и подпись проводившего у листа)",
  annulBriefing: "draft/closed → annulled",
  deleteDraftBriefing: "черновик без подписей — удаление",
  recomposeParticipants: "черновик по должностям — состав",
  removePendingParticipant: "поимённый черновик — убрать pending",
  attachPaperSheet: "pending → paper, один скан листа",
};

describe("неизменность подписей: действия", () => {
  it("список действий записи полон: каждое экспортированное действие — либо запись из списка, либо чтение", () => {
    const exported = [...actions.matchAll(/export async function (\w+)\(/g)].map((m) => m[1]);
    const reads = ["listBriefings", "getBriefing", "getRoundList", "getCoverage"];
    const unknown = exported.filter((n) => !(n in WRITE_ACTIONS) && !reads.includes(n));
    expect(unknown, `новое действие без строки в WRITE_ACTIONS: ${unknown.join(", ")}`).toEqual([]);
  });

  it.each(Object.keys(WRITE_ACTIONS))("%s пишет событие журнала", (name) => {
    expect(body(name)).toContain("recordAuditEvent(");
  });

  it("правки статуса пишут «что было → что стало»", () => {
    for (const name of [
      "signParticipant",
      "markParticipantPaper",
      "markParticipantAbsent",
      "reopenParticipant",
      "voidParticipantSignature",
      "markRemainingAbsent",
      "annulBriefing",
      "attachPaperSheet",
      "closeBriefing",
    ]) {
      expect(body(name), name).toMatch(/from_status/);
    }
  });

  it("отмена подписи пишет, ЧТО отменено: файл и время прежней подписи", () => {
    const b = body("voidParticipantSignature");
    expect(b).toContain("signature_path: current.signature_path");
    expect(b).toContain("signed_at: current.signed_at");
  });

  it("закрытие записывает отпечаток в хэш-журнал, а момент листа — в событие", () => {
    const b = body("closeBriefing");
    expect(b).toContain("recordSeal(");
    expect(b).toContain("held_at: heldAt");
    expect(b).toContain("briefing_date: { from: stored.briefing_date, to: newDate }");
  });

  it("причина отсутствия (бывает «krank» — ст. 9 DSGVO) в журнал не попадает", () => {
    expect(body("markParticipantAbsent")).not.toMatch(/payload: \{[^}]*reason: input\.reason/);
    expect(body("markRemainingAbsent")).not.toMatch(/payload: \{[^}]*\breason\b/);
  });

  it("текст ведомости не обрезается молча: длинное — отказ (BS6)", () => {
    expect(actions).toContain('throw new ActionError("briefingTextTooLong")');
  });

  it("служебным ключом из бакета подписей убирается только то, на что никто не ссылается (BS1, BS3)", () => {
    // Прямой remove() пользовательским клиентом в бакете подписей бесполезен
    // (политики удаления нет), а служебным — только через проверку ссылок.
    expect(actions).not.toMatch(/storage\s*\.from\(STORAGE_BUCKETS\.signatures\)\s*\.remove/);
    expect(actions).not.toMatch(/removeUploadedObject\([^)]*signatures/);
    expect(body("attachPaperSheet")).toContain("signatureReferenced(");
    // Уборка «ненужной загрузки» с экрана — тоже только несвязанного файла.
    expect(uploads).toMatch(/if \(error \|\| used\?\.length\) return \{ ok: false \}/);
  });
});

describe("неизменность подписей: база (миграция 200 поверх 153/155/165/166)", () => {
  it("строка участника после подписи неизменна целиком, время и автор отмены — от базы", () => {
    expect(m200).toContain("create trigger zz_staff_briefing_participants_seal_guard");
    for (const col of ["job_role", "cycle_months", "signer_name", "signature_path", "signed_at", "confirm_locale", "absent_reason"]) {
      expect(m200).toMatch(new RegExp(`old\\.${col}`));
    }
    expect(m200).toContain("new.voided_at := now();");
    expect(m200).toContain("new.voided_by := auth.uid();");
    // Время подписи у клиента — часы базы, не браузера.
    expect(m200).toMatch(/current_user in \('authenticated', 'anon'\)[^;]*\n\s*new\.signed_at := now\(\);/);
  });

  it("закрытая ведомость: момент листа, подпись проводившего и автор закрытия — только переходом draft → closed", () => {
    expect(m200).toContain("create trigger zz_staff_briefings_shape_guard");
    expect(m200).toMatch(/\(new\.held_at, new\.instructor_signature_path, new\.instructor_signed_at, new\.closed_by\)/);
    expect(m200).toContain("new.closed_by := auth.uid();");
    expect(m200).toContain("'briefing_mode_immutable'");
    expect(m200).toMatch(/new\.variant is distinct from old\.variant\s+and not \(old\.status = 'draft' and new\.status = 'draft'\)/);
  });

  it("хэш-журнал Nachweis только растёт и пишется сервером", () => {
    expect(m200).toContain("create table if not exists public.staff_briefing_report_hashes");
    expect(m200).toContain("revoke insert, update, delete, truncate on public.staff_briefing_report_hashes from anon, authenticated;");
    expect(m200).toContain("create trigger staff_briefing_report_hashes_append_only");
  });

  it("бакет подписей: у клиента нет ни одной политики UPDATE/DELETE (файлы — только вставка)", () => {
    const all = sqlFiles.map((f) => readFileSync(`${MIGRATIONS}/${f}`, "utf8").replace(/--.*$/gm, "")).join("\n");
    const policies = [...all.matchAll(/create policy[\s\S]*?;/gi)].map((m) => m[0]);
    const bad = policies.filter(
      (p) =>
        /on storage\.objects/i.test(p) &&
        /for\s+(update|delete|all)\b/i.test(p) &&
        !/as restrictive/i.test(p) &&
        /'signatures'/.test(p),
    );
    expect(bad).toEqual([]);
    // Запись в папку ведомости — только черновику и только с правом compliance: edit.
    expect(m200).toContain('create policy "signatures briefing uploads need compliance edit" on storage.objects');
  });

  it("материал закрытой ведомости из бакета не удалить (иначе подмена под тем же путём)", () => {
    expect(m200).toContain('create policy "briefing materials of closed briefings are kept" on storage.objects');
  });
});

describe("неизменность подписей: Nachweis", () => {
  it("выгрузка печатает отпечаток, сверяет с записанным при закрытии и пишет SHA-256 PDF под id выгрузки", () => {
    expect(route).toContain("computeSeal(");
    expect(route).toContain("sealedHash(");
    expect(route).toContain("recordExportHash(");
    expect(route).toContain("seal: { exportId, current: currentSeal, sealed: closedSeal }");
  });

  it("файлы подписей читаются служебным ключом только из папки этой ведомости (BS2)", () => {
    expect(route).toContain("const folder = briefingFileFolder(orgId, briefingId);");
    expect(route).toContain("if (!ownPath(row.signature_path))");
  });
});
