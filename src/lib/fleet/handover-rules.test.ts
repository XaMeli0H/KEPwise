import { describe, expect, it } from "vitest";
import {
  checkHandover,
  HANDOVER_BLOCK_KEY,
  HANDOVER_WARNING_KEY,
  type HandoverCheckInput,
} from "./handover-rules";
import { messages } from "@/lib/i18n/messages";

const vehicle = (over: Partial<HandoverCheckInput["vehicle"]> = {}) => ({
  id: "veh-1",
  is_archived: false,
  assigned_employee_id: null,
  current_odometer: 100_000,
  ...over,
});

const employee = (over: Partial<HandoverCheckInput["employee"]> = {}) => ({
  id: "emp-1",
  archived_at: null,
  assigned_vehicle_id: null,
  ...over,
});

const issue = (over: Partial<HandoverCheckInput> = {}): HandoverCheckInput => ({
  mode: "issue",
  vehicle: vehicle(),
  employee: employee(),
  odometerKm: 100_000,
  ...over,
});

const ret = (over: Partial<HandoverCheckInput> = {}): HandoverCheckInput => ({
  mode: "return",
  vehicle: vehicle({ assigned_employee_id: "emp-1" }),
  employee: employee({ assigned_vehicle_id: "veh-1" }),
  odometerKm: 101_000,
  ...over,
});

describe("выдача", () => {
  it("свободная машина свободному водителю — можно", () => {
    expect(checkHandover(issue())).toEqual({ blocks: [], warnings: [] });
  });

  it("нельзя выдать вторую машину тому, у кого уже есть", () => {
    // Иначе упрёмся в уникальный индекс сырой ошибкой вместо внятного отказа.
    const out = checkHandover(issue({ employee: employee({ assigned_vehicle_id: "veh-9" }) }));
    expect(out.blocks).toContain("employee_has_vehicle");
  });

  it("нельзя выдать машину, которая уже у другого", () => {
    // Самое опасное: прежний водитель молча остался бы без машины и без акта.
    const out = checkHandover(issue({ vehicle: vehicle({ assigned_employee_id: "emp-9" }) }));
    expect(out.blocks).toContain("vehicle_taken");
  });

  it("нельзя выдать архивную машину", () => {
    expect(checkHandover(issue({ vehicle: vehicle({ is_archived: true }) })).blocks).toContain(
      "vehicle_archived",
    );
  });

  it("нельзя выдать машину уволенному", () => {
    const out = checkHandover(issue({ employee: employee({ archived_at: "2026-01-01" }) }));
    expect(out.blocks).toContain("employee_archived");
  });
});

describe("возврат", () => {
  it("свою машину вернуть можно", () => {
    expect(checkHandover(ret())).toEqual({ blocks: [], warnings: [] });
  });

  it("нельзя вернуть машину, закреплённую за другим", () => {
    const out = checkHandover(
      ret({ vehicle: vehicle({ assigned_employee_id: "emp-9" }), employee: employee({ assigned_vehicle_id: "veh-1" }) }),
    );
    expect(out.blocks).toContain("not_assigned_to_employee");
  });

  it("нечего возвращать, если машина ни за кем не числится", () => {
    const out = checkHandover(ret({ vehicle: vehicle({ assigned_employee_id: null }) }));
    expect(out.blocks).toContain("vehicle_free");
  });
});

describe("подписи", () => {
  it("нельзя расписаться за обе стороны сразу", () => {
    // Передача самому себе доказывает ровно ничего.
    const out = checkHandover(issue({ companySignerEmployeeId: "emp-1" }));
    expect(out.blocks).toContain("same_person_signs");
  });

  it("другой человек со стороны фирмы — нормально", () => {
    expect(checkHandover(issue({ companySignerEmployeeId: "emp-2" })).blocks).toEqual([]);
  });

  it("подписи фирмы может не быть вовсе", () => {
    expect(checkHandover(issue({ companySignerEmployeeId: null })).blocks).toEqual([]);
  });
});

