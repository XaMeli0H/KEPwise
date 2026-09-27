// Чистые правила ночного аудита 27.09 (автопарк, ДТП, мастерская) — каждое
// держит одну находку, и падение называет её.
import { describe, expect, it } from "vitest";
import { keepDriverOnArchive, restoreDriverDecision } from "./archive-rules";
import { odometerRefusal } from "./odometer-rules";
import { damageDateStr } from "./damage-date";
import { MAX_ODOMETER } from "./odometer-point";
import { visibleVehicleTasks, DONE_VISIBLE_MAX } from "@/lib/vehicle-tasks/visible";
import { partDisplayName } from "@/lib/maintenance/parts-label";
import { inspectionDateRefusal } from "@/lib/inspection/date-rules";
import { incidentFileOrg } from "@/lib/incidents/file-paths";
import { isFutureMoment } from "@/lib/incidents/form-input";
import { uvvState } from "@/lib/workshop/logic";
import { t } from "@/lib/i18n/messages";

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const FINE = "33333333-3333-4333-8333-333333333333";

describe("H2: водитель при архиве и возврате", () => {
  it("без замены водитель снимается, с заменой — ждёт пересадки", () => {
    expect(keepDriverOnArchive(null)).toBe(false);
    expect(keepDriverOnArchive("v2")).toBe(true);
  });
  it("возврат: занятый или уволенный — снять, свободный — вернуть с журналом", () => {
    expect(restoreDriverDecision({ driverId: null, driverActive: true, driverBusyElsewhere: false })).toBe("none");
    expect(restoreDriverDecision({ driverId: "e1", driverActive: true, driverBusyElsewhere: true })).toBe("clear");
    expect(restoreDriverDecision({ driverId: "e1", driverActive: false, driverBusyElsewhere: false })).toBe("clear");
    expect(restoreDriverDecision({ driverId: "e1", driverActive: true, driverBusyElsewhere: false })).toBe("keep");
  });
});

describe("M5: ручное показание одометра", () => {
  it("потолок, ноль и мусор — odoBadReading", () => {
    expect(odometerRefusal(MAX_ODOMETER + 1, null)).toBe("odoBadReading");
    expect(odometerRefusal(0, null)).toBe("odoBadReading");
    expect(odometerRefusal(Number.NaN, null)).toBe("odoBadReading");
  });
  it("ниже текущего — отказ со ссылкой на аннулирование; равное и выше — можно", () => {
    expect(odometerRefusal(99_999, 100_000)).toBe("odoBelowCurrent");
    expect(odometerRefusal(100_000, 100_000)).toBeNull();
    expect(odometerRefusal(100_500, 100_000)).toBeNull();
    // Машина без пробега (0) — сравнивать не с чем.
    expect(odometerRefusal(5_000, 0)).toBeNull();
  });
});

describe("M6: задачи машины на карточке", () => {
  const now = new Date("2026-09-27T12:00:00Z");
  it("открытые + недавно закрытые (не старше 30 дней, не больше пяти)", () => {
    const tasks = [
      { id: "o", status: "open", done_at: null },
      { id: "fresh", status: "done", done_at: "2026-09-26T10:00:00Z" },
      { id: "old", status: "done", done_at: "2026-07-01T10:00:00Z" },
      ...Array.from({ length: 7 }, (_, i) => ({ id: `d${i}`, status: "done", done_at: `2026-09-2${i}T08:00:00Z` })),
    ];
    const ids = visibleVehicleTasks(tasks, now).map((x) => x.id);
    expect(ids[0]).toBe("o");
    expect(ids).toContain("fresh");
    expect(ids).not.toContain("old");
    expect(ids.length).toBe(1 + DONE_VISIBLE_MAX);
  });
});

describe("M7: время акта повреждений — в поясе фирмы", () => {
  it("21:30 по Берлину не печатается как 19:30 UTC", () => {
    const s = damageDateStr("2026-07-10T19:30:00Z", "de", "Europe/Berlin");
    expect(s).toContain("21:30");
    expect(s).toContain("10.07.");
  });
  it("после полуночи по Берлину — уже следующий день", () => {
    expect(damageDateStr("2026-07-10T22:30:00Z", "de", "Europe/Berlin")).toContain("11.07.");
  });
});

describe("L7: сводная строка запчастей", () => {
  it("старое русское имя переводится при показе, прочие — как есть", () => {
    expect(partDisplayName("Запчасти", "de")).toBe(t("de", "repairParts"));
    expect(partDisplayName("Bremsbeläge", "de")).toBe("Bremsbeläge");
  });
});

describe("M1: дата обхода", () => {
  it("будущее и несуществующие даты — отказ; сегодня и прошлое — можно", () => {
    expect(inspectionDateRefusal("2062-09-27", "2026-09-27")).toBe("date_in_future");
    expect(inspectionDateRefusal("2026-09-28", "2026-09-27")).toBe("date_in_future");
    expect(inspectionDateRefusal("2026-02-31", "2026-09-27")).toBe("invalid_date");
    expect(inspectionDateRefusal("27.09.2026", "2026-09-27")).toBe("invalid_date");
    expect(inspectionDateRefusal("2026-09-27", "2026-09-27")).toBeNull();
    expect(inspectionDateRefusal("2025-01-15", "2026-09-27")).toBeNull();
  });
});

