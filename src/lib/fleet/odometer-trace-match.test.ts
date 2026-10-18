import { describe, expect, it } from "vitest";
import {
  MATCH_WINDOW_MS,
  findPointTrace,
  recordTrace,
  type OdometerPointRef,
  type VehicleOdometerTrace,
} from "./odometer-trace-match";

const tele = (p: Partial<VehicleOdometerTrace>): VehicleOdometerTrace => ({
  process: "inspection",
  recordId: "ins-1",
  odometer: 120_500,
  recordedBy: "u1",
  createdAt: "2026-10-18T08:00:05Z",
  source: "telematics",
  telematicsKm: 120_500,
  telematicsAt: "2026-10-18T07:58:00Z",
  ...p,
});

const point = (p: Partial<OdometerPointRef>): OdometerPointRef => ({
  id: "pt-1",
  source: "manual",
  odometer: 120_500,
  recordedAt: "2026-10-18T08:00:03Z",
  recordedBy: "u1",
  ...p,
});

describe("findPointTrace — пометка «с трекера» у точки общей ленты машины (18.10)", () => {
  it("точка Check-up (manual без своего следа) берёт след осмотра: то же число, автор, секунды", () => {
    const tr = findPointTrace(point({}), [tele({})]);
    expect(tr).toEqual({ source: "telematics", telematicsKm: 120_500, telematicsAt: "2026-10-18T07:58:00Z" });
  });

  it("точка ремонта берёт след repair_open / repair_finish, но не след осмотра", () => {
    const traces = [tele({ process: "repair_finish", recordId: "rep-1" })];
    expect(findPointTrace(point({ source: "repair" }), traces)?.source).toBe("telematics");
    expect(findPointTrace(point({ source: "repair" }), [tele({ process: "inspection" })])).toBeUndefined();
    expect(findPointTrace(point({ source: "manual" }), traces)).toBeUndefined();
  });

  it("свой след («Внести пробег», месячный обход) побеждает любой след по времени", () => {
    const traces = [
      tele({}),
      tele({ process: "manual", recordId: "pt-1", source: "manual", telematicsKm: 120_300 }),
    ];
    expect(findPointTrace(point({}), traces)).toEqual({
      source: "manual",
      telematicsKm: 120_300,
      telematicsAt: "2026-10-18T07:58:00Z",
    });
    expect(findPointTrace(point({ id: "pt-9" }), [tele({ process: "monthly_round", recordId: "pt-9" })])?.source).toBe(
      "telematics",
    );
  });

  it("точка акта — след акта по handover_id; без handover_id следа нет", () => {
    const traces = [tele({ process: "handover", recordId: "h-1" })];
    expect(findPointTrace(point({ source: "handover", handoverId: "h-1" }), traces)?.source).toBe("telematics");
    expect(findPointTrace(point({ source: "handover", handoverId: null }), traces)).toBeUndefined();
  });

  it("другое число, другой автор или обезличенный след — не подходит", () => {
    expect(findPointTrace(point({}), [tele({ odometer: 120_501 })])).toBeUndefined();
    expect(findPointTrace(point({}), [tele({ recordedBy: "u2" })])).toBeUndefined();
    expect(findPointTrace(point({}), [tele({ recordedBy: null })])).toBeUndefined();
    expect(findPointTrace(point({ recordedBy: null }), [tele({ recordedBy: null })])).toBeUndefined();
  });

  it("след дальше окна — не подходит; на границе — подходит", () => {
    const at = Date.parse("2026-10-18T08:00:03Z");
    const edge = new Date(at + MATCH_WINDOW_MS).toISOString();
    const beyond = new Date(at + MATCH_WINDOW_MS + 1000).toISOString();
    expect(findPointTrace(point({}), [tele({ createdAt: edge })])).toBeDefined();
    expect(findPointTrace(point({}), [tele({ createdAt: beyond })])).toBeUndefined();
  });

  it("два Check-up того же человека с тем же числом — ближайший по времени", () => {
    const traces = [
      tele({ recordId: "ins-early", createdAt: "2026-10-18T07:55:00Z", source: "manual", telematicsKm: 120_000 }),
      tele({ recordId: "ins-near", createdAt: "2026-10-18T08:00:04Z" }),
    ];
    expect(findPointTrace(point({}), traces)?.source).toBe("telematics");
  });

  it("пустые состояния: нет следов — нет пометки; телематика и передача следа не ищут", () => {
    expect(findPointTrace(point({}), [])).toBeUndefined();
    expect(findPointTrace(point({ source: "telematics" }), [tele({})])).toBeUndefined();
    expect(findPointTrace(point({ source: "transfer" }), [tele({})])).toBeUndefined();
    expect(findPointTrace(point({ recordedAt: "" }), [tele({})])).toBeUndefined();
  });

  it("след без точки (ремонт задним числом без пробега в ленте) никому не приписывается", () => {
    const traces = [tele({ process: "repair_open", recordId: "rep-1", odometer: 99_000 })];
    expect(findPointTrace(point({ source: "repair" }), traces)).toBeUndefined();
  });
});

describe("recordTrace — след записи процесса", () => {
  it("несколько следов одной записи — побеждает поздний (пробег ремонта перенабрали)", () => {
    const traces = [
      tele({ process: "repair_open", recordId: "rep-1", createdAt: "2026-10-18T08:00:05Z" }),
      tele({
        process: "repair_open",
        recordId: "rep-1",
        createdAt: "2026-10-18T09:10:00Z",
        source: "manual",
        telematicsKm: null,
        telematicsAt: null,
      }),
    ];
    expect(recordTrace(traces, "repair_open", "rep-1")).toEqual({ source: "manual", telematicsKm: null, telematicsAt: null });
    expect(recordTrace(traces, "repair_finish", "rep-1")).toBeUndefined();
    expect(recordTrace([], "handover", "h-1")).toBeUndefined();
  });
});
