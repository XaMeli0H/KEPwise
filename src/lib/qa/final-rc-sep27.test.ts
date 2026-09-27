import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { isGone, type BoardEmployee } from "@/lib/tourenplanung/board";
import { NIGHTLY_CRON_JOB, isNightlyCronDetail } from "@/lib/activity/cron-health";
import { POSITIONS_CRON_JOB } from "@/lib/telematics/positions-cron";

/**
 * Финальная волна релиза 0.46.0 (qa/night-2026-09-27-findings.md, FINAL QA*).
 * Большая часть — правила по исходнику: каждое из них уже один раз «работало»
 * без результата (ноль строк, чужой статус крона, UTC-день), и потерять их легко.
 */
const read = (f: string) => readFileSync(f, "utf8");

describe("F-R1: «Авто сломалось» без права автопарка", () => {
  const src = read("src/lib/actions/maintenance.ts");

  it("статус машины меняет только помощник: право автопарка и сверка числа строк", () => {
    const helper = src.slice(src.indexOf("async function setVehicleStatusFromRepair"));
    expect(helper).toContain('if (!canEditModule(session, "fleet")) return false;');
    expect(helper.slice(0, 1200)).toContain('.select("id")');
    expect(helper.slice(0, 1200)).toContain('throw new ActionError("errNoRightsHere")');
    // Прямых UPDATE машины мимо помощника в файле нет.
    const directUpdates = src.match(/from\("vehicles"\)\s*\.update\(/g) ?? [];
    expect(directUpdates.length).toBe(1);
  });

  it("поломка без права автопарка отказывает ДО записи ремонта", () => {
    const save = src.slice(src.indexOf("export async function saveRepair"));
    const gate = save.indexOf('throw new ActionError("breakdownNeedsFleet")');
    const firstWrite = save.indexOf('.from("repairs")');
    expect(gate).toBeGreaterThan(0);
    expect(gate).toBeLessThan(firstWrite);
  });

  it("карточка машины: форма поломки — мастерская И автопарк, иначе объяснение", () => {
    const page = read("src/app/(app)/fleet/[id]/page.tsx");
    expect(page).toContain("!v.is_archived && canEditMaint && canEditFleetRight && (");
    expect(page).toContain("!v.is_archived && canEditMaint && !canEditFleetRight && (");
    expect(page).toContain('t(locale, "breakdownNeedsFleet")');
  });
});

describe("F-R2: доступ сотрудника при read-only подписке", () => {
  it("кнопки доступа — только при записи; чтение аккаунтов остаётся админу", () => {
    const page = read("src/app/(app)/employees/[id]/page.tsx");
    expect(page).toContain("const canManageAccess = canReadAccess && canWrite(session);");
    expect(page).toContain("canManage={canManageAccess}");
  });

  it("три действия доступа отвечают кодом, а не роняют карточку", () => {
    const src = read("src/lib/actions/team.ts");
    for (const fn of ["grantEmployeeAccess", "linkEmployeeAccount", "unlinkEmployeeAccess"]) {
      const body = src.slice(src.indexOf(`export async function ${fn}`));
      const head = body.slice(0, body.indexOf("createClient()"));
      expect(head, fn).toContain("await requireAdminOrRefusal()");
      expect(head, fn).not.toContain("await requireAdmin()");
    }
    const helper = src.slice(src.indexOf("async function requireAdminOrRefusal"));
    expect(helper.slice(0, 400)).toContain('refused: "subscription_read_only"');
  });

  it("форма переводит код псевдонимом (tError), а не показывает его как есть", () => {
    const ui = read("src/components/personnel/employee-access-section.tsx");
    expect(ui).toContain("setError(tError(");
    expect(ui).not.toContain("t(reportActionError(");
  });
});

describe("T1: правка месячной строки не переносит показание на «сейчас»", () => {
  it("updateFuelEntry ставит новую точку на момент прежней (editPointMoment)", () => {
    const src = read("src/lib/actions/fuel.ts");
    const upd = src.slice(src.indexOf("export async function updateFuelEntry"), src.indexOf("export async function deleteFuelEntry"));
    expect(upd).toContain("editPointMoment(");
    expect(upd).toContain("recorded_at");
    expect(upd).toMatch(/journalMonthlyOdometer\([^)]*recordedAt/s);
  });
});

describe("T2/T3: миграция 196", () => {
  const sql = read("supabase/migrations/20260928010000_196_fuel_point_moment_and_nightly_health.sql");

  it("перенос точек — новая точка + аннулирование с причиной, без правки recorded_at на месте", () => {
    expect(sql).toContain("перенос точки месячной строки (0.46.0)");
    // Правило не зависит от даты применения: переносим строки, внесённые до конца месяца.
    expect(sql).not.toContain("o.recorded_at > now()");
    expect(sql).toContain("r.recorded_at < r.legacy_at");
    expect(sql).not.toMatch(/set\s+recorded_at/i);
    // Старые дубли правки и сироты удалённых строк аннулируются без замены.
    expect(sql).toContain("o.odometer is distinct from r.odometer");
    expect(sql).toContain("устаревшая точка месячной строки: правка или удаление строки (0.46.0)");
    // Триггер 157 не должен молча опустить пробег машины, пришедший мимо журнала.
    expect(sql).toContain("_m196_before");
    expect(sql).toContain("set local lock_timeout");
    expect(sql.indexOf("insert into public.vehicle_odometer_entries")).toBeLessThan(
      sql.indexOf("update public.vehicle_odometer_entries o"),
    );
  });

  it("здоровье: ночной прогон — только ночное задание, прочие — отдельно", () => {
    expect(sql).toContain("coalesce(detail ->> 'job', 'nightly') = 'nightly'");
    expect(sql).toContain("'other_crons'");
  });

  it("ночной роут пишет метку задания в обе записи прогона", () => {
    const route = read("src/app/api/platform/subscriptions-sweep/route.ts");
    expect(route.match(/job: NIGHTLY_CRON_JOB/g)?.length).toBe(2);
  });

  it("правило «ночная строка» то же, что в функции базы", () => {
    expect(NIGHTLY_CRON_JOB).toBe("nightly");
    expect(isNightlyCronDetail({})).toBe(true);
    expect(isNightlyCronDetail(null)).toBe(true);
    expect(isNightlyCronDetail({ job: "nightly" })).toBe(true);
    expect(isNightlyCronDetail({ job: POSITIONS_CRON_JOB })).toBe(false);
  });
});

describe("T5: день архивации сотрудника — в поясе фирмы", () => {
  const emp: BoardEmployee = {
    id: "e1",
    full_name: "",
    is_driver: true,
    is_flex: false,
    employed_since: null,
    internship_started_on: null,
    employed_until: null,
    // 00:30 15.09 по Берлину = 22:30 14.09 UTC.
    archived_at: "2026-09-14T22:30:00Z",
  };
  it("14.09 он ещё работал, 15.09 — ушёл (UTC-срез снимал его днём раньше)", () => {
    expect(isGone(emp, "2026-09-14", "Europe/Berlin")).toBe(false);
    expect(isGone(emp, "2026-09-15", "Europe/Berlin")).toBe(true);
  });
  it("в board.ts нет UTC-среза archived_at", () => {
    expect(read("src/lib/tourenplanung/board.ts")).not.toContain("archived_at.slice(0, 10)");
  });
});

describe("F-E1/F-E2/F-E3: пустые состояния", () => {
  it("UVV с интервалом и без проверок — «запиши первую», не «не требуются»", () => {
    expect(read("src/components/workshop/equipment-section.tsx")).toContain('t(locale, "wsUvvNoChecksYet")');
  });

  it("KEPgeo не подключён — вкладки событий, зон и отчётов показывают ту же карточку", () => {
    const src = read("src/components/kepgeo/kepgeo-screen.tsx");
    expect(src).toContain('!status.connected && (currentTab === "events" || currentTab === "zones" || currentTab === "reports")');
    for (const tab of ["events", "zones", "reports"]) {
      expect(src, tab).toContain(`status.connected && visited.has("${tab}")`);
    }
  });

  it("событий нет, потому что трекеров нет — так и говорим", () => {
    expect(read("src/components/kepgeo/events-panel.tsx")).toContain("vehicles.length === 0 ? (");
  });
});

describe("F-U2/F-U3: цена действия названа, журнал полон", () => {
  it("архивация машины с водителем называет цену; возврат — подсказка", () => {
    expect(read("src/components/fleet/archive-vehicle-button.tsx")).toContain('"archiveVehicleConfirmDriver"');
    expect(read("src/app/(app)/fleet/[id]/page.tsx")).toContain("<ArchiveVehicleButton vehicleId={id} driverName={driverName} />");
    expect(read("src/components/fleet/archived-vehicle-actions.tsx")).toContain('t("restoreVehicleNoDriverHint")');
  });

  it("архив тура пишет в журнал, с кого снят тур", () => {
    const src = read("src/lib/actions/scheduling.ts");
    const fn = src.slice(src.indexOf("export async function setTourActive"));
    expect(fn.slice(0, 2500)).toContain("removed_employee_id: removedEmployeeId");
  });
});