describe("пробег", () => {
  it("пробег назад — предупреждение, а не запрет", () => {
    // Одометр не крутится назад, но в базе могла быть опечатка. Решает человек.
    const out = checkHandover(issue({ odometerKm: 90_000 }));
    expect(out.warnings).toContain("odometer_back");
    expect(out.blocks).toEqual([]);
  });

  it("тот же пробег подозрений не вызывает", () => {
    expect(checkHandover(issue({ odometerKm: 100_000 })).warnings).toEqual([]);
  });

  it("невозможный пробег — запрет", () => {
    expect(checkHandover(issue({ odometerKm: -1 })).blocks).toContain("odometer_invalid");
    expect(checkHandover(issue({ odometerKm: 9_000_000 })).blocks).toContain("odometer_invalid");
  });

  it("ноль — запрет: это пустое поле, а не показание", () => {
    // Акт пишет точку журнала, и «0 км» становится показанием месяца — расход за
    // этот месяц уже не посчитать (прод, 21.09).
    expect(checkHandover(issue({ odometerKm: 0 })).blocks).toContain("odometer_invalid");
    expect(checkHandover(issue({ odometerKm: 0.4 })).blocks).toContain("odometer_invalid");
  });
});

describe("несколько бед сразу", () => {
  it("перечисляет всё, а не первое попавшееся", () => {
    const out = checkHandover(
      issue({
        vehicle: vehicle({ is_archived: true, assigned_employee_id: "emp-9" }),
        employee: employee({ archived_at: "2026-01-01", assigned_vehicle_id: "veh-9" }),
      }),
    );
    expect(out.blocks.sort()).toEqual(
      ["employee_archived", "employee_has_vehicle", "vehicle_archived", "vehicle_taken"].sort(),
    );
  });
});

describe("тупики, которых быть не должно", () => {
  it("у уволенного машину забрать МОЖНО", () => {
    // Человек ушёл, машина числится за ним. Запрет здесь оставил бы её
    // навсегда закреплённой за тем, кого уже нет.
    const out = checkHandover(ret({ employee: employee({ archived_at: "2026-01-01", assigned_vehicle_id: "veh-1" }) }));
    expect(out.blocks).toEqual([]);
  });

  it("архивную машину забрать МОЖНО", () => {
    // Иначе закрепление за водителем висело бы вечно.
    const out = checkHandover(ret({ vehicle: vehicle({ is_archived: true, assigned_employee_id: "emp-1" }) }));
    expect(out.blocks).toEqual([]);
  });

  it("повторная выдача той же машины тому же водителю даёт одну внятную причину", () => {
    // Не две запутанные: машина «занята» им же — это просто «у него уже есть».
    const out = checkHandover(
      issue({
        vehicle: vehicle({ assigned_employee_id: "emp-1" }),
        employee: employee({ assigned_vehicle_id: "veh-1" }),
      }),
    );
    expect(out.blocks).toEqual(["employee_has_vehicle"]);
  });

  it("повторный возврат уже сданной машины ловится", () => {
    const out = checkHandover(ret({ vehicle: vehicle({ assigned_employee_id: null }), employee: employee({ assigned_vehicle_id: null }) }));
    expect(out.blocks).toEqual(["vehicle_free"]);
  });

  it("рассинхрон базы виден, а не проглатывается", () => {
    // За сотрудником числится одна машина, а сдаёт он другую.
    const out = checkHandover(
      ret({ vehicle: vehicle({ assigned_employee_id: "emp-9" }), employee: employee({ assigned_vehicle_id: "veh-1" }) }),
    );
    expect(out.blocks).toEqual(["not_assigned_to_employee"]);
  });
});

describe("у каждого запрета есть объяснение", () => {
  it("подпись найдётся для любой причины", () => {
    // Сторож против молчаливого «нельзя»: новый запрет без текста уронит тест.
    for (const [code, key] of Object.entries({ ...HANDOVER_BLOCK_KEY, ...HANDOVER_WARNING_KEY })) {
      expect(key, `${code} без подписи`).toBeTruthy();
      for (const locale of Object.keys(messages) as (keyof typeof messages)[]) {
        expect(messages[locale][key], `${key} / ${locale}`).toBeTruthy();
      }
    }
  });

  it("объяснение говорит, что делать дальше, а не только что нельзя", () => {
    // Две самые частые причины уводят человека на «Замену авто» — иначе он
    // упрётся в запрет и не поймёт, каким путём идти.
    expect(messages.ru[HANDOVER_BLOCK_KEY.employee_has_vehicle]).toContain("Замена");
    expect(messages.ru[HANDOVER_BLOCK_KEY.vehicle_taken]).toContain("Замена");
  });
});
