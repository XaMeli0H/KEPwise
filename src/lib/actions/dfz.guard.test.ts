import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";

/**
 * Digitaler Fahrzeugschein (283) — ревью ветки: гарды, которых не видно в типах.
 * Действия читаются по исходнику (как cards.guard): RPC и база здесь не поднимаются.
 */
const actions = readFileSync("src/lib/actions/dfz.ts", "utf8");
const handover = readFileSync("src/lib/actions/vehicle-handover-actions.ts", "utf8");
const migDir = "supabase/migrations";
const m283 = readdirSync(migDir).find((f) => /_283_/.test(f));
const sql = m283 ? readFileSync(`${migDir}/${m283}`, "utf8") : "";

const section = (from: string, to?: string) =>
  actions.slice(actions.indexOf(from), to ? actions.indexOf(to) : undefined);
const voidFn = sql.slice(
  sql.indexOf("function public.void_vehicle_dfz_event"),
  sql.indexOf("revoke all on function public.void_vehicle_dfz_event"),
);

describe("S1: держатель из другой локации (после переезда машины)", () => {
  it("отзыв / подтверждение / «без приложения» не требуют сотрудника активной организации", () => {
    const ctx = section("async function copyContext", "export async function issueDfzCopy");
    expect(ctx).not.toContain("loadEmployee(");
    expect(section("async function copyAction", "async function eventOfOrg")).not.toContain("loadEmployee(");
  });
  it("выдача — по-прежнему только сотруднику активной организации", () => {
    const issue = section("export async function issueDfzCopy", "export async function confirmDfzCopy");
    expect(issue).toContain("loadEmployee(supabase, session.organization!.id, i.employeeId)");
    expect(issue).toContain('"errEmployeeNotFound"');
    expect(issue).toContain("lastOriginalDate: lastOriginalDate(ctx.events)");
  });
});

describe("V1: оригинал с живыми копиями не отменяется", () => {
  it("действие отказывает до RPC, отказ RPC переводится словами", () => {
    const v = section("export async function voidDfzEvent", "// ── Массовые действия");
    expect(v).toMatch(/ev\.kind === "activated" \|\| ev\.kind === "qr_issued"/);
    expect(v).toContain("copiesAfter(events, i.eventId)");
    expect(v).toContain('"errDfzVoidCopiesFirst"');
    expect(actions).toMatch(/includes\("copies_exist"\)\) return "errDfzVoidCopiesFirst"/);
  });
  it("RPC 283 держит то же внутри транзакции", () => {
    expect(m283).toBeTruthy();
    expect(voidFn).toMatch(/v_row\.kind in \('activated', 'qr_issued'\)/);
    expect(voidFn).toContain("raise exception 'copies_exist'");
  });
});

describe("S2: отмена выдачи гасит её подтверждения", () => {
  it("каскад на copy_confirmed той же пары до следующей выдачи / отзыва / «без приложения»", () => {
    expect(voidFn).toMatch(/v_row\.kind = 'copy_issued'/);
    expect(voidFn).toMatch(/e\.kind = 'copy_confirmed' and e\.voided_at is null/);
    expect(voidFn).toMatch(/e\.kind in \('copy_issued', 'copy_revoked', 'copy_waived'\)/);
    expect(voidFn).toContain("v_count := v_count + v_cascade");
    // Каскад по родителю (системные отзывы аннулирования) — на месте.
    expect(voidFn).toContain("parent_event_id = p_event");
  });
  it("проверка после применения в шапке миграции знает про оба гарда", () => {
    expect(sql).toContain("as void_guards;");
  });
});

describe("Массовые действия", () => {
  it("не больше 200 машин за раз — отказ словами", () => {
    expect(actions).toContain("const MANY_MAX = 200;");
    expect(section("export async function activateDfzMany", "async function originalMany")).toContain('"errDfzTooMany"');
    expect(section("async function originalMany", "export async function markDfzQrIssuedMany")).toContain('"errDfzTooMany"');
  });
  it("водитель «без приложения» — своей причиной, а не «копия уже есть»", () => {
    const many = section("export async function activateDfzMany", "async function originalMany");
    expect(many).toMatch(/mine\?\.status === "waived"\) \{\s*skipped\.push\(\{ vehicleId, error: "errDfzDriverWaived" \}\)/);
  });
});

describe("Акт передачи → блок DFZ", () => {
  it("состояние читается по организации и сбой чтения не роняет акт", () => {
    const fn = handover.slice(handover.indexOf("async function readDfzActive"));
    expect(fn.slice(0, 900)).toContain('.eq("organization_id", orgId)');
    expect(fn.slice(0, 900)).toContain("try {");
  });
});