describe("M6 (ДТП): путь файла под служебной подписью", () => {
  it("своя папка этой записи — организация из пути", () => {
    expect(incidentFileOrg(`${ORG}/incidents/fines/${FINE}/1700-ab-scan.pdf`, "fines", FINE)).toBe(ORG);
    expect(incidentFileOrg(`${OTHER}/incidents/accidents/${FINE}/unfallbericht-2026.pdf`, "accidents", FINE)).toBe(OTHER);
  });
  it("чужая запись, чужой раздел, обход папки — нет", () => {
    expect(incidentFileOrg(`${ORG}/incidents/fines/${OTHER}/x.pdf`, "fines", FINE)).toBeNull();
    expect(incidentFileOrg(`${ORG}/incidents/accidents/${FINE}/x.pdf`, "fines", FINE)).toBeNull();
    expect(incidentFileOrg(`${ORG}/incidents/fines/${FINE}/../x.pdf`, "fines", FINE)).toBeNull();
    expect(incidentFileOrg(`${ORG}/incidents/fines/${FINE}/sub/x.pdf`, "fines", FINE)).toBeNull();
    expect(incidentFileOrg(`${ORG}/employees/${FINE}/x.pdf`, "fines", FINE)).toBeNull();
  });
});

describe("M3 (ДТП): момент в будущем", () => {
  const now = new Date("2026-09-27T10:00:00Z");
  it("через час — отказ; «сейчас» с отстающим телефоном — можно", () => {
    expect(isFutureMoment("2026-09-27T11:00:00Z", now)).toBe(true);
    expect(isFutureMoment("2026-09-27T10:05:00Z", now)).toBe(false);
    expect(isFutureMoment("2026-09-26T10:00:00Z", now)).toBe(false);
  });
});

describe("M4 (мастерская): UVV с замечаниями — не пройдена", () => {
  const today = "2026-09-27";
  it("последняя с замечаниями — дефект открыт, срок от последней пройденной", () => {
    const s = uvvState(
      [
        { checked_on: "2026-09-20", result: "issues" },
        { checked_on: "2026-03-01", result: "passed" },
      ],
      12,
      today,
    );
    expect(s.kind).toBe("defect_open");
    expect(s.defectOn).toBe("2026-09-20");
    expect(s.lastPassedOn).toBe("2026-03-01");
    expect(s.nextCheckOn).toBe("2027-03-01");
  });
  it("дефект держится, пока нет пройденной; пройденная после него снимает", () => {
    expect(uvvState([{ checked_on: "2026-09-20", result: "issues" }], 12, today).kind).toBe("defect_open");
    const fixed = uvvState(
      [
        { checked_on: "2026-09-25", result: "passed" },
        { checked_on: "2026-09-20", result: "issues" },
      ],
      12,
      today,
    );
    expect(fixed.kind).toBe("ok");
    expect(fixed.defectOn).toBeNull();
    expect(fixed.nextCheckOn).toBe("2027-09-25");
  });
  it("просрочка от последней пройденной важнее дефекта", () => {
    const s = uvvState(
      [
        { checked_on: "2026-09-20", result: "issues" },
        { checked_on: "2025-01-10", result: "passed" },
      ],
      12,
      today,
    );
    expect(s.kind).toBe("overdue");
  });
  it("без интервала UVV не требуется", () => {
    expect(uvvState([{ checked_on: "2026-09-20", result: "issues" }], null, today).kind).toBe("none");
  });
});

describe("T4 (мастерская, 27.09): без пройденной проверки просрочка достижима", () => {
  const today = "2026-09-27";
  it("проверок нет — срок первой от дня заведения; прошёл — просрочено", () => {
    const s = uvvState([], 12, today, "2025-06-01");
    expect(s.kind).toBe("overdue");
    expect(s.nextCheckOn).toBe("2026-06-01");
  });
  it("заведена недавно — «нужна первая проверка» со сроком", () => {
    const s = uvvState([], 12, today, "2026-09-01");
    expect(s.kind).toBe("first_due");
    expect(s.nextCheckOn).toBe("2027-09-01");
  });
  it("только проверка с замечаниями год назад — просрочено важнее дефекта", () => {
    const s = uvvState([{ checked_on: "2025-01-10", result: "issues" }], 12, today, "2024-12-01");
    expect(s.kind).toBe("overdue");
    expect(s.nextCheckOn).toBe("2026-01-10");
    expect(s.defectOn).toBe("2025-01-10");
  });
  it("срок — от первой записи журнала, а не от дня заведения", () => {
    const s = uvvState(
      [
        { checked_on: "2026-05-01", result: "issues" },
        { checked_on: "2026-02-01", result: "issues" },
      ],
      6,
      today,
      "2020-01-01",
    );
    expect(s.nextCheckOn).toBe("2026-08-01");
    expect(s.kind).toBe("overdue");
  });
  it("ни проверок, ни даты заведения — первая проверка без срока", () => {
    const s = uvvState([], 12, today);
    expect(s.kind).toBe("first_due");
    expect(s.nextCheckOn).toBeNull();
  });
});
