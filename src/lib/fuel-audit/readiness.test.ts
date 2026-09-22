// Готовность периода к аудиту: три состояния, пустой период и граница порога с обеих
// сторон. Всё на чистой функции — базы здесь нет.
import { describe, expect, it } from "vitest";
import {
  auditReadiness,
  isUnassignedFinding,
  GAP_TARGETS,
  UNASSIGNED_BLOCK_SHARE,
  type ReadinessTx,
} from "./readiness";
import type { FuelTransactionResolution } from "@/types/database";

function tx(resolution: FuelTransactionResolution, over: Partial<ReadinessTx> = {}): ReadinessTx {
  return {
    resolution,
    card_number_raw: "7008 4412 0001",
    card_id: "card-1",
    employee_id: "emp-1",
    employee: { full_name: "Petru Ionescu" },
    ...over,
  };
}

/** Парк, в котором расход считается: одометр в пробелы не лезет и состояние не решает. */
const FLEET = { vehicles: 4, noSecondPoint: 1 };

describe("auditReadiness", () => {
  it("пустой период — не «не готовы», а «заправок нет»: ни рамки, ни оговорки", () => {
    const r = auditReadiness({ transactions: [], vehicles: 4, noSecondPoint: 4 });
    expect(r.state).toBe("empty");
    expect(r.rows).toBe(0);
    expect(r.gaps).toEqual([]);
  });

  it("всё привязано и одометр есть — состояние «готово», экран молчит", () => {
    const r = auditReadiness({ transactions: [tx("resolved"), tx("override")], ...FLEET });
    expect(r.state).toBe("ready");
    expect(r.unassigned).toBe(0);
  });

  it("одна строка из десяти без привязки — оговорка, список находок остаётся полным", () => {
    const rows = [...Array(9)].map(() => tx("resolved"));
    const r = auditReadiness({ transactions: [...rows, tx("no_vehicle")], ...FLEET });
    expect(r.state).toBe("reserved");
    expect(r.unassigned).toBe(1);
    expect(r.rows).toBe(10);
    expect(r.reasons).toEqual(["no_vehicle"]);
  });

  it("порог: ровно треть непривязанных — уже «нельзя разбирать»", () => {
    const rows = [...Array(6)].map(() => tx("resolved"));
    const bad = [...Array(3)].map(() => tx("no_card", { card_id: null }));
    const r = auditReadiness({ transactions: [...rows, ...bad], ...FLEET });
    expect(3 / 9).toBe(UNASSIGNED_BLOCK_SHARE);
    expect(r.state).toBe("blocked");
  });

  it("порог с другой стороны: чуть меньше трети — оговорка, а не приговор", () => {
    const rows = [...Array(7)].map(() => tx("resolved"));
    const bad = [...Array(2)].map(() => tx("no_card", { card_id: null }));
    const r = auditReadiness({ transactions: [...rows, ...bad], ...FLEET });
    expect(2 / 9 < UNASSIGNED_BLOCK_SHARE).toBe(true);
    expect(r.state).toBe("reserved");
  });

  it("новая фирма: пробелы названы числами и ссылками туда, где их закрывают", () => {
    const r = auditReadiness({
      transactions: [
        tx("no_card", { card_number_raw: " 482943 ", card_id: null, employee_id: null, employee: null }),
        tx("no_card", { card_number_raw: "482943", card_id: null, employee_id: null, employee: null }),
        tx("no_holder", { card_id: "card-7", card_number_raw: "482944", employee_id: null, employee: null }),
        tx("no_vehicle", { employee_id: "emp-9", employee: { full_name: "Ion Popescu" } }),
        tx("resolved"),
      ],
      vehicles: 6,
      noSecondPoint: 6,
    });
    expect(r.state).toBe("blocked");
    expect(r.unassigned).toBe(4);
    expect(r.reasons).toEqual(["no_card", "no_holder", "no_vehicle"]);

    const byKind = Object.fromEntries(r.gaps.map((g) => [g.kind, g]));
    // Две строки одной незнакомой карты — один объект: номер из выписки, пробелы срезаны.
    expect(byKind.no_card.count).toBe(2);
    expect(byKind.no_card.targets).toEqual([
      { id: "482943", label: "482943", href: "/cards/registry?new=1&number=482943" },
    ]);
    expect(byKind.no_holder.targets[0].href).toBe("/cards/registry/card-7");
    expect(byKind.no_vehicle.targets[0]).toEqual({
      id: "emp-9",
      label: "Ion Popescu",
      href: "/employees/emp-9",
    });
    expect(byKind.no_odometer.count).toBe(6);
    expect(byKind.no_odometer.total).toBe(6);
    // Показание снимают на обходе машины: отдельного экрана обхода одометра нет с
    // 21.09, и ссылка, ведущая в «Топливо», отправила бы человека туда, где поля уже нет.
    expect(byKind.no_odometer.href).toBe("/inspection");
    // Право на починку у каждого пробела своё: карточку сотрудника гардят «Кадры» или
    // «Автопарк», обход машины — «Обходы» или «Автопарк», карты — «Топливо».
    expect(byKind.no_vehicle.right).toBe("employee");
    expect(byKind.no_odometer.right).toBe("walkaround");
    expect(byKind.no_card.right).toBe("fuel");
  });

  it("ни у одной машины нет двух показаний — расход не посчитать, период не разобрать", () => {
    const r = auditReadiness({
      transactions: [...Array(10)].map(() => tx("resolved")),
      vehicles: 3,
      noSecondPoint: 3,
    });
    expect(r.state).toBe("blocked");
    expect(r.unassigned).toBe(0);
    expect(r.gaps.map((g) => g.kind)).toEqual(["no_odometer"]);
  });

  it("часть машин без второй отметки — не повод закрывать период", () => {
    const r = auditReadiness({
      transactions: [...Array(10)].map(() => tx("resolved")),
      vehicles: 3,
      noSecondPoint: 2,
    });
    expect(r.state).toBe("ready");
  });

  it("машин в парке нет вовсе — про одометр молчим", () => {
    const r = auditReadiness({
      transactions: [tx("resolved")],
      vehicles: 0,
      noSecondPoint: 0,
    });
    expect(r.gaps).toEqual([]);
    expect(r.state).toBe("ready");
  });

  it("объектов больше, чем помещается: называем первые и считаем остальных", () => {
    const cards = [...Array(GAP_TARGETS + 2)].map((_, i) =>
      tx("no_card", { card_number_raw: `70084412000${i}`, card_id: null, employee_id: null, employee: null }),
    );
    const r = auditReadiness({ transactions: cards, ...FLEET });
    const gap = r.gaps.find((g) => g.kind === "no_card")!;
    expect(gap.targets).toHaveLength(GAP_TARGETS);
    expect(gap.more).toBe(2);
    // Порядок задан именем, а не порядком строк в выписке.
    expect(gap.targets.map((t) => t.label)).toEqual(["700844120000", "700844120001", "700844120002"]);
  });

  it("подавляем только класс «заправки без привязки»", () => {
    expect(isUnassignedFinding({ rule: "A9" })).toBe(true);
    for (const rule of ["A1", "A2", "A6", "A10", "P", "N", "K"]) {
      expect(isUnassignedFinding({ rule })).toBe(false);
    }
  });
});
