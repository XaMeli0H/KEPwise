import { describe, expect, it } from "vitest";
import { clearPatch, clearableColumns, pruneCleared, CLEAR_PROTECTED } from "./clearing";
import { TEMPLATE_SHEETS } from "./template-schema";

describe("очистка значений пустой ячейкой", () => {
  it("текстовое поле очищается в пустую строку, а не в null", () => {
    // Колонка not null default '' — null её сломает.
    expect(clearPatch("employees", ["phone", "notes"])).toEqual({ phone: "", notes: "" });
  });

  it("необязательное поле очищается в null", () => {
    expect(clearPatch("employees", ["birth_date", "employee_code"])).toEqual({
      birth_date: null,
      employee_code: null,
    });
  });

  it("не трогает имя, госномер и номер карты — по ним запись находят", () => {
    expect(clearPatch("employees", ["first_name", "last_name"])).toEqual({});
    expect(clearPatch("vehicles", ["plate_number"])).toEqual({});
    expect(clearPatch("cards", ["card_number"])).toEqual({});
  });

  it("не очищает то, что не может быть пустым: статус, класс, пробег", () => {
    // «Нет статуса» не существует — у колонки not null и нет осмысленной пустоты.
    expect(clearPatch("vehicles", ["status", "vehicle_class", "current_odometer"])).toEqual({});
    expect(clearPatch("employees", ["employment_type", "job_role"])).toEqual({});
  });

  it("очищает то, что осмысленно пустое, и молчит про остальное", () => {
    expect(clearPatch("vehicles", ["vin", "year", "make", "status"])).toEqual({
      vin: null,
      year: null,
      make: "",
    });
  });

  it("служебные колонки файла не попадают в очистку", () => {
    expect(clearPatch("employees", ["record_id", "row", "vehicle_ref", "tour_number"])).toEqual({});
  });

  it("список очищаемых колонок непустой и не пересекается с защищёнными", () => {
    for (const sheet of ["employees", "vehicles", "cards"] as const) {
      const cols = clearableColumns(sheet);
      expect(cols.length).toBeGreaterThan(0);
      for (const c of cols) expect(CLEAR_PROTECTED).not.toContain(c);
    }
  });
});

describe("паранойя: список «стереть всё»", () => {
  it("даже полный список колонок листа не сносит опознавательные поля", () => {
    for (const sheet of TEMPLATE_SHEETS) {
      const everything = sheet.columns.map((c) => c.key);
      const patch = clearPatch(sheet.key, everything);
      for (const key of CLEAR_PROTECTED) {
        expect(patch, `${sheet.key}: ${key} попал под очистку`).not.toHaveProperty(key);
      }
    }
  });

  it("не выдумывает колонок, которых нет в шаблоне листа", () => {
    for (const sheet of TEMPLATE_SHEETS) {
      const known = new Set(sheet.columns.map((c) => c.key));
      for (const key of clearableColumns(sheet.key)) {
        expect(known.has(key), `${sheet.key}: ${key} нет в шаблоне`).toBe(true);
      }
    }
  });

  it("пустой список даёт пустой патч — обновление не сорвётся", () => {
    expect(clearPatch("employees", [])).toEqual({});
  });

  it("повторы в списке не ломают патч", () => {
    expect(clearPatch("employees", ["phone", "phone", "phone"])).toEqual({ phone: "" });
  });

  it("неизвестная колонка просто игнорируется", () => {
    expect(clearPatch("employees", ["чужая_колонка", "phone"])).toEqual({ phone: "" });
  });
});

describe("очистка считается только по тому, что реально заполнено", () => {
  const current = new Map([
    ["id-1", { phone: "+49 170 1", notes: "", address: null, birth_date: "1990-01-01" }],
  ]);

  it("оставляет только колонки, где в базе есть что стирать", () => {
    const rows = [
      { record_id: "id-1", cleared: ["phone", "notes", "address", "birth_date"] },
    ];
    pruneCleared(rows, current);
    expect(rows[0].cleared).toEqual(["phone", "birth_date"]);
  });

  it("снимает пометку целиком, когда стирать нечего", () => {
    // Иначе предпросмотр пугает «будет стёрто» там, где и так пусто.
    const rows = [{ record_id: "id-1", cleared: ["notes", "address"] }];
    pruneCleared(rows, current);
    expect(rows[0].cleared).toBeUndefined();
  });

  it("не трогает строки без записи в базе — им стирать нечего", () => {
    const rows = [{ cleared: ["phone"] }, { record_id: "нет такой", cleared: ["phone"] }];
    pruneCleared(rows, current);
    expect(rows[0].cleared).toBeUndefined();
    expect(rows[1].cleared).toBeUndefined();
  });

  it("ноль в базе — это значение, его стирание не выбрасывается", () => {
    const withZero = new Map([["id-2", { vacation_days_per_year: 0 }]]);
    const rows = [{ record_id: "id-2", cleared: ["vacation_days_per_year"] }];
    pruneCleared(rows, withZero);
    expect(rows[0].cleared).toEqual(["vacation_days_per_year"]);
  });
});

describe("имена колонок патча — из базы, а не из файла", () => {
  it("гарантия через файл не стирается: с 123 это документ, а не поле машины", () => {
    // Пустая ячейка «Гарантия» не должна ронять обновление строки патчем с
    // именем из файла — и не должна молча удалять документ гарантии.
    expect(clearPatch("vehicles", ["warranty_until"])).toEqual({});
  });

  it("все колонки патча существуют в своей таблице", async () => {
    // Сверяем со списком колонок, который знает выгрузка: она читает из базы.
    const TABLE_COLUMNS: Record<string, string[]> = {
      employees: [
        "employee_code", "phone", "email", "birth_date", "employed_since", "internship_started_on",
        // Анкета (215): адрес тремя колонками вместо одной строки.
        "address_street", "address_postal_code", "address_city", "birth_name", "birth_place",
        "gender", "nationality", "weekly_hours", "probation", "probation_months",
        "other_employment", "other_employment_marginal",
        "vacation_days_per_year", "notes", "tax_id", "social_security_number",
        "health_insurance", "personengruppe", "iban", "children_count",
        "licence_categories", "licence_country",
        // Маршрут водителя (159): пустая ячейка стирает, «0» — законный ноль.
        "route_type", "extra_km",
      ],
      vehicles: [
        "make", "model", "year", "vin", "avg_fuel_consumption",
        // Нормы по продуктам (157): та же клеточка семантики, что у avg_fuel_consumption.
        "avg_kwh_consumption", "avg_adblue_consumption",
        "postal_code",
      ],
      cards: ["valid_until", "consumption_norm", "monthly_limit_liters", "note"],
    };
    for (const sheet of ["employees", "vehicles", "cards"] as const) {
      const patch = clearPatch(sheet, clearableColumns(sheet));
      expect(Object.keys(patch).sort()).toEqual(TABLE_COLUMNS[sheet].sort());
    }
  });
});
